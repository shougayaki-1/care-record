-- #285: an explicit original off -> formal decision and normal stop. No seeds.
-- Add one purpose without replacing any previous proof or provider rule.
do $reauth$
declare old_check text; old_scope text;
begin
  select pg_catalog.pg_get_expr(c.conbin,c.conrelid) into strict old_check
    from pg_catalog.pg_constraint c where c.conrelid='public.reauth_grants'::regclass
      and c.conname='reauth_grants_purpose_check';
  select pg_catalog.pg_get_expr(c.conbin,c.conrelid) into strict old_scope
    from pg_catalog.pg_constraint c where c.conrelid='public.reauth_grants'::regclass
      and c.conname='reauth_grants_attendance_v2_scope_check';
  alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
  execute pg_catalog.format('alter table public.reauth_grants add constraint reauth_grants_purpose_check check ((%s) or purpose=%L)',
    old_check,'attendance_v2_formal_mode_decision');
  alter table public.reauth_grants drop constraint reauth_grants_attendance_v2_scope_check;
  execute pg_catalog.format('alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check
    check (case when purpose=%L then attendance_v2_organization_id is not null
      and attendance_v2_decision_id is not null and attendance_v2_review_id is not null
      and attendance_v2_mode_version is not null and attendance_v2_mode_version between 1 and 9007199254740991
      else (%s) end)', 'attendance_v2_formal_mode_decision',old_scope);
end $reauth$;

create function private.consume_attendance_v2_formal_mode_reauth(p_org uuid,p_decision uuid,p_mode bigint,p_review uuid,p_token text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); session_id text:=auth.jwt()->>'session_id'; proof_hash text;
  proof_expiry timestamptz; consume_at timestamptz; used_stamp timestamptz; checked_expiry timestamptz;
begin
  if actor is null or session_id is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or p_org is null or p_decision is null or p_review is null or p_mode is null or p_mode not between 1 and 9007199254740991
    or p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' or not private.attendance_v2_privilege_lock_session()
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return false; end if;
  proof_hash:=pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex');
  select g.expires_at into proof_expiry from public.reauth_grants g
    where g.token_hash=proof_hash and g.used_at is null and
      (g.user_id,g.auth_session_id,g.purpose,g.attendance_v2_organization_id,g.attendance_v2_decision_id,
        g.attendance_v2_mode_version,g.attendance_v2_review_id)=(actor,session_id,'attendance_v2_formal_mode_decision',p_org,p_decision,p_mode,p_review)
    for update;
  if not found then return false; end if;
  -- Exact expiry is evaluated after the row lock, independent of the
  -- business case deadline. Mark the same instant that was authorized.
  consume_at:=pg_catalog.clock_timestamp();
  if proof_expiry is null or consume_at>=proof_expiry
    or not private.attendance_v2_manual_initial_session_at(consume_at) then return false; end if;
  update public.reauth_grants g set used_at=consume_at
    where g.token_hash=proof_hash and g.used_at is null and g.expires_at>consume_at
      returning g.used_at,g.expires_at into used_stamp,checked_expiry;
  if not found or used_stamp is distinct from consume_at or checked_expiry is distinct from proof_expiry
    or used_stamp>=checked_expiry or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then raise check_violation; end if;
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;
revoke all on function private.consume_attendance_v2_formal_mode_reauth(uuid,uuid,bigint,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;

-- Existing maintenance-only attestation gains one separate exact scope.
alter table private.attendance_v2_onboarding_operator_attestations
  drop constraint attendance_v2_onboarding_operator_attestations_scope_check;
alter table private.attendance_v2_onboarding_operator_attestations
  add constraint attendance_v2_onboarding_operator_attestations_scope_check
  check (scope in ('identity-initial','privilege-initial','privilege-recovery','setup-window','formal-operation'));

create or replace function private.provision_attendance_v2_onboarding_operator(
  p_org uuid,p_actor uuid,p_operator_identity uuid,p_scope text,p_purpose text,
  p_authority_basis uuid,p_reviewed_by_identity uuid,p_expires_at timestamptz,p_expected_prior bigint
)
returns bigint language plpgsql security invoker set search_path='' as $$
declare current_marker jsonb; v_now timestamptz; v_version bigint; v_id uuid;
begin
  if p_org is null or p_actor is null or p_operator_identity is null or p_authority_basis is null or
    p_reviewed_by_identity is null or p_reviewed_by_identity=p_operator_identity or p_scope is null or p_purpose is null or
    p_scope not in ('identity-initial','privilege-initial','privilege-recovery','setup-window','formal-operation') or p_purpose not in ('register','review')
  then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_operator_identity::text,20701));
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select u.raw_app_meta_data->'attendance_v2_onboarding' into current_marker
    from auth.users u where u.id=p_actor and u.deleted_at is null for update;
  if not found then return null; end if;
  v_now:=pg_catalog.clock_timestamp();
  if p_expires_at is null or not pg_catalog.isfinite(p_expires_at) or p_expires_at<=v_now
    or p_expires_at>v_now+interval '24 hours'
    or (current_marker is null and p_expected_prior is not null)
    or (current_marker is not null and (p_expected_prior is null or current_marker->>'version' is distinct from p_expected_prior::text))
    or exists(select 1 from auth.users u where u.id=p_actor and u.banned_until>v_now)
    or exists(select 1 from private.attendance_v2_onboarding_operator_attestations t
      where (t.actor_id=p_actor and t.operator_identity_id<>p_operator_identity)
        or (t.operator_identity_id=p_operator_identity and t.actor_id<>p_actor))
  then return null; end if;
  v_version:=pg_catalog.nextval('private.attendance_v2_identity_version'::regclass);
  v_id:=pg_catalog.gen_random_uuid();
  insert into private.attendance_v2_onboarding_operator_attestations(version,attestation_id,organization_id,actor_id,
    operator_identity_id,scope,purpose,authority_basis_id,reviewed_by_identity_id,provisioned_by_role,provisioned_at,expires_at)
    values(v_version,v_id,p_org,p_actor,p_operator_identity,p_scope,p_purpose,p_authority_basis,p_reviewed_by_identity,session_user,v_now,p_expires_at);
  update auth.users set raw_app_meta_data=pg_catalog.jsonb_set(coalesce(raw_app_meta_data,'{}'::jsonb),'{attendance_v2_onboarding}',
    pg_catalog.jsonb_build_object('version',v_version,'attestationId',v_id,'organizationId',p_org,'scope',p_scope,'purpose',p_purpose))
    where id=p_actor;
  return v_version;
