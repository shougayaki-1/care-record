-- #292. The two independent observations in 413 and the post-money
-- observation in 422 must see the sources afresh. Keep each caller's
-- clock, statement snapshot, grants and all comparison/expiry checks.
-- Only static statement plans can be reused across calls. No shared
-- proof, temporary table, GUC holding data, or change to the RPC timeout.
--
-- The SQL functions in 200 have a fixed search_path. When invoked from
-- many expressions the same identity joins were planned thousands of
-- times per month. PL/pgSQL prepares these parameterized statements once
-- per backend and executes them with the caller's STABLE snapshot.

create or replace function private.attendance_v2_identity_live_revisions(
  p_employer uuid, p_staff uuid, p_at timestamptz
)
returns setof private.attendance_v2_identity_revisions
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
  select r.*
  from private.attendance_v2_identity_revisions r
  where r.employer_id = p_employer and (r.staff_id = p_staff or (r.kind = 'employer' and r.staff_id is null))
    and r.approved_at <= p_at and r.state = 'approved'
    and not exists (
      select 1 from private.attendance_v2_identity_revisions n
      where n.replaces_version = r.version and n.approved_at <= p_at
    );
end;
$$;

create or replace function private.attendance_v2_identity_actor_account(
  p_employer uuid, p_actor uuid, p_at timestamptz, p_today date
)
returns setof private.attendance_v2_identity_revisions
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
  with matched as materialized (
    select r.* from private.attendance_v2_identity_revisions r
    where r.kind = 'account' and (r.employer_id,r.actor_id) = (p_employer,p_actor)
      and r.approved_at <= p_at and r.state = 'approved'
      and r.effective_from <= p_today and (r.effective_until is null or r.effective_until > p_today)
      and not exists (
        select 1 from private.attendance_v2_identity_revisions n
        where n.replaces_version = r.version and n.approved_at <= p_at
      )
  )
  select * from matched where (select pg_catalog.count(*) from matched) = 1;
end;
$$;

