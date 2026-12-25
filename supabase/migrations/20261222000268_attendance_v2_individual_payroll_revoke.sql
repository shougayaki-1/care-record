-- #510/#305: revoke precisely one previously issued #231 payroll role.
-- No payroll grant publisher, payroll calculation, source rewrite or new
-- browser permission. Reuse #233 sealed offers and #215 independent review.
alter table private.attendance_v2_ordinary_approval_cases
  drop constraint attendance_v2_ordinary_approval_cases_operation_check,
  add constraint attendance_v2_ordinary_approval_cases_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output')),
  add constraint attendance_v2_ordinary_approval_cases_payroll_revoke_check
    check (operation not in ('payroll-export-formal','payroll-retrieve-output')
      or (action='revoke-grant' and protected_intake_required));

alter table private.attendance_v2_ordinary_offers
  drop constraint attendance_v2_ordinary_offers_operation_check,
  add constraint attendance_v2_ordinary_offers_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output')),
  add constraint attendance_v2_ordinary_offers_payroll_revoke_check
    check (operation not in ('payroll-export-formal','payroll-retrieve-output') or action='revoke-grant');

-- Historical, immutable, exact #231 issuance (even when the payroll packet
-- has expired or been withdrawn). This is proof of WHAT may be deactivated,
-- never permission to run payroll. Current F1/F2 and the new sealed offer
-- are still required by #233/#215. A competing replacement invalidates it.
-- Only post-write readback may accept the replacement by this exact case.
create function private.attendance_v2_payroll_revoke_origin(p_grant bigint,p_completed_case uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  with scoped as materialized (
    select d.participants->'subject'->>'label' worker_label,
      target.pin->>'label' target_label,target.pin->'assignmentVersion' target_assignment
    from private.attendance_v2_privilege_events e
    join private.attendance_v2_privilege_decisions v on v.decision_id=e.decision_id
    join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
    join private.attendance_v2_ordinary_payroll_setup_receipts r
      on (r.organization_id,r.binding_version,r.payroll_version)=(e.organization_id,b.version,b.payroll_version)
      and e.version=any(r.grant_versions)
    join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
    join private.attendance_v2_ordinary_payroll_setup_reviews q on q.decision_id=d.decision_id
      and (q.reviewer_id,q.review_id)=(d.reviewer_id,d.reviewer_ref)
    cross join lateral pg_catalog.jsonb_array_elements(d.participants->'grants') target(pin)
    where e.version=p_grant and e.active and e.kind='grant' and e.relation='other'
      and e.operation in ('payroll-export-formal','payroll-retrieve-output')
      and e.holder_person_id<>e.subject_person_id and e.replaces_version is null
      and (d.organization_id,d.employer_id,d.office_id,d.staff_id,d.mode_version,d.assignment_version,d.employment_version)
        =(e.organization_id,e.employer_id,b.office_id,b.staff_id,e.mode_version,b.assignment_version,b.employment_version)
      and (b.organization_id,b.employer_id,b.binding_kind)=(e.organization_id,e.employer_id,'worker')
      and (e.scope_from,e.scope_until,e.valid_from,e.valid_until,e.basis_version)
        =(d.scope_from,d.scope_until,d.scope_from,d.grant_valid_until,d.responsible_version)
      and (v.organization_id,v.employer_id,v.binding_version,v.action,v.operation,v.relation,v.independent_source_id,v.actor_id,v.target_record_id)
        =(e.organization_id,e.employer_id,e.binding_version,'issue',e.operation,'other',d.grant_source,d.operator_id,e.record_id)
      and v.actor_person_id::text=d.participants->'operator'->>'personId'
      and v.target_person_id=e.holder_person_id and v.target_actor_id=e.holder_actor_id
      and e.issued_by_person_id=v.actor_person_id
      and e.subject_person_id::text=d.participants->'subject'->>'personId'
      and b.staff_id::text=d.participants->'subject'->>'staffId'
      and (target.pin->>'operation',target.pin->>'actorId',target.pin->>'staffId',target.pin->>'personId',
        target.pin->>'accountVersion',target.pin->>'authorityVersion',target.pin->>'incidentVersion')
        is not distinct from (e.operation,e.holder_actor_id::text,e.holder_staff_id::text,e.holder_person_id::text,
          e.holder_account_version::text,e.holder_authority_version::text,e.holder_incident_version::text)
      and q.confirmed_at>=d.recorded_at and q.confirmed_at<d.expires_at
      and r.created_at>=q.confirmed_at and r.created_at<d.expires_at
      and e.recorded_at>=q.confirmed_at and e.recorded_at<d.expires_at
      and exists(select 1 from private.attendance_v2_ordinary_payroll_setup_sources s
        where (s.decision_id,s.source_key,s.source_kind)=(d.decision_id,d.grant_source::text,'grant'))
      and not exists(select 1 from private.attendance_v2_privilege_events later
        where later.replaces_version=e.version
          and not coalesce(p_completed_case is not null and later.decision_id=p_completed_case
            and later.kind='grant' and not later.active and later.record_id=e.record_id
            and private.attendance_v2_privilege_same_authority(e,later)
            and exists(select 1 from private.attendance_v2_privilege_decisions end_decision
              where end_decision.decision_id=p_completed_case and end_decision.action='revoke-grant'),false))
  )
  select pg_catalog.jsonb_build_object('workerLabel',s.worker_label,'targetLabel',s.target_label,
    'targetAssignmentVersion',s.target_assignment)
  from scoped s where (select count(*) from scoped)=1
    and char_length(s.worker_label) between 1 and 120 and s.worker_label=btrim(s.worker_label) and s.worker_label !~ '[[:cntrl:]]'
    and char_length(s.target_label) between 1 and 120 and s.target_label=btrim(s.target_label) and s.target_label !~ '[[:cntrl:]]'
    and (s.target_assignment#>>'{}') ~ '^[1-9][0-9]{0,15}$'
$$;

-- Reject mismatched protected offers at admission rather than displaying
-- a candidate with an invalid or ambiguously selected prior payroll grant.
create function private.attendance_v2_payroll_offer_revoke_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare e private.attendance_v2_privilege_events%rowtype;
begin
  if new.operation not in ('payroll-export-formal','payroll-retrieve-output') then return new; end if;
  select * into e from private.attendance_v2_privilege_events q where q.version=new.prior_version;
  if not found or new.action<>'revoke-grant' or private.attendance_v2_payroll_revoke_origin(new.prior_version) is null
    or (e.organization_id,e.employer_id,e.binding_version,e.operation,e.holder_actor_id,e.holder_staff_id,
      e.scope_from,e.scope_until,e.valid_from,e.valid_until)
      is distinct from (new.organization_id,new.employer_id,new.binding_version,new.operation,new.target_actor_id,new.target_staff_id,
        new.scope_from,new.scope_until,new.valid_from,new.valid_until)
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=e.binding_version and b.office_id=new.office_id)
  then raise check_violation; end if;
  return new;
end $$;
create trigger ordinary_payroll_revoke_offer before insert on private.attendance_v2_ordinary_offers
  for each row execute function private.attendance_v2_payroll_offer_revoke_guard();

create or replace function private.record_attendance_v2_ordinary_approval_case(
  p_org uuid,p_employer uuid,p_office uuid,p_issuer_version bigint,p_binding_version bigint,
  p_operation text,p_action text,p_prior_version bigint,p_target_actor uuid,p_target_staff uuid,
  p_scope_from date,p_scope_until date,p_valid_from date,p_valid_until date,p_evidence uuid,p_fingerprint text,
  p_reason text,p_expires_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; today date; mode_pin bigint; issuer private.attendance_v2_privilege_events%rowtype;
  old_grant private.attendance_v2_privilege_events%rowtype; binding private.attendance_v2_privilege_bindings%rowtype;
  reviewer jsonb; target jsonb; worker_person uuid; key uuid; confirmation_key uuid;
  office_display text; worker_display text; target_display text; target_assignment bigint;
  is_own boolean; payroll_origin jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_operation is null or p_operation not in ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output')
    or p_action is null or p_action not in ('issue','revoke-grant')
    or (p_action='revoke-grant') is distinct from (p_prior_version is not null)
    or (p_operation in ('payroll-export-formal','payroll-retrieve-output') and p_action<>'revoke-grant')
    or not coalesce(isfinite(p_scope_from) and isfinite(p_scope_until) and p_scope_from<p_scope_until
      and isfinite(p_valid_from) and isfinite(p_valid_until) and p_valid_from<p_valid_until,false)
    or p_evidence is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or p_reason is null or p_reason<>btrim(p_reason) or length(p_reason) not between 1 and 500 or p_reason ~ '[[:cntrl:]]'
  then return null; end if;
  is_own:=p_operation in ('attendance-view-own','attendance-request-own-correction');
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c where c.organization_id=p_org
    and (c.mode='formal' or p_action='revoke-grant') for share;
  if mode_pin is null then return null; end if;
  now_at:=pg_catalog.clock_timestamp(); today:=(now_at at time zone 'Asia/Tokyo')::date;
  if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=now_at
    or p_expires_at>least(now_at+interval '30 minutes',(today+1)::timestamp at time zone 'Asia/Tokyo') then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(p_issuer_version,now_at);
  if issuer.kind is distinct from 'responsible' or (issuer.organization_id,issuer.employer_id) is distinct from(p_org,p_employer)
    or (private.attendance_v2_office_grant_issuer(p_org,p_office,issuer.holder_actor_id,now_at)).version is distinct from issuer.version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,now_at) then return null; end if;
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,now_at);
  now_at:=pg_catalog.clock_timestamp();
  if (now_at at time zone 'Asia/Tokyo')::date is distinct from today or now_at>=p_expires_at then return null; end if;
  if reviewer is null or reviewer->>'actorId'=issuer.holder_actor_id::text
    or reviewer->'identity'->>'personId'=issuer.holder_person_id::text
    or not exists(select 1 from auth.users u where u.id=(reviewer->>'actorId')::uuid and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now_at)) then return null; end if;
  select * into binding from private.attendance_v2_privilege_bindings b where b.version=p_binding_version
    and (b.organization_id,b.employer_id,b.office_id)=(p_org,p_employer,p_office);
  if not found then return null; end if;
  office_display:=private.attendance_v2_ordinary_office_label(p_org,p_employer,p_office,issuer.version);
  if office_display is null then return null; end if;
  if p_action='issue' and (p_valid_from<>today or p_scope_from<greatest(binding.valid_from,issuer.scope_from)
    or p_scope_until>least(binding.valid_until,issuer.scope_until) or p_valid_until>least(binding.valid_until,issuer.valid_until)
    or not private.attendance_v2_privilege_binding_is_current(binding.version,now_at)) then return null; end if;
  if p_operation='ordinary-one-stage' then
    if p_action<>'issue' or p_target_staff is not null or p_target_actor is not null or binding.binding_kind<>'office-settings'
      or (private.attendance_v2_office_source_scope(p_org,p_employer,p_scope_from,p_scope_until)->>'bindingVersion')::bigint
        is distinct from binding.version then return null; end if;
  else
    if p_target_actor is null or p_target_staff is null or binding.binding_kind<>'worker'
      or (is_own and p_target_staff is distinct from binding.staff_id) then return null; end if;
    select s.person_id into worker_person from private.attendance_v2_identity_staff s
      where (s.employer_id,s.staff_id)=(p_employer,binding.staff_id);
    if worker_person is null or worker_person=issuer.holder_person_id
      or worker_person::text=reviewer->'identity'->>'personId' then return null; end if;
    if p_action='issue' then
      target:=private.resolve_attendance_v2_identity_person_at(p_employer,p_target_staff,p_target_actor,now_at);
      target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,p_target_staff,p_target_actor,now_at,true);
      worker_display:=private.attendance_v2_ordinary_staff_label(p_org,p_employer,binding.staff_id,binding.assignment_version,null,now_at);
      target_display:=private.attendance_v2_ordinary_staff_label(p_org,p_employer,p_target_staff,target_assignment,p_target_actor,now_at);
      if target is null or target_assignment is null or worker_display is null or target_display is null
        or not private.attendance_v2_ordinary_active_member(p_org,p_target_actor,pg_catalog.clock_timestamp()) then return null; end if;
    else
      select e.* into old_grant from private.attendance_v2_privilege_events e
        where e.version=p_prior_version and e.active and e.kind='grant'
          and (case when p_operation in ('payroll-export-formal','payroll-retrieve-output')
            then private.attendance_v2_payroll_revoke_origin(p_prior_version) is not null
            else exists(select 1 from private.attendance_v2_ordinary_approval_cases c where c.case_id=e.decision_id and c.action='issue') end)
          and not exists(
          select 1 from private.attendance_v2_privilege_events later where later.replaces_version=e.version);
      if not found or old_grant.subject_person_id is distinct from worker_person
        or old_grant.relation is distinct from (case when is_own then 'own' else 'other' end)
        or (old_grant.organization_id,old_grant.employer_id,old_grant.binding_version,old_grant.operation,
          old_grant.holder_actor_id,old_grant.holder_staff_id,old_grant.scope_from,old_grant.scope_until,old_grant.valid_from,old_grant.valid_until)
        is distinct from (p_org,p_employer,p_binding_version,p_operation,p_target_actor,p_target_staff,p_scope_from,p_scope_until,p_valid_from,p_valid_until)
        then return null; end if;
      if p_operation in ('payroll-export-formal','payroll-retrieve-output') then
        payroll_origin:=private.attendance_v2_payroll_revoke_origin(p_prior_version);
        if payroll_origin is null then return null; end if;
        worker_display:=payroll_origin->>'workerLabel';
        target_display:=payroll_origin->>'targetLabel';
        target_assignment:=(payroll_origin->>'targetAssignmentVersion')::bigint;
      else
        select c.worker_label,c.target_label,c.target_assignment_version into worker_display,target_display,target_assignment
          from private.attendance_v2_ordinary_approval_cases c where c.case_id=old_grant.decision_id and c.action='issue';
        if not found then return null; end if;
      end if;
      target:=pg_catalog.jsonb_build_object('personId',old_grant.holder_person_id,'accountVersion',old_grant.holder_account_version,
        'actorAuthorityVersion',old_grant.holder_authority_version,'incidentVersion',old_grant.holder_incident_version);
    end if;
    -- Use the independent canonical person and the exact binding, never a
    -- matching display label, V1 role, or the separately issued submit grant.
    if target->>'personId' is null or (target->>'personId')::uuid in (issuer.holder_person_id,
      (reviewer->'identity'->>'personId')::uuid)
      or (is_own and ((target->>'personId')::uuid is distinct from worker_person
        or target_assignment is distinct from binding.assignment_version))
      or (not is_own and (target->>'personId')::uuid=worker_person) then return null; end if;
  end if;
  insert into private.attendance_v2_ordinary_approval_cases(organization_id,employer_id,office_id,mode_version,issuer_version,
    issuer_actor_id,reviewer_actor_id,reviewer_pin,operation,action,prior_version,binding_version,worker_id,worker_person_id,
    target_actor_id,target_staff_id,target_pin,target_assignment_version,office_label,worker_label,target_label,
    scope_from,scope_until,valid_from,valid_until,evidence_id,fingerprint,reason,recorded_at,expires_at)
  values(p_org,p_employer,p_office,mode_pin,p_issuer_version,issuer.holder_actor_id,(reviewer->>'actorId')::uuid,
    reviewer,p_operation,p_action,p_prior_version,p_binding_version,binding.staff_id,worker_person,p_target_actor,p_target_staff,target,
    target_assignment,office_display,worker_display,target_display,p_scope_from,p_scope_until,p_valid_from,p_valid_until,p_evidence,p_fingerprint,p_reason,now_at,p_expires_at)
  returning case_id,review_id into key,confirmation_key;
  return pg_catalog.jsonb_build_object('caseId',key,'reviewId',confirmation_key);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_ordinary_custody_current(c private.attendance_v2_ordinary_approval_cases,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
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
  );