end $$;

revoke all on function private.provision_attendance_v2_onboarding_operator(uuid,uuid,uuid,text,text,uuid,uuid,timestamptz,bigint)
  from public,anon,authenticated,service_role,mcp_import;

create table private.attendance_v2_formal_mode_decisions (
  decision_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  confirmation_review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  action text not null check(action in ('activate','stop')), expected_mode_version bigint not null,
  setup_finish_id uuid, responsible_version bigint, prior_activation_id uuid,
  operator_actor_id uuid not null, reviewer_actor_id uuid not null, operator_proof jsonb not null, reviewer_proof jsonb not null,
  evidence_id uuid not null unique, document_fingerprint text not null check(document_fingerprint ~ '^[a-f0-9]{64}$'),
  recorded_at timestamptz not null, expires_at timestamptz not null,
  check(operator_actor_id<>reviewer_actor_id and decision_id<>review_id and review_id<>confirmation_review_id and decision_id<>confirmation_review_id),
  check((action='activate' and setup_finish_id is not null and responsible_version is not null and prior_activation_id is null)
    or (action='stop' and setup_finish_id is null and responsible_version is null and prior_activation_id is not null)),
  check(recorded_at<expires_at and expires_at<=recorded_at+interval '15 minutes')
);
create table private.attendance_v2_formal_mode_confirmations (
  decision_id uuid primary key references private.attendance_v2_formal_mode_decisions,
  reviewer_actor_id uuid not null, confirmation_review_id uuid not null unique, confirmed_at timestamptz not null
);
create table private.attendance_v2_formal_mode_applications (
  decision_id uuid primary key references private.attendance_v2_formal_mode_confirmations(decision_id),
  next_mode_version bigint not null unique, changed_by uuid not null,
  next_mode text not null check(next_mode in ('formal','normal-stop')), applied_at timestamptz not null
);
do $$
declare name text;
begin
  foreach name in array array['attendance_v2_formal_mode_decisions','attendance_v2_formal_mode_confirmations',
    'attendance_v2_formal_mode_applications'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',name);
    execute pg_catalog.format('alter table private.%I force row level security',name);
    execute pg_catalog.format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',name);
    execute pg_catalog.format('create trigger immutable_formal_mode before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',name);
  end loop;
end $$;

-- Existing protected completion evidence only: the 209 successful finish
-- must be for this exact current OFF epoch, and 208 must have actually
-- designated the named live responsible party in the preceding setup epoch.
create function private.attendance_v2_initial_formal_ready(
  p_org uuid,p_employer uuid,p_office uuid,p_off_version bigint,p_finish uuid,p_responsible bigint
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_setup_mode_decisions%rowtype;
  c private.attendance_v2_privilege_bootstrap_cases%rowtype; e private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype; checker uuid; now_at timestamptz;
begin
  select * into s from private.attendance_v2_setup_mode_decisions a where (a.organization_id,a.decision_id,a.action)=(p_org,p_finish,'finish');
  if not found or not exists(select 1 from public.audit_events a where (a.organization_id,a.actor_id,a.action_type,a.resource_type,
    a.resource_id,a.request_id,a.outcome)=(p_org,s.operator_actor_id,'attendance_v2.setup-mode.finish','attendance_v2_setup_mode',
      p_org::text,p_finish::text,'success') and a.details->>'previousModeVersion'=s.expected_mode_version::text
      and a.details->>'modeVersion'=p_off_version::text) then return false; end if;
  select * into e from private.attendance_v2_privilege_events a where (a.organization_id,a.employer_id,a.version,a.kind,a.mode_version)
    =(p_org,p_employer,p_responsible,'responsible',s.expected_mode_version);
  if not found then return false; end if;
  select x.* into c from private.attendance_v2_privilege_bootstrap_cases x
    join private.attendance_v2_privilege_bootstrap_registrations r on r.case_id=x.case_id
    join private.attendance_v2_privilege_bootstrap_confirmations f on f.case_id=x.case_id
    where (r.decision_id,r.binding_version,x.organization_id,x.employer_id,x.office_id,x.mode_version,x.lane,x.action)
    =(e.decision_id,e.binding_version,p_org,p_employer,p_office,s.expected_mode_version,'setup-only','initial');
  if not found or (c.target_staff_id,c.target_actor_id,c.target_person_id,c.target_account_version,c.target_authority_version,c.target_incident_version)
    is distinct from (e.holder_staff_id,e.holder_actor_id,e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version)
    then return false; end if;
  select * into b from private.attendance_v2_privilege_bindings a where (a.version,a.organization_id,a.employer_id,a.office_id,a.binding_kind)
    =(e.binding_version,p_org,p_employer,p_office,'office-settings');
  if not found then return false; end if;
  checker:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org,p_employer);
  if checker is null then return false; end if;
  perform 1 from auth.users u where u.id in(c.legal_actor_id,c.target_actor_id,checker) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in(c.legal_actor_id,c.target_actor_id)
    order by m.user_id for share;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(p_org,p_employer,c.legal_assignment_version,c.target_assignment_version);
  now_at:=pg_catalog.clock_timestamp();
  return (select count(*)=2 from public.organization_members m where m.organization_id=p_org
      and m.user_id in(c.legal_actor_id,c.target_actor_id))
    and (private.attendance_v2_privilege_current_event(e.version,now_at)).version is not distinct from e.version
    and private.attendance_v2_privilege_binding_is_current(b.version,now_at)
    and private.attendance_v2_privilege_bootstrap_issuer_matches(
      private.read_attendance_v2_identity_onboarding_issuer_at(p_org,p_employer,now_at),
      c.legal_actor_id,c.legal_person_id,c.issuer_source_id,c.issuer_source_version)
    and private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,c.legal_staff_id,c.legal_actor_id,now_at,false)
      is not distinct from c.legal_assignment_version
    and private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,c.target_staff_id,c.target_actor_id,now_at,false)
      is not distinct from c.target_assignment_version
    and private.attendance_v2_privilege_actor_is_current(p_employer,c.legal_staff_id,c.legal_actor_id,c.legal_person_id,
      c.legal_account_version,c.legal_authority_version,c.legal_incident_version,now_at)
    and private.attendance_v2_privilege_actor_is_current(p_employer,c.target_staff_id,c.target_actor_id,c.target_person_id,
      c.target_account_version,c.target_authority_version,c.target_incident_version,now_at);