create or replace function private.attendance_v2_identity_incident_state(
  p_employer uuid, p_staff uuid, p_from date, p_until date, p_at timestamptz
)
returns table (blocked boolean, version bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  return query
  select coalesce(pg_catalog.bool_or(i.state = 'blocked'), false), pg_catalog.max(i.version)
  from private.attendance_v2_identity_incidents i
  where i.employer_id = p_employer and i.staff_id = p_staff
    and i.approved_at <= p_at and i.impact_from < p_until
    and (i.impact_until is null or i.impact_until > p_from)
    and not exists (
      select 1 from private.attendance_v2_identity_incidents n
      where n.replaces_version = i.version and n.approved_at <= p_at
    );
end;
$$;

create or replace function private.attendance_v2_identity_actor_version(
  p_employer uuid, p_actor uuid, p_at timestamptz, p_today date
)
returns bigint language plpgsql stable security invoker set search_path = '' as $$
begin
  return (
    select pg_catalog.count(*) from private.attendance_v2_identity_revisions r
    where r.kind = 'account' and (r.employer_id,r.actor_id) = (p_employer,p_actor)
      and r.approved_at <= p_at and r.effective_from <= p_today
  );
end;
$$;

create or replace function private.resolve_attendance_v2_identity_person_at(
  p_employer uuid, p_staff uuid, p_actor uuid, p_at timestamptz
)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  return (
    with clock as (
      select p_at as at, (p_at at time zone 'Asia/Tokyo')::date as today
      where pg_catalog.isfinite(p_at)
    ), live as materialized (
      select r.* from clock c,
        lateral private.attendance_v2_identity_live_revisions(p_employer, p_staff, c.at) r
      where r.effective_from <= c.today and (r.effective_until is null or r.effective_until > c.today)
    ), proof as (
      select p_actor actor_id, s.person_id, account.version account_version,
        private.attendance_v2_identity_actor_version(p_employer,p_actor,c.at,c.today) actor_authority_version,
        c.today, x.version incident_version
      from clock c
      join private.attendance_v2_identity_staff s
        on (s.employer_id,s.staff_id) = (p_employer,p_staff) and s.approved_at <= c.at
      join private.attendance_v2_identity_people p on p.person_id = s.person_id and p.approved_at <= c.at
      join private.attendance_v2_identity_employers root on root.employer_id = p_employer and root.approved_at <= c.at
      join lateral private.attendance_v2_identity_actor_account(p_employer,p_actor,c.at,c.today) account
        on account.staff_id = p_staff
      cross join lateral private.attendance_v2_identity_incident_state(p_employer,p_staff,c.today,c.today+1,c.at) x
      where not x.blocked
        and exists (select 1 from live e where e.kind = 'employer')
        and exists (select 1 from live r where r.kind = 'staff')
        and exists (select 1 from auth.users u where u.id = p_actor)
    )
    select pg_catalog.jsonb_build_object('actorId', actor_id, 'personId', person_id,
      'accountVersion', account_version, 'actorAuthorityVersion', actor_authority_version,
      'authorizationDate', pg_catalog.to_char(today, 'YYYY-MM-DD'), 'incidentVersion', incident_version)
    from proof where (select pg_catalog.count(*) from proof) = 1
  );
end;
$$;

-- 201. A pulled-up scalar subquery evaluated the same STABLE proof
-- separately for each JSON field. Materialize it only inside this one
-- comparison. The next invocation still takes its own VOLATILE snapshot.

create or replace function private.attendance_v2_privilege_actor_is_current(
  p_employer uuid,p_staff uuid,p_actor uuid,p_person uuid,p_account bigint,p_authority bigint,p_incident bigint,p_at timestamptz
)
returns boolean language sql volatile security invoker set search_path = '' as $$
  with person as materialized (
    select private.resolve_attendance_v2_identity_person_at(p_employer,p_staff,p_actor,p_at) as proof
  )
  select coalesce(proof->>'personId'=p_person::text and (proof->>'accountVersion')::bigint=p_account
    and (proof->>'actorAuthorityVersion')::bigint=p_authority
    and (proof->>'authorizationDate')::date=(p_at at time zone 'Asia/Tokyo')::date
    and (proof->>'incidentVersion')::bigint is not distinct from p_incident,false)
  from person;
$$;

-- 212. Restrict to exactly one candidate BEFORE sharing its proof
-- and live revisions inside this statement. Preserve multiplicity of
-- every revision join and the final single-bundle requirement.

create or replace function private.attendance_v2_actual_source_person_day(
  p_org uuid,p_v1_staff uuid,p_actor uuid,p_day date,p_at timestamptz
) returns table(employer_id uuid,worker_id uuid,version_pins jsonb)
language plpgsql stable security invoker set search_path='' as $$
begin
  return query
  with clock as (
    select (p_at at time zone 'Asia/Tokyo')::date today
    where p_day between date '0001-01-01' and date '9999-12-30'
      and p_day<=(p_at at time zone 'Asia/Tokyo')::date
  ), candidates as materialized (
    select a.employer_id,a.staff_id as worker_id,a.version as assignment_version,
      a.employment_contract_id,c.today
    from clock c
    join private.attendance_v2_identity_revisions a
      on a.kind='assignment' and a.organization_id=p_org and a.legacy_staff_id=p_v1_staff
    where a.state='approved' and a.approved_at<=p_at
      and a.effective_from<=p_day and (a.effective_until is null or a.effective_until>c.today)
      and not exists(select 1 from private.attendance_v2_identity_revisions newer
        where newer.replaces_version=a.version and newer.approved_at<=p_at)
    limit 2
  ), identified as materialized (
    select a.*, private.resolve_attendance_v2_identity_person_at(
      a.employer_id,a.worker_id,p_actor,p_at) as proof
    from candidates a where (select pg_catalog.count(*) from candidates)=1
  ), live as materialized (
    select r.kind,r.entity_id,r.version
    from identified a
    cross join lateral private.attendance_v2_identity_live_revisions(a.employer_id,a.worker_id,p_at) r
    where a.proof is not null and r.effective_from<=p_day and (r.effective_until is null or r.effective_until>a.today)
  ), bundles as materialized (
    select a.employer_id,a.worker_id,pg_catalog.jsonb_build_object(
      'employer',er.version,'staff',sr.version,'employment',ec.version,'assignment',a.assignment_version,
      'account',(a.proof->>'accountVersion')::bigint,'authority',(a.proof->>'actorAuthorityVersion')::bigint,
      'authorizationDate',a.proof->>'authorizationDate','incident',(a.proof->>'incidentVersion')::bigint,
      'dayIncident',day_incident.version) as version_pins
    from identified a
    cross join lateral private.attendance_v2_identity_incident_state(
      a.employer_id,a.worker_id,p_day,p_day+1,p_at) day_incident
    join live er on (er.kind,er.entity_id)=('employer',a.employer_id)
    join live sr on (sr.kind,sr.entity_id)=('staff',a.worker_id)
    join live ec on (ec.kind,ec.entity_id)=('employment',a.employment_contract_id)
    where a.proof is not null and not day_incident.blocked
  )
  select b.employer_id,b.worker_id,b.version_pins from bundles b
    where (select pg_catalog.count(*) from bundles)=1;
end;
$$;

-- 393. The historical grant's ten-way join checks one indexed
-- grant version. Planning the join again for every view/submit/review
-- was more expensive than the actual lookup. No historical predicate
-- changes, including replacement at the exact action time.

create or replace function private.attendance_v2_visit_duty_historical_grant(
 p_grant bigint,p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_subject uuid,p_actor uuid,p_actor_person uuid,
 p_mode bigint,p_assignment bigint,p_employment bigint,p_day date,p_operation text,p_relation text,p_at timestamptz
) returns boolean language plpgsql stable security invoker set search_path=''
set plan_cache_mode = force_generic_plan as $$
begin
  return (
   -- Prior role expiry/revoke does not rewrite the approved receipt. Verify
   -- actual independent protected issue/actor and prior to-action validity,
   -- exact original binding/source at grant issuance, and no earlier revoke.
   select coalesce(exists(select 1 from private.attendance_v2_privilege_events g
    join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    join private.attendance_v2_worker_binding_case_applications ba on ba.binding_version=b.version
    join private.attendance_v2_worker_binding_cases bc on bc.case_id=ba.case_id
    join private.attendance_v2_worker_binding_case_confirmations bf on bf.case_id=bc.case_id
    join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id
    join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id
    join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
    join private.attendance_v2_privilege_events i on i.version=g.basis_version
    join private.attendance_v2_privilege_bindings ib on ib.version=i.binding_version
    where g.version=p_grant and g.kind='grant' and g.active and b.payroll_version is null and b.binding_kind='worker' and b.active
     and (g.organization_id,g.employer_id,g.mode_version,g.holder_actor_id,g.holder_person_id,g.subject_person_id,g.operation,g.relation)
      =(p_org,p_employer,p_mode,p_actor,p_actor_person,p_subject,p_operation,p_relation)
     and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version)=(p_org,p_employer,p_office,p_worker,p_assignment,p_employment)
     and (g.holder_person_id=g.subject_person_id)=(p_relation='own')
     and g.scope_from<=p_day and g.scope_until>p_day and b.valid_from<=p_day and b.valid_until>p_day
     and g.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and g.valid_until>(p_at at time zone 'Asia/Tokyo')::date
     and b.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and b.valid_until>(p_at at time zone 'Asia/Tokyo')::date
     and g.recorded_at<=p_at and ba.recorded_at<=g.recorded_at
     and (bc.organization_id,bc.employer_id,bc.office_id,bc.worker_id,bc.worker_person_id,bc.assignment_version,bc.employment_version,bc.source_basis_id,bc.action)
      =(p_org,p_employer,p_office,p_worker,p_subject,p_assignment,p_employment,b.scope_basis_id,'issue')
     and ba.actor_id=bc.issuer_actor_id and bf.actor_id=bc.reviewer_actor_id and bc.issuer_actor_id<>bc.reviewer_actor_id
     and bc.recorded_at<=bf.confirmed_at and bf.confirmed_at<=ba.recorded_at and ba.recorded_at<bc.expires_at
     and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=bc.case_id)
     and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version and x.recorded_at<=p_at)
     and not exists(select 1 from private.attendance_v2_privilege_bindings x
       left join private.attendance_v2_worker_binding_case_applications z on z.binding_version=x.version
       where x.replaces_version=b.version and (z.recorded_at is null or z.recorded_at<=p_at))
     and c.protected_intake_required and c.action='issue' and d.action='issue'
     and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.worker_person_id,c.binding_version,c.mode_version,c.issuer_version,c.operation,
       c.target_actor_id,c.target_staff_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until)
      =(p_org,p_employer,p_office,p_worker,p_subject,g.binding_version,p_mode,g.basis_version,p_operation,p_actor,g.holder_staff_id,g.scope_from,g.scope_until,g.valid_from,g.valid_until)
     and (g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version)
      is not distinct from ((c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,
       (c.target_pin->>'actorAuthorityVersion')::bigint,(c.target_pin->>'incidentVersion')::bigint)
     and (d.organization_id,d.employer_id,d.binding_version,d.operation,d.relation,d.actor_id,d.actor_person_id,d.actor_staff_id,
       d.actor_account_version,d.actor_authority_version,d.actor_incident_version,d.target_actor_id,d.target_staff_id,d.target_person_id,
       d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,d.target_record_id,d.independent_source_id,d.expires_at,d.reason)
      is not distinct from (g.organization_id,g.employer_id,g.binding_version,g.operation,g.relation,c.issuer_actor_id,g.issued_by_person_id,i.holder_staff_id,
       i.holder_account_version,i.holder_authority_version,i.holder_incident_version,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
       g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,g.record_id,c.evidence_id,c.expires_at,c.reason)
     and (i.kind,i.organization_id,i.employer_id,i.holder_actor_id,i.holder_person_id)=('responsible',p_org,p_employer,c.issuer_actor_id,g.issued_by_person_id)
     and i.active and i.holder_person_id<>p_subject and i.recorded_at<=g.recorded_at
     and i.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and i.valid_until>(p_at at time zone 'Asia/Tokyo')::date
     and g.scope_from>=i.scope_from and g.scope_until<=i.scope_until and g.valid_until<=i.valid_until
     and (ib.binding_kind,ib.organization_id,ib.employer_id,ib.office_id)=('office-settings',p_org,p_employer,p_office) and ib.active
     and ib.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and ib.valid_until>(p_at at time zone 'Asia/Tokyo')::date
     and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=i.version and x.recorded_at<=p_at)
     and f.actor_id=c.reviewer_actor_id and c.reviewer_actor_id not in(c.issuer_actor_id,g.holder_actor_id)
     and (c.reviewer_pin->'identity'->>'personId')::uuid not in(g.issued_by_person_id,g.holder_person_id,c.worker_person_id)
     and c.recorded_at<=f.confirmed_at and f.confirmed_at<=g.recorded_at and g.recorded_at<c.expires_at
     and private.attendance_v2_ordinary_custody_current(c,g.recorded_at)
   ),false)
  );
