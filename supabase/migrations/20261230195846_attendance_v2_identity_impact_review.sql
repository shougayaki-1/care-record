-- The comparison ledger is installed separately. Keep the base branch usable
-- on its own. If an installed ledger cannot be read, never assume an empty set.
create function private.attendance_v2_identity_comparison_history(p_org uuid)
returns table(org uuid,employer uuid,office uuid,worker uuid,starts date,ends date,category text,step text,ref text,actor uuid,at_time timestamptz)
language plpgsql stable security invoker set search_path='' as $$
begin
 if to_regclass('private.attendance_v2_workflow_cases') is not null then
  return query execute $q$
    select c.organization_id,c.employer_id,null::uuid,c.worker_id,c.effective_day,c.effective_day+1,
      'comparison'::text,e.action,e.event_id::text,e.actor_id,e.recorded_at
    from private.attendance_v2_workflow_cases c join private.attendance_v2_workflow_events e using(ticket)
    where c.organization_id=$1 and e.action in ('approve','reject')
  $q$ using p_org;
 end if;
 if to_regclass('private.attendance_v2_published_comparisons') is not null then
  return query execute $q$
    select c.organization_id,c.employer_id,null::uuid,c.worker_id,c.effective_day,c.effective_day+1,
      'comparison'::text,'release'::text,c.decision_id::text,c.actor_id,c.recorded_at
    from private.attendance_v2_published_comparisons c where c.organization_id=$1
  $q$ using p_org;
 end if;
end $$;
revoke all on function private.attendance_v2_identity_comparison_history(uuid) from public,anon,authenticated,service_role,mcp_import;

-- #509. The effective interval and the day of the actual operation can differ.
-- Only immutable references and original actors belong here. Do not copy amounts,
-- names, reasons, tokens or the bodies of documents into an investigation.
create function private.attendance_v2_identity_impacts(p_organization uuid,p_office uuid,p_incident bigint)
returns table (kind text,stage text,source_ref text,original_actor uuid,acted_at timestamptz,
 affected_from date,affected_until date,as_subject boolean,as_operator boolean)