end $$;

create function private.attendance_v2_formal_mode_prior(p_org uuid,p_employer uuid,p_office uuid,p_version bigint,p_activation uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_formal_mode_decisions d
    join private.attendance_v2_formal_mode_applications a on a.decision_id=d.decision_id
    where (d.organization_id,d.employer_id,d.office_id,d.decision_id,d.action,a.next_mode,a.next_mode_version)
      =(p_org,p_employer,p_office,p_activation,'activate','formal',p_version));
$$;

-- Protected custody records a verified exact case, not an authenticated
-- signature. F2 must later confirm in their own real browser via the public RPC.
create function private.record_attendance_v2_formal_mode_decision(
  p_org uuid,p_employer uuid,p_office uuid,p_action text,p_expected_version bigint,p_setup_finish uuid,p_responsible_version bigint,
  p_activation uuid,p_operator uuid,p_reviewer uuid,p_evidence uuid,p_fingerprint text,p_expires_at timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare current_mode text; current_epoch bigint; operator jsonb; reviewer jsonb; key uuid; now_at timestamptz;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org is null or p_employer is null or p_office is null
    or p_operator is null or p_reviewer is null or p_operator=p_reviewer or p_evidence is null
    or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_action is null or p_action not in ('activate','stop')
    then return null; end if;
  if p_action='activate' then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
    if not found then return null; end if;
  end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select mode,state_version into current_mode,current_epoch from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  if current_epoch is null or current_epoch is distinct from p_expected_version
    or current_mode is distinct from (case when p_action='activate' then 'off' else 'formal' end) then return null; end if;
  if p_action='activate' and (p_activation is not null or not private.attendance_v2_initial_formal_ready(
      p_org,p_employer,p_office,p_expected_version,p_setup_finish,p_responsible_version)) then return null; end if;
  if p_action='stop' and (p_setup_finish is not null or p_responsible_version is not null or not private.attendance_v2_formal_mode_prior(
      p_org,p_employer,p_office,p_expected_version,p_activation)) then return null; end if;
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
    document_fingerprint,recorded_at,expires_at)
  values(p_org,p_employer,p_office,p_action,p_expected_version,p_setup_finish,p_responsible_version,p_activation,p_operator,
    p_reviewer,operator,reviewer,p_evidence,p_fingerprint,now_at,p_expires_at)
  returning decision_id into key;
  return key;
