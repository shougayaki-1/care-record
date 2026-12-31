-- #311 / #285. Extend #217's protected, independently confirmed decisions.
-- No new control, grant, initial date, application or job is seeded here.
-- prior_activation_id is the immediately preceding applied decision, including
-- a stop. Existing #217 receipts remain readable without inventing a date.
alter table private.attendance_v2_formal_mode_decisions
  add column effective_from date,
  add column previous_mode text,
  add column resume_basis text,
  drop constraint attendance_v2_formal_mode_decisions_action_check,
  drop constraint attendance_v2_formal_mode_decisions_check1,
  add constraint formal_transition check (
    (action='activate' and previous_mode='off' and setup_finish_id is not null
      and responsible_version is not null and prior_activation_id is null)
    or (action in ('stop','emergency') and setup_finish_id is null and responsible_version is null
      and prior_activation_id is not null and (previous_mode='formal' or (action='emergency' and previous_mode='normal-stop')))
    or (action='resume' and previous_mode in ('normal-stop','emergency-stop') and setup_finish_id is null
      and responsible_version is not null and prior_activation_id is not null)),
  add constraint formal_resume_proof check ((action='resume')=(resume_basis is not null)
    and (resume_basis is null or resume_basis ~ '^[a-f0-9]{64}$'));
alter table private.attendance_v2_formal_mode_decisions
  add constraint formal_transition_dated check (previous_mode is not null and
    (action in ('stop','emergency') or (effective_from is not null and
      effective_from between date '1000-01-01' and (recorded_at at time zone 'Asia/Tokyo')::date))) not valid;
alter table private.attendance_v2_formal_mode_applications
  drop constraint attendance_v2_formal_mode_applications_next_mode_check,
  add constraint formal_target check (next_mode in ('formal','normal-stop','emergency-stop'));
create index attendance_v2_formal_decision_epoch on private.attendance_v2_formal_mode_decisions
  (organization_id,expected_mode_version,expires_at);

-- #455 may use only the current, protected formal generation. The original
-- boundary survives a restart. Null never supplies a default for a new case.
create function private.attendance_v2_formal_start(p_org uuid,p_mode bigint)
returns date language sql stable security invoker set search_path='' as $$
  select d.effective_from from private.attendance_v2_formal_mode_decisions d
  join private.attendance_v2_formal_mode_applications a using(decision_id)
  join private.attendance_v2_office_controls c on (c.organization_id,c.mode,c.state_version)
    =(d.organization_id,a.next_mode,a.next_mode_version)
  where (d.organization_id,a.next_mode_version,a.next_mode)=(p_org,p_mode,'formal')
    and d.action in ('activate','resume')
$$;

-- Scope old delegated/granted access to its original epoch. The responsible
-- designation is checked separately against live identity and office evidence.
create or replace function private.attendance_v2_privilege_current_event(p_version bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql stable security invoker set search_path='' as $$
begin
  return (
    select e from private.attendance_v2_privilege_events e
    where e.version=p_version and e.active and not exists (
      select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version)
    and (p_at at time zone 'Asia/Tokyo')::date >= e.valid_from
    and (p_at at time zone 'Asia/Tokyo')::date < e.valid_until
    and (e.kind='responsible' or not exists (
      select 1 from private.attendance_v2_formal_mode_decisions d
      join private.attendance_v2_formal_mode_applications a using(decision_id)
      where d.organization_id=e.organization_id and d.action='resume' and a.next_mode_version>e.mode_version))
  );
end;
$$;

create function private.attendance_v2_resume_responsible(p_org uuid,p_employer uuid,p_office uuid,p_version bigint)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  r private.attendance_v2_privilege_events%rowtype; t timestamptz;
begin
  select * into r from private.attendance_v2_privilege_events e
    where (e.organization_id,e.employer_id,e.version,e.kind)=(p_org,p_employer,p_version,'responsible');
  if not found then return false; end if;
  perform 1 from auth.users u where u.id=r.holder_actor_id for share;
  if not found then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=r.holder_actor_id for share;
  if not found then return false; end if;
  t:=clock_timestamp();
  return private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,r.holder_staff_id,r.holder_actor_id,t,true) is not null
    and (private.attendance_v2_office_grant_issuer(p_org,p_office,r.holder_actor_id,clock_timestamp())).version
      is not distinct from p_version;