end;
$$;

-- These are the other repeatedly planned lookups in the same paths.
-- Retain the exact predicates, including the separate clock at issuance
-- in 268/393 and the current privileges in 330/440. In particular, do not
-- mark a VOLATILE source STABLE to save reads. Prepare each statement at
-- its own original boundary and pass all row, version and time inputs.

-- 201

create or replace function private.attendance_v2_privilege_binding_is_current(p_version bigint,p_at timestamptz)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
begin
  return (
    select exists(
      select 1 from private.attendance_v2_privilege_bindings b where b.version=p_version and b.active
      and not exists(select 1 from private.attendance_v2_privilege_bindings n where n.replaces_version=b.version)
      and (p_at at time zone 'Asia/Tokyo')::date>=b.valid_from
      and (p_at at time zone 'Asia/Tokyo')::date<b.valid_until
      and (b.binding_kind='office-settings' or (
        select pg_catalog.count(*) = (case when b.payroll_version is null then 2 else 3 end)
        from private.attendance_v2_identity_live_revisions(b.employer_id,b.staff_id,p_at) a
        where a.version in (b.assignment_version,b.employment_version,b.payroll_version)
          and a.effective_from<=(p_at at time zone 'Asia/Tokyo')::date
          and (a.effective_until is null or a.effective_until>(p_at at time zone 'Asia/Tokyo')::date)
      ))
    )
  );