language sql stable security invoker set search_path='' as $$
 with incident as materialized (
   select i.*,s.person_id,daterange(i.impact_from,i.impact_until,'[)') as affected
   from private.attendance_v2_identity_incidents i
   join private.attendance_v2_identity_staff s using(employer_id,staff_id) where i.version=p_incident
 ), accounts as materialized (
   -- Include earlier versions. A later rebind must not rewrite the operator.
   select distinct a.actor_id from private.attendance_v2_identity_revisions a join incident i using(employer_id,staff_id)
   where a.kind='account' and a.state='approved'
     and daterange(a.effective_from,a.effective_until,'[)') && i.affected
 ), operations(org,employer,office,worker,starts,ends,category,step,ref,actor,at_time) as (
   select r.organization_id,r.employer_id,r.office_id,r.worker_id,r.work_date,r.work_date+1,
     'manual',r.state,r.version::text,r.actor_id,r.decided_at
   from private.attendance_v2_manual_initial_reviews r
   union all
   select r.organization_id,r.employer_id,r.office_id,r.worker_id,r.work_date,r.work_date+1,
     'correction',e.action,e.action_reference::text,e.actor_id,e.recorded_at
   from private.attendance_v2_manual_revision_events e
   join private.attendance_v2_manual_initial_reviews r on (r.version,r.organization_id)=(e.initial_review_version,e.organization_id)
   where e.action in ('approve','remand')
   union all
   select d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.work_date+1,
     'visit',v.outcome,v.review_id::text,v.actor_id,v.recorded_at
   from private.attendance_v2_visit_duty_reviews v join private.attendance_v2_visit_duty_declarations d using(declaration_id,organization_id)
   union all
   select d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.work_date+1,
     'outside',v.outcome,v.review_id::text,v.actor_id,v.recorded_at
   from private.attendance_v2_external_work_reviews v join private.attendance_v2_external_work_declarations d using(declaration_id,organization_id)
   union all
   select c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.work_date+1,
     'nonwork','confirmed',r.case_id::text,r.reviewer_actor_id,r.confirmed_at
   from private.attendance_v2_nonwork_confirmations r join private.attendance_v2_nonwork_cases c using(case_id)
   union all
   select a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,
      'attendance','finalize',a.case_id::text,c.operator_id,a.sealed_at
   from private.attendance_v2_month_close_artifacts a join private.attendance_v2_month_close_cases c using(case_id)
   union all
   select e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive,
      'attendance','reopen',e.reference_id::text,e.actor_id,e.reopened_at
   from private.attendance_v2_month_reopen_events e
   union all
   select c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,
     'payroll',e.action,e.ref::text,e.actor_id,e.recorded_at
   from private.attendance_v2_ordinary_payroll_cases c join (
     select case_id,'review' as action,case_id as ref,actor_id,recorded_at from private.attendance_v2_ordinary_payroll_reviews
     union all select case_id,'finalize',case_id,actor_id,recorded_at from private.attendance_v2_ordinary_payroll_results
     union all select case_id,'release',case_id,actor_id,recorded_at from private.attendance_v2_ordinary_payroll_releases
     union all select case_id,'adjust',case_id,actor_id,recorded_at from private.attendance_v2_ordinary_adjustment_releases
     union all select case_id,'issue',issuance_id,actor_id,recorded_at from private.attendance_v2_ordinary_payroll_issuances
     union all select x.case_id,'retrieve',r.request_id,r.actor_id,r.recorded_at
        from private.attendance_v2_ordinary_payroll_retrievals r join private.attendance_v2_ordinary_payroll_issuances x using(issuance_id)
   ) e using(case_id)
   union all
   select c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,
     'verification',e.stage,e.event_id::text,e.actor_id,e.recorded_at
   from private.attendance_v2_payroll_verification_events e join private.attendance_v2_payroll_verifications c using(verification_id)
   union all
   select c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,
     'external-payroll',e.stage,e.event_id::text,e.actor_id,e.recorded_at
   from private.attendance_v2_external_payroll_events e join private.attendance_v2_external_payroll_results c using(result_id)
   union all
   select b.organization_id,b.employer_id,null::uuid,b.staff_id,b.period_from,b.period_until,
     'sealed','finalize',b.version::text,b.finalized_actor_id,b.finalized_at
   from private.attendance_v2_identity_sealed_basis b
   union all
   select b.organization_id,b.employer_id,null::uuid,b.staff_id,b.period_from,b.period_until,
     'publication',case when r.revoked_at is null then 'release' else 'withdraw' end,r.version::text,r.released_by,r.released_at
   from private.attendance_v2_identity_releases r join private.attendance_v2_identity_sealed_basis b on b.version=r.sealed_basis_version
   union all
   select e.organization_id,e.employer_id,b.office_id,b.staff_id,e.scope_from,e.scope_until,
      'authority',case when e.active then 'grant' else 'revoke' end,e.version::text,e.holder_actor_id,e.recorded_at
   from private.attendance_v2_privilege_events e join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
   union all select * from private.attendance_v2_identity_comparison_history(p_organization)
 )
 select o.category,o.step,o.ref,o.actor,o.at_time,o.starts,o.ends,hit.subject,hit.operator
 from operations o join incident i on (o.org,o.employer)=(p_organization,i.employer_id)
 cross join lateral (
   select coalesce(o.worker=i.staff_id and daterange(o.starts,o.ends,'[)') && i.affected,false) as subject,
     (o.actor in (select actor_id from accounts)
       and (i.affected @> (o.at_time at time zone 'Asia/Tokyo')::date or
         (o.category='authority' and daterange(o.starts,o.ends,'[)') && i.affected))) as operator
 ) hit
 where (hit.subject or hit.operator) and (o.office=p_office or (o.office is null and not exists(
   select from private.attendance_v2_privilege_bindings b where b.organization_id=p_organization and b.employer_id=i.employer_id
    and b.office_id<>p_office and daterange(b.valid_from,b.valid_until,'[)') && daterange(o.starts,o.ends,'[)')
 )))
$$;
revoke all on function private.attendance_v2_identity_impacts(uuid,uuid,bigint) from public,anon,authenticated,service_role,mcp_import;

-- A mandate is scoped by the authenticated issuer's office, the employer
-- signer's current identity, and one incident version. It cannot release
-- quarantined work, grant access to a statement or edit an earlier decision.
create table private.attendance_v2_identity_impact_cases (
 case_id uuid primary key default gen_random_uuid(),
 review_id uuid unique not null default gen_random_uuid(),
 incident_version bigint not null references private.attendance_v2_identity_incidents(version),
 organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
 mode_version bigint not null, issuer_version bigint not null references private.attendance_v2_privilege_events(version),
 operator_id uuid not null, signer_pin jsonb not null, basis_id uuid not null unique,
 evidence_digest text not null unique check(evidence_digest ~ '^[a-f0-9]{64}$'),
 admitted_at timestamptz not null,expires_at timestamptz not null,
 check (expires_at>admitted_at and expires_at<=admitted_at+interval '30 minutes')
);
create table private.attendance_v2_identity_impact_reviews (
 case_id uuid primary key references private.attendance_v2_identity_impact_cases(case_id),
 actor_id uuid not null, recorded_at timestamptz not null,
 impact_pin text not null check(impact_pin ~ '^[a-f0-9]{64}$'),
 decisions jsonb not null check(jsonb_typeof(decisions)='array')
);
create table private.attendance_v2_identity_impact_withdrawals (
 case_id uuid primary key references private.attendance_v2_identity_impact_cases(case_id),
 basis_id uuid not null unique,withdrawn_at timestamptz not null default clock_timestamp()
);
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_identity_impact_cases','attendance_v2_identity_impact_reviews','attendance_v2_identity_impact_withdrawals'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