end $$;

-- No original records are copied or recomputed. Under #455's lock bind
-- dependency receipts, authority, mutable heads and last job revisions.
-- The pin never crosses the private custody boundary.
create function private.attendance_v2_resume_basis(p_org uuid)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare
  payroll jsonb;
begin
  perform private.attendance_v2_dependency_lock(p_org);
  -- Bind the #301/#292/#455 ledger where installed. Old mandates, pending
  -- scans and issued versions are never rewritten by the mode decision.
  if to_regclass('private.attendance_v2_period_scans') is not null then
    select jsonb_build_object(
      'terms',(select jsonb_agg(jsonb_build_array(t.mandate_id,t.valid_until>clock_timestamp(),s.next_period,s.outcome)
        order by t.mandate_id) from private.attendance_v2_statement_terms t
        left join private.attendance_v2_period_scans s using(mandate_id) where t.organization_id=p_org),
      'periods',(select jsonb_agg(jsonb_build_array(p.period_id,o.revision) order by p.period_id)
        from private.attendance_v2_contract_periods p left join lateral (
          select revision from private.attendance_v2_period_observations o where o.period_id=p.period_id
          order by revision desc limit 1) o on true where p.organization_id=p_org),
      'statements',(select jsonb_agg(e.event_id order by e.event_id)
        from private.attendance_v2_statements s join private.attendance_v2_statement_events e using(statement_id)
        where s.organization_id=p_org)
    ) into payroll;
  end if;
  return private.attendance_v2_month_close_hash(jsonb_build_object(
    'payroll',payroll,
    'date',(clock_timestamp() at time zone 'Asia/Tokyo')::date,
    'sources',(select jsonb_agg(jsonb_build_array(source_kind,source_key) order by source_kind,source_key)
      from private.attendance_v2_dependency_receipts where organization_id=p_org),
    'privileges',(select jsonb_agg(version order by version) from private.attendance_v2_privilege_events where organization_id=p_org),
    'bindings',(select jsonb_agg(version order by version) from private.attendance_v2_privilege_bindings where organization_id=p_org),
    'heads',(select jsonb_agg(h.head_version order by h.head_version)
      from private.attendance_v2_close_heads h where h.organization_id=p_org),
    'tasks',(select jsonb_agg(jsonb_build_array(t.target_id,e.revision) order by t.target_id)
      from private.attendance_v2_recalc_targets t left join lateral (
        select revision from private.attendance_v2_recalc_events e where e.target_id=t.target_id
        order by revision desc limit 1) e on true where t.organization_id=p_org)
  ));
end $$;

create function private.attendance_v2_formal_target(p_action text)
returns text language sql immutable security invoker set search_path='' as $$
  select case when p_action in ('activate','resume') then 'formal'
    when p_action='stop' then 'normal-stop' when p_action='emergency' then 'emergency-stop' end
$$;