$$;

create or replace function private.attendance_v2_ordinary_offer_state(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_offers%rowtype; actor uuid:=auth.uid();
  at_read timestamptz; mode text; mode_pin bigint; display text;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  select * into o from private.attendance_v2_ordinary_offers q
    where (q.organization_id,q.offer_id,q.issuer_actor_id)=(p_org,p_offer,actor);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;
  end if;
  if not found then return null; end if;
  select c.mode,c.state_version into mode,mode_pin from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  if mode_pin is distinct from o.mode_version or (o.action='issue' and mode is distinct from 'formal')
    or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles p where p.id=actor and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return null; end if;
  perform private.attendance_v2_ordinary_reviewer_pin(p_org,o.employer_id,pg_catalog.clock_timestamp());
  perform 1 from auth.users u where u.id=actor for share;
  perform 1 from public.organization_members m join public.organizations g on g.id=m.organization_id
    where (m.organization_id,m.user_id)=(p_org,actor) and g.deleted_at is null for share of m,g;
  if not found then return null; end if;
  at_read:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(at_read) or at_read>=o.expires_at
    or not private.attendance_v2_ordinary_active_member(p_org,actor,at_read)
    or (private.attendance_v2_office_grant_issuer(p_org,o.office_id,actor,at_read)).version is distinct from o.issuer_version
    or private.attendance_v2_ordinary_reviewer_pin(p_org,o.employer_id,at_read,false) is distinct from o.reviewer_pin
    or (o.action='issue' and (not private.attendance_v2_privilege_binding_is_current(o.binding_version,at_read)
      or (at_read at time zone 'Asia/Tokyo')::date is distinct from o.valid_from))
    or (o.operation in ('payroll-export-formal','payroll-retrieve-output')
      and private.attendance_v2_payroll_revoke_origin(o.prior_version) is null)
    or exists(select 1 from private.attendance_v2_ordinary_offer_starts a where a.offer_id=p_offer)
    or exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=p_offer)
    then return null; end if;
  display:=private.attendance_v2_ordinary_office_label(p_org,o.employer_id,o.office_id,o.issuer_version);
  if display is null then return null; end if;
  return pg_catalog.jsonb_build_object('caseId',o.offer_id,'stage','start','operation',o.operation,
    'action',o.action,'expiresAt',o.expires_at,'officeLabel',display,'scopeFrom',o.scope_from,'scopeUntil',o.scope_until);
end $$;

revoke all on function private.attendance_v2_payroll_revoke_origin(bigint,uuid),
  private.attendance_v2_payroll_offer_revoke_guard(),
  private.record_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,bigint,bigint,text,text,bigint,uuid,uuid,date,date,date,date,uuid,text,text,timestamptz),
  private.attendance_v2_ordinary_custody_current(private.attendance_v2_ordinary_approval_cases,timestamptz),
  private.attendance_v2_ordinary_offer_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