create function private.attendance_v2_identity_impact_valid(c private.attendance_v2_identity_impact_cases,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare h private.attendance_v2_privilege_events%rowtype;
begin
 if c.admitted_at>p_at or p_at>=c.expires_at or not private.attendance_v2_ordinary_active_member(c.organization_id,c.operator_id,p_at)
  or not exists(select from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)=(c.organization_id,c.mode_version,'formal'))
  or exists(select from private.attendance_v2_identity_impact_withdrawals w where w.case_id=c.case_id)
  or exists(select from private.attendance_v2_identity_impact_reviews r where r.case_id=c.case_id)
 then return false;end if;
 h:=private.attendance_v2_office_grant_issuer(c.organization_id,c.office_id,c.operator_id,p_at);
 if (h.version,h.employer_id,h.kind) is distinct from (c.issuer_version,c.employer_id,'responsible'::text)
  or c.signer_pin is null or c.signer_pin is distinct from private.attendance_v2_ordinary_reviewer_pin(c.organization_id,c.employer_id,p_at,false)
  or h.holder_person_id::text=c.signer_pin->'identity'->>'personId'
 then return false;end if;
 return exists(
  select from private.attendance_v2_identity_incidents i join private.attendance_v2_identity_staff s using(employer_id,staff_id)
  where (i.version,i.employer_id,i.approved_by)=(c.incident_version,c.employer_id,(c.signer_pin->>'actorId')::uuid)
    and i.approved_at<=c.admitted_at and s.person_id not in (h.holder_person_id,(c.signer_pin->'identity'->>'personId')::uuid)
    and not exists(select from private.attendance_v2_identity_incidents n where n.replaces_version=i.version)
    and exists(select from private.attendance_v2_identity_revisions a where a.employer_id=i.employer_id and a.staff_id=i.staff_id
      and a.organization_id=c.organization_id and a.kind='assignment' and a.state='approved'
      and daterange(a.effective_from,a.effective_until,'[)') && daterange(i.impact_from,i.impact_until,'[)'))
 );