exception when integrity_constraint_violation or deadlock_detected or serialization_failure then return null;
end $$;

create function private.attendance_v2_formal_mode_state(p_org uuid,p_decision uuid,p_stage text,p_write boolean)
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
  if d.action='activate' then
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
      (x.decision_id,x.changed_by,x.next_mode)=(p_decision,d.operator_actor_id,case when d.action='activate' then 'formal' else 'normal-stop' end)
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
    or mode_name is distinct from (case when d.action='activate' then 'off' else 'formal' end)
    or (d.action='stop' and not private.attendance_v2_formal_mode_prior(p_org,d.employer_id,d.office_id,version,d.prior_activation_id))
    or exists(select 1 from private.attendance_v2_formal_mode_applications x where x.decision_id=p_decision) then return held; end if;
  if confirmed is distinct from (p_stage='apply') then return held; end if;
  review_id:=case when p_stage='review' then d.confirmation_review_id else d.review_id end;
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',p_decision,'reviewId',review_id,'organizationLabel',label,'action',d.action,
    'expectedModeVersion',version,'expiresAt',d.expires_at,'canReauthenticateWithPassword',public.current_user_has_password()));
end $$;

create function private.attendance_v2_formal_mode_step(p_org uuid,p_decision uuid,p_review uuid,p_token text,p_stage text)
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
    next_mode:=case when d.action='activate' then 'formal' else 'normal-stop' end;
    update private.attendance_v2_office_controls c set mode=next_mode
      where (c.organization_id,c.state_version,c.mode)=(p_org,d.expected_mode_version,case when d.action='activate' then 'off' else 'formal' end)
      returning c.state_version into next_version;
    if next_version is null or next_version=d.expected_mode_version then raise check_violation; end if;
    insert into private.attendance_v2_formal_mode_applications(decision_id,next_mode_version,changed_by,next_mode,applied_at)
    values(p_decision,next_version,auth.uid(),next_mode,finish);
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org,auth.uid(),'attendance_v2.formal-mode.'||d.action,'attendance_v2_formal_mode',p_org::text,auth.jwt()->>'session_id',
      p_decision::text,'success',pg_catalog.jsonb_build_object('previousModeVersion',d.expected_mode_version,'modeVersion',next_version));
  end if;
  if (d.action='activate' and not private.attendance_v2_initial_formal_ready(
    p_org,d.employer_id,d.office_id,d.expected_mode_version,d.setup_finish_id,d.responsible_version))
    then raise check_violation; end if;
  finish:=pg_catalog.clock_timestamp();
  if finish>=d.expires_at or not private.attendance_v2_manual_initial_session_at(finish)
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.operator_actor_id,'formal-operation','register',finish) is distinct from d.operator_proof
    or private.read_attendance_v2_onboarding_operator_at(p_org,d.reviewer_actor_id,'formal-operation','review',finish) is distinct from d.reviewer_proof
    then raise check_violation; end if;
  if p_stage='review' then return pg_catalog.jsonb_build_object('status','confirmed','reviewId',p_review); end if;
  return pg_catalog.jsonb_build_object('status','applied','reviewId',p_review,'modeVersion',next_version,'mode',next_mode);
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

