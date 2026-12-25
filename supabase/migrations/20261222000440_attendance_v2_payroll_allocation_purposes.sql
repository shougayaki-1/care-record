-- #303: additive protected allocation evidence purposes. Independent nonpayroll worker scope; no payroll amount, formal output, data access or grant is seeded.
create or replace function private.attendance_v2_q11_binding_for_purpose(p_binding bigint,p_operation text,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
 select case when p_operation in ('payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') then exists(
 select 1 from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_ordinary_payroll_setup_receipts r on (r.binding_version,r.payroll_version)=(b.version,b.payroll_version)
 join private.attendance_v2_ordinary_payroll_setup_cases c on c.decision_id=r.decision_id
 where b.version=p_binding and b.binding_kind='worker' and b.payroll_version is not null
 and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
 and private.attendance_v2_ordinary_payroll_setup_is_current(b.organization_id,b.employer_id,b.office_id,b.staff_id,b.payroll_version,b.version,
 r.rate_version,null,c.mode_version,c.scope_from,c.scope_until,p_at)
 ) when p_operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read') then private.attendance_v2_independent_worker_binding_current(p_binding,p_at)
 else false end
$$;
alter table private.attendance_v2_privilege_decisions
  drop constraint attendance_v2_privilege_decisions_operation_check,
  add constraint attendance_v2_privilege_decisions_operation_check check (operation in
    ('read-office-settings','configure-office-settings','attendance-view-own','attendance-view-detail',
      'attendance-request-own-correction','attendance-submit-own-initial','attendance-approve','attendance-finalize','payroll-finalize',
      'payroll-simulate','payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate',
      'attendance-reopen','attendance-schedule-propose','attendance-schedule-confirm','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read'));

alter table private.attendance_v2_ordinary_approval_cases
  drop constraint attendance_v2_ordinary_approval_cases_operation_check,
  add constraint attendance_v2_ordinary_approval_cases_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read'));

alter table private.attendance_v2_ordinary_offers
  drop constraint attendance_v2_ordinary_offers_operation_check,
  add constraint attendance_v2_ordinary_offers_operation_check check (operation in
    ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage',
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read'));

alter table private.attendance_v2_privilege_decisions
 drop constraint attendance_v2_privilege_decisions_q11_relation_check,
 add constraint attendance_v2_privilege_decisions_q11_relation_check check (
   (operation not in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own') or relation is not distinct from 'own')
   and (operation not in ('attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') or relation is not distinct from 'other'));
alter table private.attendance_v2_ordinary_approval_cases
 drop constraint attendance_v2_ordinary_q11_intake_check,
 add constraint attendance_v2_ordinary_q11_intake_check check(operation not in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') or protected_intake_required);

alter table private.attendance_v2_ordinary_approval_cases
 drop constraint attendance_v2_ordinary_q11_own_check,
 add constraint attendance_v2_ordinary_q11_own_check check(operation not in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own') or
   (worker_id is not distinct from target_staff_id and worker_person_id::text is not distinct from(target_pin->>'personId'))),
 add constraint attendance_v2_ordinary_allocation_other_check check(operation not in ('payroll-allocation-confirm','payroll-allocation-read') or
   (worker_person_id is not null and target_pin->>'personId' is not null
     and worker_person_id::text is distinct from (target_pin->>'personId')));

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
    when 'attendance-external-work-submit-own' then p_relation='own'
    when 'attendance-external-work-view-own' then p_relation='own'
    when 'attendance-visit-duty-submit-own' then p_relation='own'
    when 'attendance-visit-duty-view-own' then p_relation='own'
    when 'payroll-allocation-submit-own' then p_relation='own'
    when 'payroll-allocation-view-own' then p_relation='own'
    when 'attendance-holiday-calendar-propose' then p_relation='other'
    when 'attendance-holiday-calendar-confirm' then p_relation='other'
    when 'attendance-external-work-confirm' then p_relation='other'
    when 'attendance-external-work-view-confirmed' then p_relation='other'
    when 'attendance-rule-propose' then p_relation='other'
    when 'attendance-rule-confirm' then p_relation='other'
    when 'attendance-rule-read' then p_relation='other'
    when 'attendance-ordinary-calculation-read' then p_relation='other'
    when 'attendance-visit-duty-confirm' then p_relation='other'
    when 'payroll-allocation-confirm' then p_relation='other'
    when 'payroll-allocation-read' then p_relation='other'
    when 'payroll-source-propose' then p_relation='other'
    when 'payroll-source-confirm' then p_relation='other'
    when 'payroll-source-read' then p_relation='other'
    when 'payroll-item-master-propose' then p_relation='other'
    when 'payroll-item-master-confirm' then p_relation='other'
    when 'payroll-item-master-read' then p_relation='other'
    when 'payroll-ordinary-value-propose' then p_relation='other'
    when 'payroll-ordinary-value-confirm' then p_relation='other'
    when 'payroll-ordinary-value-read' then p_relation='other'
    when 'payroll-ordinary-candidate-read' then p_relation='other'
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
      'attendance-view-own','attendance-request-own-correction','attendance-reopen','payroll-export-formal','payroll-retrieve-output','attendance-schedule-propose','attendance-schedule-confirm','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read')
    or p_action is null or p_action not in ('issue','revoke-grant')
    or (p_action='revoke-grant') is distinct from (p_prior_version is not null)
    or (p_operation in ('payroll-export-formal','payroll-retrieve-output') and p_action<>'revoke-grant')
    or not coalesce(isfinite(p_scope_from) and isfinite(p_scope_until) and p_scope_from<p_scope_until
      and isfinite(p_valid_from) and isfinite(p_valid_until) and p_valid_from<p_valid_until,false)
    or p_evidence is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or p_reason is null or p_reason<>btrim(p_reason) or length(p_reason) not between 1 and 500 or p_reason ~ '[[:cntrl:]]'
  then return null; end if;
  is_own:=p_operation in ('attendance-view-own','attendance-request-own-correction','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own');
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
  if p_action='issue' and p_operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(binding.version,p_operation,now_at) then return null;end if;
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

create or replace function private.attendance_v2_ordinary_approval_case_step(p_org uuid,p_case uuid,p_review uuid,p_token text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_approval_cases%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  old_grant private.attendance_v2_privilege_events%rowtype; state jsonb; at_write timestamptz; record_pin uuid;
  binding_relation text;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  state:=private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true);
  if state->>'status' is distinct from 'ready' then return state; end if;
  if state->>'stage' is distinct from p_stage or state->>'reviewId' is distinct from p_review::text
    or (state->>'canReauthenticateWithPassword')::boolean is distinct from true
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,p_case,null,p_review,p_token)
  then return held; end if;
  if private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true) is distinct from state then raise check_violation; end if;
  select a.* into strict c from private.attendance_v2_ordinary_approval_cases a where a.case_id=p_case;
  at_write:=pg_catalog.clock_timestamp();
  if c.action='issue' and c.operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(c.binding_version,c.operation,at_write) then raise check_violation;end if;
  if p_stage='review' then
    insert into private.attendance_v2_ordinary_approval_confirmations(case_id,actor_id,confirmed_at) values(p_case,auth.uid(),at_write);
  elsif c.operation='ordinary-one-stage' then
    insert into private.attendance_v2_ordinary_approval_policies(case_id,organization_id,employer_id,office_id,
      mode_version,binding_version,scope_from,scope_until,valid_from,valid_until,recorded_at)
    values(p_case,p_org,c.employer_id,c.office_id,c.mode_version,c.binding_version,c.scope_from,c.scope_until,c.valid_from,c.valid_until,at_write);
  else
    binding_relation:=case when c.operation in ('attendance-view-own','attendance-request-own-correction','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own') then 'own' else 'other' end;
    issuer:=private.attendance_v2_privilege_current_event(c.issuer_version,at_write);
    if c.prior_version is not null then
      select * into strict old_grant from private.attendance_v2_privilege_events q where q.version=c.prior_version;
    end if;
    record_pin:=coalesce(old_grant.record_id,pg_catalog.gen_random_uuid());
    insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
      actor_person_id,actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,
      target_actor_id,target_staff_id,target_person_id,target_account_version,target_authority_version,target_incident_version,
      subject_person_id,operation,relation,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
    values(p_case,p_org,c.employer_id,c.action,issuer.holder_actor_id,issuer.holder_staff_id,issuer.holder_person_id,
      issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,c.binding_version,record_pin,
      c.target_actor_id,c.target_staff_id,(c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,
      (c.target_pin->>'actorAuthorityVersion')::bigint,(c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.operation,
      binding_relation,c.evidence_id,(at_write at time zone 'Asia/Tokyo')::date,c.recorded_at,c.recorded_at,c.expires_at,c.reason);
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
      holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,
      relation,binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,replaces_version,mode_version,recorded_at)
    values(record_pin,p_org,c.employer_id,'grant',c.action='issue',p_case,c.target_actor_id,(c.target_pin->>'personId')::uuid,
      c.target_staff_id,(c.target_pin->>'accountVersion')::bigint,(c.target_pin->>'actorAuthorityVersion')::bigint,
      (c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.operation,binding_relation,c.binding_version,c.scope_from,c.scope_until,
      c.valid_from,c.valid_until,issuer.holder_person_id,coalesce(old_grant.basis_version,issuer.version),c.prior_version,c.mode_version,at_write);
  end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_org,auth.uid(),'attendance_v2.ordinary_approval.'||p_stage,'attendance_v2_ordinary_approval_case',p_case::text,
    auth.jwt()->>'session_id',p_review::text,'success',pg_catalog.jsonb_build_object('operation',c.operation,'action',c.action));
  if private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true)->>'status' is distinct from
    (case when p_stage='review' then 'confirmed' else 'applied' end) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status',case when p_stage='review' then 'confirmed' else 'applied' end);
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;


-- New protected offers require independently current binding evidence at
-- admission, and the native recorder/step repeat it under the same locks.
create or replace function private.attendance_v2_q11_offer_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and new.action='issue'
 and not private.attendance_v2_q11_binding_for_purpose(new.binding_version,new.operation,pg_catalog.clock_timestamp())
 then raise check_violation;end if;return new;
end $$;

-- The offer expired long ago in normal operation. Prove the historical
-- confirmation and sealed custody *at issuance*, and current membership,
-- binding and issuer separately. This helper is not session authorization.
create or replace function private.attendance_v2_ordinary_grant_provenance(p_grant bigint,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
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
$$;

create or replace function private.admit_attendance_v2_ordinary_offer(
  p_org uuid,p_employer uuid,p_office uuid,p_issuer_version bigint,p_binding_version bigint,
  p_operation text,p_action text,p_prior_version bigint,p_target_actor uuid,p_target_staff uuid,
  p_scope_from date,p_scope_until date,p_valid_from date,p_valid_until date,p_evidence uuid,p_fingerprint text,
  p_reason text,p_expires_at timestamptz,p_independent_basis uuid,p_document_reference text
)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare issuer private.attendance_v2_privilege_events%rowtype; reviewer jsonb; mode_pin bigint;
  v_offer uuid; at_admit timestamptz; today date;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select o.state_version into mode_pin from private.attendance_v2_office_controls o
    where o.organization_id=p_org and (o.mode='formal' or p_action='revoke-grant') for share;
  if mode_pin is null then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(p_issuer_version,pg_catalog.clock_timestamp());
  if issuer.kind is distinct from 'responsible' or (issuer.organization_id,issuer.employer_id) is distinct from (p_org,p_employer)
    then return null; end if;
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,pg_catalog.clock_timestamp());
  at_admit:=pg_catalog.clock_timestamp();
  today:=(at_admit at time zone 'Asia/Tokyo')::date;
  if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=at_admit
    or p_expires_at>least(at_admit+interval '30 minutes',(today+1)::timestamp at time zone 'Asia/Tokyo')
    or reviewer is null or reviewer->>'actorId'=issuer.holder_actor_id::text
    or reviewer->'identity'->>'personId'=issuer.holder_person_id::text
    or reviewer is distinct from private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,at_admit,false)
    or (private.attendance_v2_office_grant_issuer(p_org,p_office,issuer.holder_actor_id,at_admit)).version is distinct from p_issuer_version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,at_admit)
    or not exists(select 1 from private.attendance_v2_privilege_bindings b
      where (b.organization_id,b.employer_id,b.office_id,b.version)=(p_org,p_employer,p_office,p_binding_version)
        and b.binding_kind=case when p_operation='ordinary-one-stage' then 'office-settings' else 'worker' end
        and (p_operation not in ('attendance-view-own','attendance-request-own-correction','attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own') or b.staff_id=p_target_staff))
    then return null; end if;
  if p_action='issue' and p_operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(p_binding_version,p_operation,at_admit) then return null;end if;
  insert into private.attendance_v2_ordinary_offers(
    organization_id,employer_id,office_id,issuer_version,issuer_actor_id,reviewer_pin,mode_version,binding_version,operation,action,
    prior_version,target_actor_id,target_staff_id,scope_from,scope_until,valid_from,valid_until,evidence_id,independent_basis_id,
    document_reference,fingerprint,reason,admitted_at,expires_at)
  values(p_org,p_employer,p_office,p_issuer_version,issuer.holder_actor_id,reviewer,mode_pin,p_binding_version,p_operation,p_action,
    p_prior_version,p_target_actor,p_target_staff,p_scope_from,p_scope_until,p_valid_from,p_valid_until,p_evidence,p_independent_basis,
    p_document_reference,p_fingerprint,p_reason,at_admit,p_expires_at)
  returning offer_id into v_offer;
  return v_offer;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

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
    or (o.action='issue' and o.operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(o.binding_version,o.operation,at_read))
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