end;
$$;

-- 215

create or replace function private.attendance_v2_ordinary_active_member(p_org uuid,p_actor uuid,p_at timestamptz)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
  return (
    select exists(select 1 from auth.users u join public.organization_members m on m.user_id=u.id
      join public.organizations o on o.id=m.organization_id
      where (u.id,o.id)=(p_actor,p_org) and o.deleted_at is null and u.deleted_at is null
        and (u.banned_until is null or u.banned_until<=p_at))
  );
end;
$$;

-- 268

create or replace function private.attendance_v2_ordinary_custody_current(c private.attendance_v2_ordinary_approval_cases,p_at timestamptz)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
  return (
    select not c.protected_intake_required or exists(
      select 1 from private.attendance_v2_ordinary_offers q
      join private.attendance_v2_ordinary_offer_starts a on a.offer_id=q.offer_id
      where (q.organization_id,q.employer_id,a.case_id,q.evidence_id,q.fingerprint,q.issuer_version,q.reviewer_pin)
        =(c.organization_id,c.employer_id,c.case_id,c.evidence_id,c.fingerprint,c.issuer_version,c.reviewer_pin)
        and (q.office_id,q.mode_version,q.binding_version,q.issuer_actor_id,q.operation,q.action,q.prior_version,
          q.target_actor_id,q.target_staff_id,q.scope_from,q.scope_until,q.valid_from,q.valid_until,q.reason,q.expires_at)
          is not distinct from (c.office_id,c.mode_version,c.binding_version,c.issuer_actor_id,c.operation,c.action,c.prior_version,
            c.target_actor_id,c.target_staff_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.reason,c.expires_at)
        and (c.operation not in ('payroll-export-formal','payroll-retrieve-output')
          or private.attendance_v2_payroll_revoke_origin(c.prior_version,c.case_id) is not null)
        and a.started_at between c.recorded_at and p_at and p_at<q.expires_at
        and not exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=q.offer_id)
    )
  );