create function public.review_attendance_v2_formal_mode_confirmation(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_formal_mode_state(p_org_id,p_decision_id,'review',false);
$$;
create function public.confirm_attendance_v2_formal_mode_decision(p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_formal_mode_step(p_org_id,p_decision_id,p_review_id,p_reauth_token,'review');
$$;
create function public.review_attendance_v2_formal_mode_decision(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_formal_mode_state(p_org_id,p_decision_id,'apply',false);
$$;
create function public.apply_attendance_v2_formal_mode_decision(p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_formal_mode_step(p_org_id,p_decision_id,p_review_id,p_reauth_token,'apply');
$$;

revoke all on function private.attendance_v2_initial_formal_ready(uuid,uuid,uuid,bigint,uuid,bigint),
  private.attendance_v2_formal_mode_prior(uuid,uuid,uuid,bigint,uuid),
  private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamptz),
  private.attendance_v2_formal_mode_state(uuid,uuid,text,boolean),
  private.attendance_v2_formal_mode_step(uuid,uuid,uuid,text,text),
  public.review_attendance_v2_formal_mode_confirmation(uuid,uuid),public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text),
  public.review_attendance_v2_formal_mode_decision(uuid,uuid),public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_formal_mode_confirmation(uuid,uuid),public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text),
  public.review_attendance_v2_formal_mode_decision(uuid,uuid),public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text) to authenticated;