create or replace function private.attendance_v2_ordinary_approval_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_approval_cases%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  now_at timestamptz; reviewer jsonb; current_mode text; mode_pin bigint; stage text; action_id uuid; checker uuid;
  confirmed boolean; work_assignment bigint; mask constant jsonb:='{"status":"denied"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return mask; end if;
  select * into c from private.attendance_v2_ordinary_approval_cases a where (a.organization_id,a.case_id)=(p_org,p_case)
    and auth.uid() in (a.issuer_actor_id,a.reviewer_actor_id);
  if not found then return mask; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return mask; end if;
  select mode,state_version into current_mode,mode_pin from private.attendance_v2_office_controls where organization_id=p_org for share;
  if not private.attendance_v2_privilege_lock_session() then return mask; end if;
  -- Only this browser principal's active workspace is pinned. Do not lock
  -- other profiles or derive role/authority from the workspace selector.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org
    and p.deleted_at is null for share;
  if not found then return mask; end if;
  checker:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org,c.employer_id);
  if checker is null then return mask; end if;
  perform 1 from auth.users u where u.id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id,checker) order by u.id for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id in(c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id) and o.deleted_at is null
    order by m.user_id for share of m,o;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at) or now_at>=c.expires_at
    or not private.attendance_v2_ordinary_custody_current(c,now_at)
    or mode_pin is distinct from c.mode_version or (c.action='issue' and current_mode is distinct from 'formal') then return mask; end if;
  issuer:=private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at);
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at);
  now_at:=pg_catalog.clock_timestamp();
  if issuer.version is distinct from c.issuer_version or reviewer is null
    or reviewer is distinct from c.reviewer_pin or now_at>=c.expires_at
    or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or not exists(select 1 from auth.users u where id=c.reviewer_actor_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now_at))
    or (c.action='issue' and c.operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(c.binding_version,c.operation,now_at))
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')))))
  then return mask; end if;
  if private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    then return mask; end if;
  if c.action='issue' and c.target_actor_id is not null then
    select w.assignment_version into work_assignment from private.attendance_v2_privilege_bindings w where w.version=c.binding_version;
    if private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at) is distinct from c.worker_label
      or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at)
        is distinct from c.target_label then return mask; end if;
  end if;
  -- All potential waits over. The #207 custody source is still locked;
  -- re-resolve #210 authoritative signer/withdrawal/assignment and the
  -- current issuer before releasing any personal display or making a write.
  now_at:=pg_catalog.clock_timestamp();
  if now_at>=c.expires_at or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or (private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at)).version is distinct from c.issuer_version
    or not private.attendance_v2_ordinary_custody_current(c,now_at)
    or private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at,false) is distinct from c.reviewer_pin
    or private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    or (c.action='issue' and c.operation in ('attendance-external-work-submit-own','attendance-external-work-view-own','attendance-visit-duty-submit-own','attendance-visit-duty-view-own','payroll-allocation-submit-own','payroll-allocation-view-own','attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm','attendance-external-work-confirm','attendance-external-work-view-confirmed','attendance-rule-propose','attendance-rule-confirm','attendance-rule-read','attendance-ordinary-calculation-read','attendance-visit-duty-confirm','payroll-allocation-confirm','payroll-allocation-read','payroll-source-propose','payroll-source-confirm','payroll-source-read','payroll-item-master-propose','payroll-item-master-confirm','payroll-item-master-read','payroll-ordinary-value-propose','payroll-ordinary-value-confirm','payroll-ordinary-value-read','payroll-ordinary-candidate-read') and not private.attendance_v2_q11_binding_for_purpose(c.binding_version,c.operation,now_at))
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (now_at at time zone 'Asia/Tokyo')::date not between c.valid_from and c.valid_until-1
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at,false) is distinct from c.worker_label
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at,false)
          is distinct from c.target_label))))
    then return mask; end if;
  if c.action='issue' and c.operation='ordinary-one-stage' and exists(
    select 1 from private.attendance_v2_ordinary_approval_policies p where (p.organization_id,p.employer_id,p.office_id)=(p_org,c.employer_id,c.office_id)
      and p.scope_from<c.scope_until and c.scope_from<p.scope_until and p.case_id<>c.case_id
  ) then return '{"status":"held"}'::jsonb; end if;
  if exists(select 1 from private.attendance_v2_privilege_decisions d where d.decision_id=p_case)
    or exists(select 1 from private.attendance_v2_ordinary_approval_policies p where p.case_id=p_case)
  then return '{"status":"applied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_approval_confirmations x where x.case_id=p_case and x.actor_id=c.reviewer_actor_id) into confirmed;
  if auth.uid()=c.reviewer_actor_id and confirmed then return '{"status":"confirmed"}'::jsonb; end if;
  if auth.uid()=c.issuer_actor_id and not confirmed then return '{"status":"held"}'::jsonb; end if;
  stage:=case when auth.uid()=c.reviewer_actor_id then 'review' else 'apply' end;
  action_id:=case when stage='review' then c.review_id else c.case_id end;
  return pg_catalog.jsonb_build_object('status','ready','stage',stage,'caseId',c.case_id,'reviewId',action_id,
    'operation',c.operation,'action',c.action,'scopeFrom',c.scope_from,'scopeUntil',c.scope_until,'validFrom',c.valid_from,
    'validUntil',c.valid_until,'expiresAt',c.expires_at,'officeLabel',c.office_label,'workerLabel',c.worker_label,
    'targetLabel',c.target_label,'canReauthenticateWithPassword',public.current_user_has_password());
end $$;