-- Protected custody records a verified exact case, not an authenticated
-- signature. F2 must later confirm in their own real browser via the public RPC.
create function private.record_attendance_v2_formal_mode_decision(
  p_org uuid,p_employer uuid,p_office uuid,p_action text,p_expected_version bigint,p_setup_finish uuid,p_responsible_version bigint,
  p_activation uuid,p_operator uuid,p_reviewer uuid,p_evidence uuid,p_fingerprint text,p_expires_at timestamptz,p_start date
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare current_mode text; current_epoch bigint; operator jsonb; reviewer jsonb; key uuid; prior_date date; pin text; now_at timestamptz;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org is null or p_employer is null or p_office is null
    or p_operator is null or p_reviewer is null or p_operator=p_reviewer or p_evidence is null
    or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_action is null or p_action not in ('activate','stop','emergency','resume')
    then return null; end if;
  if p_action in ('activate','resume') then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
    if not found then return null; end if;
  end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select mode,state_version into current_mode,current_epoch from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  if current_epoch is null or current_epoch is distinct from p_expected_version
    or (p_action='activate' and current_mode<>'off')
    or (p_action='stop' and current_mode<>'formal')
    or (p_action='emergency' and current_mode not in ('formal','normal-stop'))
    or (p_action='resume' and current_mode not in ('normal-stop','emergency-stop')) then return null; end if;
  if p_action='activate' then
    if p_activation is not null or p_start is null or p_start not between date '1000-01-01' and (clock_timestamp() at time zone 'Asia/Tokyo')::date
      or not private.attendance_v2_initial_formal_ready(
        p_org,p_employer,p_office,p_expected_version,p_setup_finish,p_responsible_version) then return null; end if;
  else
    select d.effective_from into prior_date
      from private.attendance_v2_formal_mode_decisions d
      join private.attendance_v2_formal_mode_applications a using(decision_id)
      where (d.organization_id,d.employer_id,d.office_id,d.decision_id,a.next_mode,a.next_mode_version)
        =(p_org,p_employer,p_office,p_activation,current_mode,p_expected_version);
    if not found or p_setup_finish is not null
      or (p_start is not null and p_start is distinct from prior_date) then return null; end if;
    p_start:=prior_date;
    if p_action='resume' then
      if p_start is null or not private.attendance_v2_resume_responsible(
        p_org,p_employer,p_office,p_responsible_version) then return null; end if;
      pin:=private.attendance_v2_resume_basis(p_org);
    elsif p_responsible_version is not null then return null;
    end if;
  end if;
  perform 1 from auth.users u where u.id in (p_operator,p_reviewer) order by u.id for share;
  now_at:=pg_catalog.clock_timestamp();
  if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=now_at or p_expires_at>now_at+interval '15 minutes'
    or exists(select 1 from private.attendance_v2_setup_mode_decisions z where z.independent_basis_id=p_evidence)
    or exists(select 1 from private.attendance_v2_setup_off_initializations z where z.independent_basis_id=p_evidence)
    then return null; end if;
  operator:=private.read_attendance_v2_onboarding_operator_at(p_org,p_operator,'formal-operation','register',now_at);
  reviewer:=private.read_attendance_v2_onboarding_operator_at(p_org,p_reviewer,'formal-operation','review',now_at);
  if operator is null or reviewer is null or operator->>'operatorIdentityId'=reviewer->>'operatorIdentityId' then return null; end if;
  insert into private.attendance_v2_formal_mode_decisions(organization_id,employer_id,office_id,action,expected_mode_version,
    setup_finish_id,responsible_version,prior_activation_id,operator_actor_id,reviewer_actor_id,operator_proof,reviewer_proof,evidence_id,
    document_fingerprint,recorded_at,expires_at,effective_from,previous_mode,resume_basis)
  values(p_org,p_employer,p_office,p_action,p_expected_version,p_setup_finish,p_responsible_version,p_activation,p_operator,
    p_reviewer,operator,reviewer,p_evidence,p_fingerprint,now_at,p_expires_at,p_start,current_mode,pin)
  returning decision_id into key;
  return key;
exception when integrity_constraint_violation or deadlock_detected or serialization_failure then return null;
end $$;

create or replace function private.record_attendance_v2_formal_mode_decision(
  p_org uuid,p_employer uuid,p_office uuid,p_action text,p_expected_version bigint,p_setup_finish uuid,p_responsible_version bigint,
  p_activation uuid,p_operator uuid,p_reviewer uuid,p_evidence uuid,p_fingerprint text,p_expires_at timestamptz
) returns uuid language sql volatile security invoker set search_path='' as $$
  -- The old stop request still works. An undated activation cannot be admitted.
  select private.record_attendance_v2_formal_mode_decision(p_org,p_employer,p_office,p_action,p_expected_version,
    p_setup_finish,p_responsible_version,p_activation,p_operator,p_reviewer,p_evidence,p_fingerprint,p_expires_at,null)
$$;

create or replace function private.attendance_v2_formal_mode_state(p_org uuid,p_decision uuid,p_stage text,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_formal_mode_decisions%rowtype; f private.attendance_v2_formal_mode_confirmations%rowtype;
  applied private.attendance_v2_formal_mode_applications%rowtype; mode_name text; version bigint; label text;
  now_at timestamptz; review_id uuid; confirmed boolean; is_receipt boolean;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
    or p_stage is null or p_stage not in ('review','apply') then return denied; end if;
  select * into d from private.attendance_v2_formal_mode_decisions x where (x.organization_id,x.decision_id)=(p_org,p_decision)
    and auth.uid()=(case when p_stage='review' then x.reviewer_actor_id else x.operator_actor_id end);
  if not found then return denied; end if;
  if d.action in ('activate','resume') then
    -- Serialize operational eligibility with identity/designation writers.
    if p_write then
      perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
    else
      perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;
    end if;
    if not found then return denied; end if;
  end if;
  select o.name into label from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return denied; end if;
  if p_write then
    select c.mode,c.state_version into mode_name,version from private.attendance_v2_office_controls c where c.organization_id=p_org for no key update;
  else
    select c.mode,c.state_version into mode_name,version from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  end if;
  if not private.attendance_v2_privilege_lock_session() then return denied; end if;
  -- The browser already selects this workspace; pin only the caller's
  -- actual row before disclosure, receipt readback or dispatch. This
  -- grants no platform membership or ordinary business authority.
  perform 1 from public.profiles p where p.id=auth.uid() and p.deleted_at is null
    and p.last_organization_id=p_org for share;
  if not found then return denied; end if;
  select x.* into f from private.attendance_v2_formal_mode_confirmations x where
    (x.decision_id,x.reviewer_actor_id,x.confirmation_review_id)=(p_decision,d.reviewer_actor_id,d.confirmation_review_id)
    and x.confirmed_at>=d.recorded_at and x.confirmed_at<d.expires_at;
  confirmed:=found;
  if p_stage='apply' and confirmed then
    select x.* into applied from private.attendance_v2_formal_mode_applications x where
      (x.decision_id,x.changed_by,x.next_mode)=(p_decision,d.operator_actor_id,private.attendance_v2_formal_target(d.action))
      and x.applied_at>=f.confirmed_at and x.applied_at<d.expires_at
      and x.next_mode_version>d.expected_mode_version;
  end if;
  is_receipt:=(p_stage='review' and confirmed) or applied.decision_id is not null;
  if not is_receipt and d.action='activate' and not private.attendance_v2_initial_formal_ready(
    p_org,d.employer_id,d.office_id,d.expected_mode_version,d.setup_finish_id,d.responsible_version) then return denied; end if;
  perform 1 from auth.users u where u.id in (d.operator_actor_id,d.reviewer_actor_id) order by u.id for share;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at)
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.operator_actor_id,'formal-operation','register',now_at) is distinct from d.operator_proof
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.reviewer_actor_id,'formal-operation','review',now_at) is distinct from d.reviewer_proof
    then return denied; end if;
  if is_receipt then
    -- Outcome of this exact already recorded operation, not present mode or
    -- permission to act again. Keep case TTL for mutations; readback is
    -- allowed only while the same operational role generations remain live.
    if p_write then return held; end if;
    if p_stage='review' then
      return pg_catalog.jsonb_build_object('status','confirmed','reviewId',f.confirmation_review_id);
    end if;
    return pg_catalog.jsonb_build_object('status','applied','reviewId',d.review_id,
      'modeVersion',applied.next_mode_version,'mode',applied.next_mode);
  end if;
  if label is null or char_length(label) not between 1 and 120 or label<>btrim(label) or label ~ '[[:cntrl:]]'
    or now_at>=d.expires_at or version is distinct from d.expected_mode_version
    or mode_name is distinct from (d.previous_mode)
    or (d.action<>'activate' and not exists(
      select 1 from private.attendance_v2_formal_mode_decisions prior
      join private.attendance_v2_formal_mode_applications a using(decision_id)
      where (prior.organization_id,prior.employer_id,prior.office_id,prior.decision_id,a.next_mode,a.next_mode_version)
        =(p_org,d.employer_id,d.office_id,d.prior_activation_id,mode_name,version)
        and prior.effective_from is not distinct from d.effective_from))
    or exists(select 1 from private.attendance_v2_formal_mode_applications x where x.decision_id=p_decision) then return held; end if;
  if confirmed is distinct from (p_stage='apply') then return held; end if;
  if d.action='resume' then
    if p_write and p_stage='apply' then
      -- Serialize with queued workers before comparing lease revisions.
      perform 1 from private.attendance_v2_recalc_targets t where t.organization_id=p_org
        order by t.target_id for update nowait;
    end if;
    if not private.attendance_v2_resume_responsible(p_org,d.employer_id,d.office_id,d.responsible_version)
      or d.resume_basis is distinct from private.attendance_v2_resume_basis(p_org) then return held; end if;
  end if;
  review_id:=case when p_stage='review' then d.confirmation_review_id else d.review_id end;
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',p_decision,'reviewId',review_id,'organizationLabel',label,'action',d.action,
    'previousMode',d.previous_mode,'effectiveFrom',d.effective_from,
    'expectedModeVersion',version,'expiresAt',d.expires_at,'canReauthenticateWithPassword',public.current_user_has_password()));