end;
$$;

-- 262

create or replace function private.attendance_v2_manual_initial_origin(s private.attendance_v2_manual_initial_submissions)
returns boolean language plpgsql stable security invoker set search_path=''
set plan_cache_mode = force_generic_plan as $$
begin
  return (
    select exists(
      select 1 from private.attendance_v2_privilege_events g
      join private.attendance_v2_manual_grant_cases c on c.decision_id=g.decision_id
      join private.attendance_v2_manual_grant_reviews k on k.decision_id=c.decision_id
      join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
      join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
      join private.attendance_v2_privilege_events i on i.version=g.basis_version
      where (g.version,g.organization_id,g.employer_id,g.holder_staff_id,g.holder_actor_id,g.binding_version,g.mode_version,g.kind,g.operation,g.relation)
        =(s.grant_version,s.organization_id,s.employer_id,s.worker_id,s.actor_id,s.binding_version,s.mode_version,'grant','attendance-submit-own-initial','own')
        and g.active and g.replaces_version is null and g.holder_person_id=g.subject_person_id
        and (g.holder_account_version,g.holder_authority_version,g.holder_incident_version)
          is not distinct from ((s.person_pins->>'account')::bigint,(s.person_pins->>'authority')::bigint,(s.person_pins->>'incident')::bigint)
        and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind,b.assignment_version,b.employment_version)
          =(s.organization_id,s.employer_id,s.office_id,s.worker_id,'worker',(s.person_pins->>'assignment')::bigint,(s.person_pins->>'employment')::bigint)
        and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.legacy_staff_id,c.target_actor_id,c.responsible_version,c.mode_version,c.action_kind,c.scope_from,c.scope_until)
          =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.legacy_staff_id,s.actor_id,g.basis_version,s.mode_version,'issue',g.scope_from,g.scope_until)
        and (d.organization_id,d.employer_id,d.binding_version,d.actor_id,d.target_actor_id,d.target_person_id,d.operation,d.relation,d.action,d.independent_source_id)
          =(s.organization_id,s.employer_id,s.binding_version,c.responsible_actor_id,s.actor_id,g.holder_person_id,g.operation,g.relation,'issue',c.source_evidence_id)
        and (k.signer_actor_id,i.organization_id,i.employer_id,i.holder_actor_id,i.kind)
          =(c.signer_actor_id,s.organization_id,s.employer_id,c.responsible_actor_id,'responsible')
        and i.active and g.issued_by_person_id=i.holder_person_id
        and c.recorded_at<=k.reviewed_at and k.reviewed_at<=g.recorded_at and g.recorded_at<c.expires_at
        and s.confirmed_by_subject_at>=g.recorded_at and s.confirmed_by_subject_at>=i.recorded_at
        and s.work_date>=g.scope_from and s.work_date<g.scope_until
        and (s.confirmed_by_subject_at at time zone 'Asia/Tokyo')::date>=greatest(g.valid_from,i.valid_from,b.valid_from)
        and (s.confirmed_by_subject_at at time zone 'Asia/Tokyo')::date<least(g.valid_until,i.valid_until,b.valid_until)
        and not exists(select 1 from private.attendance_v2_privilege_events later
          where later.replaces_version in(g.version,i.version) and later.recorded_at<=s.confirmed_by_subject_at)
        and b.active -- Original writer rechecked the binding at the exact submission; bindings have ledger versions, not event timestamps.
        and not exists(select 1 from private.attendance_v2_privilege_bindings later
          where later.replaces_version=b.version and later.version<g.version)
    )
  );
end;
$$;

-- 330