end $$;
revoke all on function private.attendance_v2_identity_impact_valid(private.attendance_v2_identity_impact_cases,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- Serialize withdrawal and referral on the same mandate. Late withdrawal
-- cannot amend a recorded decision or create a second completed review.
create function private.attendance_v2_identity_impact_lock()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
 perform from private.attendance_v2_identity_impact_cases where case_id=new.case_id for update;
 if not found or exists(select from private.attendance_v2_identity_impact_reviews where case_id=new.case_id)
  or exists(select from private.attendance_v2_identity_impact_withdrawals where case_id=new.case_id)
 then raise check_violation;end if;
 return new;
end $$;
revoke all on function private.attendance_v2_identity_impact_lock() from public,anon,authenticated,service_role,mcp_import;
create trigger referral_guard before insert on private.attendance_v2_identity_impact_reviews
 for each row execute function private.attendance_v2_identity_impact_lock();
create trigger withdrawal_guard before insert on private.attendance_v2_identity_impact_withdrawals
 for each row execute function private.attendance_v2_identity_impact_lock();

-- Restricted intake. Only an attested case, never a caller-supplied staff id,
-- can be opened in the business application.
create function private.admit_attendance_v2_identity_impact(
 p_org uuid,p_employer uuid,p_office uuid,p_incident bigint,p_issuer bigint,p_mode bigint,
 p_basis uuid,p_digest text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_identity_impact_cases%rowtype; t timestamptz;
begin
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for no key update;
 if not found then return null;end if;
 t:=clock_timestamp();
 select e.holder_actor_id into strict c.operator_id from private.attendance_v2_privilege_events e where e.version=p_issuer;
 c.case_id:=gen_random_uuid();c.review_id:=gen_random_uuid();c.incident_version:=p_incident;
 c.organization_id:=p_org;c.employer_id:=p_employer;c.office_id:=p_office;c.mode_version:=p_mode;
 c.issuer_version:=p_issuer;c.signer_pin:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,t,true);
 c.basis_id:=p_basis;c.evidence_digest:=p_digest;c.admitted_at:=t;c.expires_at:=p_expires;
 if not private.attendance_v2_identity_impact_valid(c,t) then return null;end if;
 insert into private.attendance_v2_identity_impact_cases select c.*;
 return c.case_id;
exception when no_data_found or too_many_rows or integrity_constraint_violation or data_exception then return null;
end $$;
revoke all on function private.admit_attendance_v2_identity_impact(uuid,uuid,uuid,bigint,bigint,bigint,uuid,text,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- Returned only inside SECURITY DEFINER wrappers. The full evidence is
-- append-only. The projection has no source, user, staff or employer IDs.
create function private.attendance_v2_identity_impact_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 c private.attendance_v2_identity_impact_cases%rowtype; events jsonb; items jsonb; v_from date; v_until date;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed'
  or not private.attendance_v2_privilege_session_at(clock_timestamp()) then return null;end if;
 select * into strict c from private.attendance_v2_identity_impact_cases x where
  (x.organization_id,x.case_id,x.operator_id)=(p_org,p_case,auth.uid()) and x.expires_at>clock_timestamp();
 if p_write then
  perform from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 else
  perform from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
 end if;
 if not found then return null;end if;
 if p_write then
  perform from private.attendance_v2_identity_impact_cases where case_id=p_case for update;
 else
  perform from private.attendance_v2_identity_impact_cases where case_id=p_case for share;
 end if;
 perform from private.attendance_v2_office_controls where (organization_id,state_version,mode)=(p_org,c.mode_version,'formal') for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform from public.profiles where id=c.operator_id and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform from auth.users where id=c.operator_id for share;
 perform from public.organization_members where user_id=c.operator_id and organization_id=p_org for share;
 perform private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,clock_timestamp(),true);
 if not private.attendance_v2_identity_impact_valid(c,clock_timestamp()) then return null;end if;
 select impact_from,impact_until into strict v_from,v_until from private.attendance_v2_identity_incidents where version=c.incident_version;
 with findings as (
  select e.*,case
   when e.kind='authority' then 'recheck-access'
   when e.stage in ('release','issue','retrieve','adjust','withdraw') then 'hold-disclosure'
   else 'request-reapproval' end as disposition
  from private.attendance_v2_identity_impacts(p_org,c.office_id,c.incident_version) e
 ), numbered as (
  select f.*,row_number() over(order by acted_at,kind,stage,source_ref,original_actor) as seq from findings f
 )
 select coalesce(jsonb_agg(to_jsonb(n) order by seq),'[]'),coalesce(jsonb_agg(jsonb_build_object(
  'kind',kind,'stage',stage,'from',affected_from,'until',affected_until,
  'actedOn',(acted_at at time zone 'Asia/Tokyo')::date,'subject',as_subject,'operator',as_operator,'decision',disposition
 ) order by seq),'[]') into events,items from numbered n;
 if not private.attendance_v2_privilege_session_at(clock_timestamp())
  or not private.attendance_v2_identity_impact_valid(c,clock_timestamp()) then return null;end if;
 return jsonb_build_object('privateEvents',events,'items',items,'from',v_from,'until',v_until,
   'caseId',p_case,'reviewId',c.review_id,'canConfirm',coalesce(public.current_user_has_password(),false),
   'pin',encode(sha256(convert_to(jsonb_build_array(p_case,c.incident_version,events)::text,'UTF8')),'hex'));
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_identity_impact_state(uuid,uuid,boolean)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_identity_impact(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;
begin
 s:=private.attendance_v2_identity_impact_state(p_organization_id,p_case_id,false);
 if s is null then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.identity_impact.read','attendance_v2_identity_impact_case',p_case_id::text,'success');
 if private.attendance_v2_identity_impact_state(p_organization_id,p_case_id,false) is distinct from s
 then raise serialization_failure;end if;
 return s-'privateEvents';
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;
revoke all on function public.read_attendance_v2_identity_impact(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_identity_impact(uuid,uuid) to authenticated;

create function public.confirm_attendance_v2_identity_impact(
 p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_pin text,p_reauth_token text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare s jsonb;
begin
 s:=private.attendance_v2_identity_impact_state(p_organization_id,p_case_id,true);
 if s is null or not (s->>'canConfirm')::boolean or (s->>'reviewId')::uuid is distinct from p_review_id
  or s->>'pin' is distinct from p_pin
  or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_case_id,null,p_review_id,p_reauth_token)
 then return 'held';end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.identity_impact.refer','attendance_v2_identity_impact_case',p_case_id::text,'success');
 if private.attendance_v2_identity_impact_state(p_organization_id,p_case_id,true) is distinct from s
 then raise serialization_failure;end if;
 insert into private.attendance_v2_identity_impact_reviews(case_id,actor_id,recorded_at,impact_pin,decisions)
 values(p_case_id,auth.uid(),clock_timestamp(),p_pin,s->'privateEvents');
 return 'referred';
exception when serialization_failure or deadlock_detected or data_exception or integrity_constraint_violation then return 'held';
end $$;
revoke all on function public.confirm_attendance_v2_identity_impact(uuid,uuid,uuid,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.confirm_attendance_v2_identity_impact(uuid,uuid,uuid,text,text) to authenticated;