end $$;

create or replace function private.attendance_v2_formal_mode_step(p_org uuid,p_decision uuid,p_review uuid,p_token text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_formal_mode_decisions%rowtype; state jsonb; next_version bigint; next_mode text; finish timestamptz;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  state:=private.attendance_v2_formal_mode_state(p_org,p_decision,p_stage,true);
  if state->>'status' is distinct from 'ready' then return state; end if;
  if state->'review'->>'reviewId' is distinct from p_review::text
    or (state->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return held; end if;
  select * into strict d from private.attendance_v2_formal_mode_decisions c where c.decision_id=p_decision;
  if not private.consume_attendance_v2_formal_mode_reauth(p_org,p_decision,d.expected_mode_version,p_review,p_token) then return held; end if;
  if private.attendance_v2_formal_mode_state(p_org,p_decision,p_stage,true) is distinct from state then raise check_violation; end if;
  finish:=pg_catalog.clock_timestamp();
  if p_stage='review' then
    insert into private.attendance_v2_formal_mode_confirmations(decision_id,reviewer_actor_id,confirmation_review_id,confirmed_at)
    values(p_decision,auth.uid(),p_review,finish);
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org,auth.uid(),'attendance_v2.formal-mode.confirm','attendance_v2_formal_mode',p_org::text,auth.jwt()->>'session_id',
      p_decision::text,'success',pg_catalog.jsonb_build_object('action',d.action,'expectedModeVersion',d.expected_mode_version));
  else
    next_mode:=private.attendance_v2_formal_target(d.action);
    update private.attendance_v2_office_controls c set mode=next_mode
      where (c.organization_id,c.state_version,c.mode)=(p_org,d.expected_mode_version,d.previous_mode)
      returning c.state_version into next_version;
    if next_version is null or next_version=d.expected_mode_version then raise check_violation; end if;
    if d.action='resume' then
      -- A prior worker can no longer commit. Do not roll its attempt, digest,
      -- lease or retry schedule into a newly authorized calculation.
      insert into private.attendance_v2_recalc_events
        (target_id,revision,basis,status,attempt,recorded_at,pending_since)
      select t.target_id,e.revision+1,e.basis,'held',e.attempt,finish,e.pending_since
      from private.attendance_v2_recalc_targets t cross join lateral (
        select * from private.attendance_v2_recalc_events e where e.target_id=t.target_id
        order by e.revision desc limit 1) e
      where t.organization_id=p_org and e.status in ('queued','running','failed','candidate');
    end if;
    insert into private.attendance_v2_formal_mode_applications(decision_id,next_mode_version,changed_by,next_mode,applied_at)
    values(p_decision,next_version,auth.uid(),next_mode,finish);
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org,auth.uid(),'attendance_v2.formal-mode.'||d.action,'attendance_v2_formal_mode',p_org::text,auth.jwt()->>'session_id',
      p_decision::text,'success',pg_catalog.jsonb_build_object('previousModeVersion',d.expected_mode_version,'modeVersion',next_version,
        'effectiveFrom',d.effective_from,'previousMode',d.previous_mode));
  end if;
  if (d.action='activate' and not private.attendance_v2_initial_formal_ready(
    p_org,d.employer_id,d.office_id,d.expected_mode_version,d.setup_finish_id,d.responsible_version))
    then raise check_violation; end if;
  finish:=pg_catalog.clock_timestamp();
  if d.action='resume' and not private.attendance_v2_resume_responsible(
    p_org,d.employer_id,d.office_id,d.responsible_version) then raise check_violation; end if;
  if finish>=d.expires_at or not private.attendance_v2_manual_initial_session_at(finish)
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.operator_actor_id,'formal-operation','register',finish) is distinct from d.operator_proof
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.reviewer_actor_id,'formal-operation','review',finish) is distinct from d.reviewer_proof
    then raise check_violation; end if;
  if p_stage='review' then return pg_catalog.jsonb_build_object('status','confirmed','reviewId',p_review); end if;
  return pg_catalog.jsonb_build_object('status','applied','reviewId',p_review,'modeVersion',next_version,'mode',next_mode);
