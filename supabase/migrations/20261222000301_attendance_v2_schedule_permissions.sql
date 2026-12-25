-- #294 / #510: a scheduled version can only be proposed and independently
-- confirmed by two distinct canonical people, each with their own worker grant.
-- Keep #233 sealed custody and #268 payroll revoke conditions exactly intact.
-- This migration does not issue any permissions or switch the runtime on.
alter table private.attendance_v2_privilege_decisions
  drop constraint attendance_v2_privilege_decisions_operation_check,
  add constraint attendance_v2_privilege_decisions_operation_check check (operation in
    ('read-office-settings','configure-office-settings','attendance-view-own','attendance-view-detail',
      'attendance-request-own-correction','attendance-submit-own-initial','attendance-approve','attendance-finalize','payroll-finalize',
      'payroll-simulate','payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate',
      'attendance-reopen','attendance-schedule-propose','attendance-schedule-confirm')),
  add constraint attendance_v2_privilege_decisions_schedule_other_check
    check (operation not in ('attendance-schedule-propose','attendance-schedule-confirm') or relation is not distinct from 'other');

alter table private.attendance_v2_ordinary_approval_cases
  drop constraint attendance_v2_ordinary_approval_cases_operation_check,
  add constraint attendance_v2_ordinary_approval_cases_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm'));

alter table private.attendance_v2_ordinary_offers
  drop constraint attendance_v2_ordinary_offers_operation_check,
  add constraint attendance_v2_ordinary_offers_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm'));

alter table private.attendance_v2_ordinary_approval_cases
  add constraint attendance_v2_ordinary_approval_cases_schedule_intake_check
  check (operation not in ('attendance-schedule-propose','attendance-schedule-confirm') or protected_intake_required);

create or replace function private.attendance_v2_privilege_use_kind(p_operation text,p_relation text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(case p_operation
    when 'read-office-settings' then p_relation='office'
    when 'configure-office-settings' then p_relation='office'
    when 'attendance-view-own' then p_relation='own'
    when 'attendance-request-own-correction' then p_relation='own'
    when 'attendance-submit-own-initial' then p_relation='own'
    when 'attendance-view-detail' then p_relation='other'
    when 'attendance-reopen' then p_relation='other'
    when 'attendance-schedule-propose' then p_relation='other'
    when 'attendance-schedule-confirm' then p_relation='other'
    else p_operation in ('attendance-approve','attendance-finalize','payroll-finalize','payroll-simulate',
      'payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate')
      and p_relation in ('own','other')
  end,false);
$$;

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
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm')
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

revoke all on function private.attendance_v2_privilege_use_kind(text,text),
  private.record_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,bigint,bigint,text,text,bigint,uuid,uuid,date,date,date,date,uuid,text,text,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