create or replace function private.attendance_v2_independent_worker_binding_current(p_binding bigint,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  return (
   select coalesce(exists(
   select 1 from private.attendance_v2_privilege_bindings b
   join private.attendance_v2_worker_binding_case_applications x on x.binding_version=b.version
   join private.attendance_v2_worker_binding_cases c on c.case_id=x.case_id
   join private.attendance_v2_worker_binding_case_confirmations f on f.case_id=c.case_id
   where b.version=p_binding and b.binding_kind='worker' and b.payroll_version is null and c.action='issue'
   and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_id,b.assignment_version,b.employment_version,b.scope_basis_id,b.valid_from,b.valid_until)
   is not distinct from(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.binding_id,c.assignment_version,c.employment_version,c.source_basis_id,c.valid_from,c.valid_until)
   and x.actor_id=c.issuer_actor_id and f.actor_id=c.reviewer_actor_id
   and c.recorded_at<=f.confirmed_at and f.confirmed_at<=x.recorded_at and x.recorded_at<c.expires_at and x.recorded_at<=p_at
   and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
   and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
   and private.attendance_v2_independent_worker_pin(c.organization_id,c.employer_id,c.worker_id,c.worker_actor_id,c.valid_from,c.valid_until,p_at)
     is not distinct from pg_catalog.jsonb_build_object('assignmentVersion',c.assignment_version,'employmentVersion',c.employment_version,
        'employmentContractId',c.employment_contract_id,'accountPin',c.worker_account_pin,'personId',c.worker_person_id::text)
   and not exists(select 1 from private.attendance_v2_identity_incident_state(b.employer_id,b.staff_id,b.valid_from,b.valid_until,p_at) i where i.blocked)
   ),false)
  );
end;
$$;

-- 390

create or replace function private.attendance_v2_visit_duty_native_meta(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  return (
   with bounds as(select p_day::timestamp at time zone 'Asia/Tokyo' first_at,(p_day+1)::timestamp at time zone 'Asia/Tokyo' stop_at),
   records as materialized (
    select r.id,r.client_id,r.start_at,r.end_at,r.service_date,r.status,r.approved_by,r.approved_at,r.current_version,r.current_revision_id
    from bounds t join public.report_actual_staffs a on a.staff_id=p_legacy
    join public.reports r on r.id=a.report_id and r.deleted_at is null
    join public.clients c on c.id=r.client_id and c.organization_id=p_org and c.deleted_at is null
    where (r.start_at<t.stop_at and r.end_at>t.first_at)
     or (r.service_date=p_day and (r.start_at is null or r.end_at is null or r.start_at>=r.end_at))
    group by r.id order by r.id limit 65
   ), evidence as materialized (
    select r.id,r.start_at,r.end_at,
     pg_catalog.jsonb_build_object('record',pg_catalog.to_jsonb(r),'sourceVersion',pg_catalog.jsonb_build_array(s.id,s.version_number,s.actor_id,s.created_at,s.organization_id,
       pg_catalog.jsonb_build_object('id',s.snapshot->'report'->'id','client_id',s.snapshot->'report'->'client_id','status',s.snapshot->'report'->'status',
        'start_at',s.snapshot->'report'->'start_at','end_at',s.snapshot->'report'->'end_at'),
       (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x->>'id',x->>'staff_id',x->>'report_id',x->>'staff_role_id') order by x->>'id')
         from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(s.snapshot->'report_actual_staffs')='array' then s.snapshot->'report_actual_staffs' else '[]'::jsonb end) x)),
      'latest',pg_catalog.jsonb_build_array(v.id,v.version_number,v.actor_id,v.created_at,v.organization_id,
       pg_catalog.jsonb_build_object('id',v.snapshot->'id','client_id',v.snapshot->'client_id','status',v.snapshot->'status','approved_by',v.snapshot->'approved_by',
        'approved_at',v.snapshot->'approved_at','start_at',v.snapshot->'start_at','end_at',v.snapshot->'end_at',
        'nested',v.snapshot ?| array['report','report_actual_staffs','report_values'])),
      'staff',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x.id,x.staff_id,x.report_id,x.staff_role_id) order by x.id)
         from public.report_actual_staffs x where x.report_id=r.id)) pin,
     s.id source_revision,v.id approval_revision
    from records r left join public.record_versions s on (s.id,s.organization_id,s.resource_type,s.resource_id,s.version_number)=(r.current_revision_id,p_org,'report',r.id,r.current_version) and s.created_at<=p_at
    left join lateral (select x.* from public.record_versions x where (x.resource_type,x.resource_id)=('report',r.id) order by x.version_number desc limit 1) v on v.created_at<=p_at
   )
   select case when pg_catalog.count(*)>64 then null else pg_catalog.jsonb_build_object(
    'fingerprint',private.attendance_v2_month_close_hash(coalesce(pg_catalog.jsonb_agg(pin order by id),'[]'::jsonb)),
    'refs',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reportId',id,'sourceRevisionId',source_revision,'approvalBearingRevisionId',approval_revision,
     'startSecond',extract(epoch from start_at)::bigint,'endSecond',extract(epoch from end_at)::bigint) order by id),'[]'::jsonb)) end
   from evidence
  );