exception when lock_not_available or integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

-- Discover only the caller's assigned next steps. A formal-operation
-- attestation does not authorize any payroll, time, staff or case data.
create function public.read_attendance_v2_formal_mode_inbox(p_org_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); t timestamptz; current_mode text; epoch bigint; first_day date;
  candidate record; items jsonb:='[]'::jsonb; state jsonb;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
    or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles p join public.organizations o on p.last_organization_id=o.id
    where p.id=actor and p.deleted_at is null and o.id=p_org_id and o.deleted_at is null for share of p,o;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id=actor for share;
  if not found then return null; end if;
  t:=clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(t)
    or (private.read_attendance_v2_onboarding_operator_at(p_org_id,actor,'formal-operation','register',t) is null
      and private.read_attendance_v2_onboarding_operator_at(p_org_id,actor,'formal-operation','review',t) is null) then return null; end if;
  select c.mode,c.state_version into current_mode,epoch from private.attendance_v2_office_controls c
    where c.organization_id=p_org_id and c.mode in ('off','formal','normal-stop','emergency-stop') for share;
  if not found then return null; end if;
  select d.effective_from into first_day from private.attendance_v2_formal_mode_applications a
    join private.attendance_v2_formal_mode_decisions d using(decision_id)
    where (d.organization_id,a.next_mode,a.next_mode_version)=(p_org_id,current_mode,epoch);
  for candidate in
    select d.decision_id,d.action,case when d.reviewer_actor_id=actor then 'review' else 'apply' end lane
    from private.attendance_v2_formal_mode_decisions d
    left join private.attendance_v2_formal_mode_confirmations f using(decision_id)
    where d.organization_id=p_org_id and d.expected_mode_version=epoch and d.expires_at>t
      and ((d.reviewer_actor_id=actor and f.decision_id is null) or (d.operator_actor_id=actor and f.decision_id is not null))
    order by d.expires_at,d.decision_id
  loop
    state:=private.attendance_v2_formal_mode_state(p_org_id,candidate.decision_id,candidate.lane,false);
    if state->>'status'='ready' then
      items:=items||jsonb_build_array(jsonb_build_object('decisionId',candidate.decision_id,'action',candidate.action,
        'lane',candidate.lane,'expiresAt',state->'review'->>'expiresAt'));
    end if;
  end loop;
  t:=clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(t)
    or (private.read_attendance_v2_onboarding_operator_at(p_org_id,actor,'formal-operation','register',t) is null
      and private.read_attendance_v2_onboarding_operator_at(p_org_id,actor,'formal-operation','review',t) is null) then return null; end if;
  return jsonb_build_object('mode',current_mode,'modeVersion',epoch,'effectiveFrom',first_day,'items',items);