end;
$$;

-- 440

create or replace function private.attendance_v2_ordinary_grant_provenance(p_grant bigint,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path=''
set plan_cache_mode = force_generic_plan as $$
begin
  return (
   select coalesce(exists(
   select 1 from private.attendance_v2_privilege_current_event(p_grant,p_at) g
   join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id
   join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id
   join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
   join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
   join private.attendance_v2_privilege_current_event(g.basis_version,p_at) i on i.version=g.basis_version
   where g.version=p_grant and g.kind='grant' and c.action='issue' and c.protected_intake_required and d.action='issue'
   and (g.organization_id,g.employer_id,g.binding_version,g.operation,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
    g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,g.scope_from,g.scope_until,
    g.valid_from,g.valid_until,g.mode_version,g.basis_version)
   is not distinct from(c.organization_id,c.employer_id,c.binding_version,c.operation,c.target_actor_id,c.target_staff_id,
    (c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,(c.target_pin->>'actorAuthorityVersion')::bigint,
    (c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.mode_version,c.issuer_version)
   and g.relation=case when c.operation in ('attendance-view-own','attendance-request-own-correction','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own') then 'own' else 'other' end
   and (d.organization_id,d.employer_id,d.binding_version,d.operation,d.relation,d.actor_id,d.actor_person_id,d.target_actor_id,
   d.target_staff_id,d.target_person_id,d.target_account_version,d.target_authority_version,d.target_incident_version,
   d.subject_person_id,d.target_record_id,d.independent_source_id,d.expires_at,d.reason)
   is not distinct from(g.organization_id,g.employer_id,g.binding_version,g.operation,g.relation,c.issuer_actor_id,g.issued_by_person_id,
   g.holder_actor_id,g.holder_staff_id,g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,
   g.subject_person_id,g.record_id,c.evidence_id,c.expires_at,c.reason)
   and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind)=(c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker')
   and f.actor_id=c.reviewer_actor_id and c.recorded_at<=f.confirmed_at and f.confirmed_at<=g.recorded_at and g.recorded_at<c.expires_at
   and (c.reviewer_pin->'identity'->>'personId')::uuid not in(g.issued_by_person_id,g.holder_person_id,c.worker_person_id)
   and (c.issuer_actor_id,c.issuer_version)=(i.holder_actor_id,i.version) and i.kind='responsible'
   and i.holder_person_id=g.issued_by_person_id and i.holder_person_id<>c.worker_person_id
   and private.attendance_v2_ordinary_custody_current(c,g.recorded_at)
   and private.attendance_v2_privilege_binding_is_current(g.binding_version,p_at)
   and private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
     g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
   and private.attendance_v2_privilege_actor_is_current(i.employer_id,i.holder_staff_id,i.holder_actor_id,i.holder_person_id,
     i.holder_account_version,i.holder_authority_version,i.holder_incident_version,p_at)
   and (private.attendance_v2_office_grant_issuer(c.organization_id,c.office_id,c.issuer_actor_id,p_at)).version=c.issuer_version
   and private.attendance_v2_ordinary_active_member(c.organization_id,g.holder_actor_id,p_at)
   and private.attendance_v2_ordinary_active_member(c.organization_id,c.issuer_actor_id,p_at)
   and (c.operation not in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') or private.attendance_v2_q11_binding_for_purpose(g.binding_version,g.operation,p_at))
   ),false)
  );
end;
$$;

-- Membership/session and grant lookups use runtime parameters on
-- every invocation as before. Do not share a session, cutoff or lock
-- between invocations. The version PK in 201 yields at most one row.

create or replace function private.attendance_v2_privilege_current_event(p_version bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql stable security invoker set search_path = '' as $$
begin
  return (
    select e from private.attendance_v2_privilege_events e
    where e.version=p_version and e.active and not exists (
      select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version)
    and (p_at at time zone 'Asia/Tokyo')::date >= e.valid_from
    and (p_at at time zone 'Asia/Tokyo')::date < e.valid_until
  );
end;
$$;

create or replace function private.attendance_v2_privilege_session_at(p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
begin
  return (
    select auth.uid() is not null and auth.role()='authenticated' and (auth.jwt()->>'client_id') is null
      and private.is_session_active() and exists (
        select 1 from public.user_session_activity s where s.user_id=auth.uid()
        and s.auth_session_id=auth.jwt()->>'session_id' and s.revoked_at is null
        and s.last_activity>=p_at-interval '24 hours' and s.absolute_expires_at>p_at)
  );
end;
$$;

create or replace function private.attendance_v2_privilege_bootstrap_assignment(
  p_org uuid,p_employer uuid,p_staff uuid,p_actor uuid,p_at timestamptz,p_lock_legacy boolean default true
) returns bigint language plpgsql volatile security invoker set search_path='' as $$
begin
  return (
    with live as materialized (
      select r.* from private.attendance_v2_identity_live_revisions(p_employer,p_staff,p_at) r
      where r.effective_from<=(p_at at time zone 'Asia/Tokyo')::date
        and (r.effective_until is null or r.effective_until>(p_at at time zone 'Asia/Tokyo')::date)
    ), enlisted as materialized (
      select a.version,st.id as legacy_staff_id
      from live a join live e on e.kind='employment' and e.entity_id=a.employment_contract_id
      join public.staffs st on (st.id,st.organization_id,st.user_id)=(a.legacy_staff_id,p_org,p_actor)
      where a.kind='assignment' and a.organization_id=p_org and st.deleted_at is null and st.archived_at is null
        and exists(select 1 from auth.users u where u.id=p_actor and u.deleted_at is null
          and (u.banned_until is null or u.banned_until<=p_at))
    ), locked as materialized (
      select a.version from enlisted a join public.staffs st on st.id=a.legacy_staff_id
      where p_lock_legacy and st.organization_id=p_org and st.user_id=p_actor
        and st.deleted_at is null and st.archived_at is null
      order by st.id for share of st
    ), matched as (
      select version from locked union all select version from enlisted where not p_lock_legacy
    )
    select case when pg_catalog.count(*)=1 then pg_catalog.max(version) end from matched
  );
end;
$$;

create or replace function private.attendance_v2_manual_initial_session_at(p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  return (
    select private.attendance_v2_privilege_session_at(p_at)
      and exists(select 1 from auth.users u where u.id=auth.uid() and u.deleted_at is null
        and (u.banned_until is null or u.banned_until<=p_at))
  );
end;
$$;

-- CREATE OR REPLACE retains owner/ACL. No new direct call path.
revoke all on function
  private.attendance_v2_identity_live_revisions(uuid,uuid,timestamptz),
  private.attendance_v2_identity_actor_account(uuid,uuid,timestamptz,date),
  private.attendance_v2_identity_incident_state(uuid,uuid,date,date,timestamptz),
  private.attendance_v2_identity_actor_version(uuid,uuid,timestamptz,date),
  private.resolve_attendance_v2_identity_person_at(uuid,uuid,uuid,timestamptz),
  private.attendance_v2_privilege_actor_is_current(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz),
  private.attendance_v2_actual_source_person_day(uuid,uuid,uuid,date,timestamptz),
  private.attendance_v2_visit_duty_historical_grant(bigint,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,bigint,bigint,date,text,text,timestamptz),
  private.attendance_v2_privilege_binding_is_current(bigint,timestamptz),
  private.attendance_v2_ordinary_active_member(uuid,uuid,timestamptz),
  private.attendance_v2_ordinary_custody_current(private.attendance_v2_ordinary_approval_cases,timestamptz),
  private.attendance_v2_manual_initial_origin(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_independent_worker_binding_current(bigint,timestamptz),
  private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz),
  private.attendance_v2_ordinary_grant_provenance(bigint,timestamptz),
  private.attendance_v2_privilege_current_event(bigint,timestamptz),
  private.attendance_v2_privilege_session_at(timestamptz),
  private.attendance_v2_privilege_bootstrap_assignment(uuid,uuid,uuid,uuid,timestamptz,boolean),
  private.attendance_v2_manual_initial_session_at(timestamptz)
from public, anon, authenticated, service_role, mcp_import;