exception when lock_not_available or serialization_failure or deadlock_detected then return null;
end $$;

-- Normal stop retains only an own history projection of previously closed
-- months. Bind the immediately preceding formal generation, original #215
-- full-month grant and current identity, issuer and assignment. Never project
-- the old amount, inputs, workflow, active result or internal identifiers.
create function private.attendance_v2_stopped_months(p_org uuid,p_actor uuid,p_at timestamptz)
returns jsonb language sql volatile security invoker set search_path='' as $$
  with eligible as (
    select a.period_start,h.state,count(*) over (partition by a.period_start) n
    from private.attendance_v2_office_controls m
    join private.attendance_v2_formal_mode_applications stop
      on (stop.next_mode_version,stop.next_mode)=(m.state_version,m.mode)
    join private.attendance_v2_formal_mode_decisions d on (d.decision_id,d.organization_id,d.action)
      =(stop.decision_id,m.organization_id,'stop')
    join private.attendance_v2_privilege_events g on (g.organization_id,g.employer_id,g.mode_version,g.holder_actor_id)
      =(p_org,d.employer_id,d.expected_mode_version,p_actor)
    join private.attendance_v2_privilege_bindings b on (b.version,b.organization_id,b.employer_id,b.office_id,b.staff_id)
      =(g.binding_version,p_org,d.employer_id,d.office_id,g.holder_staff_id) and b.binding_kind='worker'
    join private.attendance_v2_identity_revisions r on r.version=b.assignment_version
    join private.attendance_v2_month_close_artifacts a on (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)
      =(p_org,d.employer_id,d.office_id,g.holder_staff_id,g.mode_version)
    join private.attendance_v2_month_close_cases z on (z.case_id,z.binding_version)=(a.case_id,b.version)
    join private.attendance_v2_close_heads h on (h.organization_id,h.staff_id,h.close_kind,h.period_start,
      h.period_end_exclusive,h.last_sealed_result_version)=(p_org,g.holder_staff_id,'attendance',a.period_start,
        a.period_end_exclusive,a.result_version)
    where m.organization_id=p_org and m.mode='normal-stop' and h.state in ('finalized','reopened')
      and g.kind='grant' and g.operation='attendance-view-own' and g.relation='own' and g.subject_person_id=g.holder_person_id
      and a.period_start>=greatest(g.scope_from,b.valid_from) and a.period_end_exclusive<=least(g.scope_until,b.valid_until)
      and a.period_end_exclusive>d.effective_from and a.period_end_exclusive<=(p_at at time zone 'Asia/Tokyo')::date
      and private.attendance_v2_ordinary_grant_provenance(g.version,p_at)
      and exists (select 1 from private.attendance_v2_actual_source_person_day(
        p_org,r.legacy_staff_id,p_actor,a.period_start,p_at) person
        where (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint,
          (person.version_pins->>'employment')::bigint)=(g.employer_id,g.holder_staff_id,b.assignment_version,b.employment_version))
      and private.attendance_v2_privilege_bootstrap_assignment(p_org,d.employer_id,g.holder_staff_id,p_actor,p_at,true)=b.assignment_version
      and not exists (select from private.attendance_v2_identity_incident_state(
        g.employer_id,g.holder_staff_id,a.period_start,a.period_end_exclusive,p_at) i where i.blocked)
  )
  select jsonb_agg(jsonb_build_object('month',period_start,'reopened',state='reopened') order by period_start desc)
    from eligible where n=1
$$;

create function public.read_attendance_v2_stopped_history(p_org_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
  if actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
    or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles p join public.organizations o on p.last_organization_id=o.id
    join public.organization_members u on (u.organization_id,u.user_id)=(o.id,p.id)
    join private.attendance_v2_office_controls m on m.organization_id=o.id
    where p.id=actor and p.deleted_at is null and o.id=p_org_id and o.deleted_at is null
      and m.mode='normal-stop' for share of p,o,u,m;
  if not found or not private.attendance_v2_manual_initial_session_at(clock_timestamp()) then return null; end if;
  result:=private.attendance_v2_stopped_months(p_org_id,actor,clock_timestamp());
  if result is null or private.attendance_v2_stopped_months(p_org_id,actor,clock_timestamp()) is distinct from result
    or not private.attendance_v2_manual_initial_session_at(clock_timestamp()) then return null; end if;
  return result;
exception when lock_not_available or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_formal_start(uuid,bigint),
  private.attendance_v2_formal_target(text),private.attendance_v2_resume_basis(uuid),
  private.attendance_v2_resume_responsible(uuid,uuid,uuid,bigint),
  private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamptz,date),
  private.attendance_v2_stopped_months(uuid,uuid,timestamptz),
  public.read_attendance_v2_formal_mode_inbox(uuid),public.read_attendance_v2_stopped_history(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_formal_mode_inbox(uuid),public.read_attendance_v2_stopped_history(uuid) to authenticated;

-- Keep #306 history available during normal stop, with submission disabled.
create or replace function public.attendance_v2_former_desk(p_desk uuid default null,p_action text default null,p_day date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 g private.attendance_v2_identity_former_grants%rowtype;
 t timestamptz; today date; output jsonb; receipt uuid; correction bigint; active boolean; stopped boolean;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_action is null
  or p_action not in ('list','view','disclosure','inquiry','correction')
  or (p_desk is null)<>(p_action='list') or (p_day is not null)<>(p_action='correction')
  or not private.attendance_v2_privilege_lock_session() then return null;end if;
 if p_action='list' then
  t:=clock_timestamp();
  return (select coalesce(jsonb_agg(d.desk_id order by d.authorized_from,d.desk_id),'[]'::jsonb)
   from private.attendance_v2_former_desks d
   join private.attendance_v2_identity_former_grants h on h.version=d.grant_version
   where h.actor_id=auth.uid() and (private.attendance_v2_former_route(d.desk_id,t)).version=h.version);
 end if;
 g:=private.attendance_v2_former_route(p_desk,clock_timestamp());
 if g.version is null then return null;end if;
 select m.mode='normal-stop' into stopped from private.attendance_v2_office_controls m join public.organizations o on o.id=m.organization_id
  join auth.users u on u.id=auth.uid()
  where m.organization_id=g.organization_id for share of m,o,u;
 if not found or (stopped and p_action<>'view') then return null; end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=g.employer_id for no key update;
 perform 1 from private.attendance_v2_identity_staff where employer_id=g.employer_id and staff_id=g.staff_id for no key update;
 t:=clock_timestamp();
 today:=(t at time zone 'Asia/Tokyo')::date;
 if (private.attendance_v2_former_route(p_desk,t)).version is distinct from g.version
  or today<>(statement_timestamp() at time zone 'Asia/Tokyo')::date then return null;end if;
 active:=coalesce(today>=g.correction_from and today<g.correction_until,false);
 if p_action='view' then
  output:=jsonb_build_object('statements',private.attendance_v2_former_statement(g,p_desk,today),
   'correctionOpen',active and not stopped);
  if stopped then output:=output||jsonb_build_object('readOnly',true); end if;
 else
  if p_action='correction' then
   if not active or p_day>=g.first_former_date or not isfinite(p_day) then return null;end if;
   select version into correction from private.attendance_v2_identity_correction_requests r
    where r.grant_version=g.version and r.actor_id=auth.uid() and r.target_from=p_day and r.target_until=p_day+1
     and (r.submitted_at at time zone 'Asia/Tokyo')::date=today order by r.version desc limit 1;
   if correction is null then
    insert into private.attendance_v2_identity_correction_requests(
     request_id,organization_id,employer_id,staff_id,actor_id,grant_version,target_from,target_until,request_basis_id)
    values(gen_random_uuid(),g.organization_id,g.employer_id,g.staff_id,auth.uid(),g.version,p_day,p_day+1,g.correction_basis_id)
    returning version into correction;
   end if;
  end if;
  select receipt_id into receipt from private.attendance_v2_former_contacts f
   where f.desk_id=p_desk and f.filed_on=today and f.purpose=p_action and f.correction_version is not distinct from correction;
  if receipt is null then
   insert into private.attendance_v2_former_contacts(desk_id,purpose,filed_on,correction_version,filed_at)
    values(p_desk,p_action,today,correction,t) returning receipt_id into receipt;
  end if;
  output:=jsonb_build_object('receipt',receipt);
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(g.organization_id,auth.uid(),'attendance_v2.former.'||p_action,'attendance_v2_former_desk',
  p_desk::text,auth.jwt()->>'session_id',gen_random_uuid()::text,'success','{}'::jsonb);
 t:=clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date<>today
  or (private.attendance_v2_former_route(p_desk,t)).version is distinct from g.version
  or (p_action='view' and private.attendance_v2_former_statement(g,p_desk,today) is distinct from output->'statements')
  then raise check_violation;end if;
 return output;
exception when check_violation or unique_violation or data_exception then return null;
end$$;
