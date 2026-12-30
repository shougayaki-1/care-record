-- #510 / A23. A later loss of the last designated person needs a fresh
-- handoff, not a longer validity period on the initial registration source.
-- Reuse #267's current employer proof but give this use a separate purpose.
create function private.attendance_v2_later_recovery_signer(
 p_org uuid,p_employer uuid,p_at timestamptz,p_lock boolean
) returns jsonb language sql volatile security invoker set search_path='' as $$
 select case when proof->>'proofKind'='manual-initial-revoke-current-employer-signer-v1'
    then pg_catalog.jsonb_set(proof,'{proofKind}','"responsible-recovery-current-employer-signer-v1"'::jsonb,false) end
 from (select private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,p_at,p_lock) proof) q
$$;
revoke all on function private.attendance_v2_later_recovery_signer(uuid,uuid,timestamptz,boolean)
 from public,anon,authenticated,service_role,mcp_import;

-- Bind the current signer to this recovery only. Legacy evidence always
-- uses its original clock and issuer. Never fall back on a changed pin.
create function private.attendance_v2_bootstrap_case_issuer(
 p private.attendance_v2_privilege_bootstrap_intakes,p_employer uuid,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb;
begin
 if not (p.legal_identity_pin ? 'recoverySigner') then
   return private.read_attendance_v2_identity_onboarding_issuer_at(p.organization_id,p_employer,p_at);
 end if;
 if p.lane is distinct from 'formal' or p.action is distinct from 'recover' or p.binding_version is null
   or p.inventory_version is null or p.recorded_at>p_at or p_at>=p.expires_at then return null;end if;
 proof:=private.attendance_v2_later_recovery_signer(p.organization_id,p_employer,p_at,false);
 if proof is null or proof is distinct from p.legal_identity_pin->'recoverySigner' then return null;end if;
 return proof;
end $$;
revoke all on function private.attendance_v2_bootstrap_case_issuer(private.attendance_v2_privilege_bootstrap_intakes,uuid,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- Reuse the four existing #208 checks at intake, preparation, status and activation.
-- CREATE OR REPLACE retains the private functions’ existing revocations.
create or replace function private.attendance_v2_privilege_bootstrap_intake_current(
  p private.attendance_v2_privilege_bootstrap_intakes,
  p_at timestamptz,
  p_lock_legacy boolean default true
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  v_employer uuid;
  v_source jsonb;
  v_legal jsonb;
  v_target jsonb;
  v_legal_assignment bigint;
  v_target_assignment bigint;
  v_day date:=(p_at at time zone 'Asia/Tokyo')::date;
begin
  if p.intake_id is null or p_at is null or p_at<p.recorded_at or p_at>=p.expires_at
    or p.valid_until<=v_day or (p.lane='setup-only' and p.action is distinct from 'initial')
    or not exists(select 1 from private.attendance_v2_office_controls o
      where (o.organization_id,o.mode,o.state_version)=(p.organization_id,p.lane,p.mode_version))
    or (p.lane='setup-only' and p.mode_version is distinct from private.attendance_v2_privilege_initial_setup_window_version(p.organization_id))
    or private.attendance_v2_privilege_bootstrap_operator(p.organization_id,p.registrar_actor_id,p.action,'register',p_at)
      is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',p.registrar_person_id,
        'attestationId',p.registrar_attestation_id,'version',p.registrar_authority_version)
    or private.attendance_v2_privilege_bootstrap_operator(p.organization_id,p.reviewer_actor_id,p.action,'review',p_at)
      is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',p.reviewer_person_id,
        'attestationId',p.reviewer_attestation_id,'version',p.reviewer_authority_version)
    then return false; end if;
  select g.employer_id into v_employer from private.attendance_v2_identity_onboarding_issues g
    join public.organizations org on org.id=g.organization_id and org.deleted_at is null where g.organization_id=p.organization_id;
  if not found then return false; end if;
  v_source:=private.attendance_v2_bootstrap_case_issuer(p,v_employer,p_at);
  v_legal:=private.resolve_attendance_v2_identity_person_at(v_employer,p.legal_staff_id,p.legal_actor_id,p_at);
  v_target:=private.resolve_attendance_v2_identity_person_at(v_employer,p.target_staff_id,p.target_actor_id,p_at);
  v_legal_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,v_employer,p.legal_staff_id,p.legal_actor_id,p_at,p_lock_legacy);
  v_target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,v_employer,p.target_staff_id,p.target_actor_id,p_at,p_lock_legacy);
  if not private.attendance_v2_privilege_bootstrap_issuer_matches(v_source,p.legal_actor_id,(v_legal->>'personId')::uuid,
    p.issuer_source_id,p.issuer_source_version)
    or (v_target->>'personId') is null or v_legal->>'personId'=v_target->>'personId'
    or p.registrar_person_id::text in (v_legal->>'personId',v_target->>'personId')
    or p.reviewer_person_id::text in (v_legal->>'personId',v_target->>'personId')
    or (select count(*) from public.organization_members m
      where m.organization_id=p.organization_id and m.user_id in (p.legal_actor_id,p.target_actor_id))<>2
    or v_legal_assignment is null or v_target_assignment is null
    or (p.legal_identity_pin-'recoverySigner'::text) is distinct from pg_catalog.jsonb_build_object('identity',v_legal,'assignmentVersion',v_legal_assignment)
    or p.target_identity_pin is distinct from pg_catalog.jsonb_build_object('identity',v_target,'assignmentVersion',v_target_assignment)
    or not private.attendance_v2_privilege_bootstrap_available(p.organization_id,v_employer,p.action,p.inventory_version,p_at)
    or (p.binding_version is null and (p.action is distinct from 'initial'
      or exists(select 1 from private.attendance_v2_privilege_bindings b
        where (b.organization_id,b.office_id,b.binding_kind)=(p.organization_id,p.office_id,'office-settings'))))
    or (p.binding_version is not null and not exists (select 1 from private.attendance_v2_privilege_bindings b
      where (b.version,b.organization_id,b.employer_id,b.office_id,b.binding_kind)
        =(p.binding_version,p.organization_id,v_employer,p.office_id,'office-settings')
        and p.valid_until<=b.valid_until and private.attendance_v2_privilege_binding_is_current(b.version,p_at)))
    then return false; end if;
  return true;
end
$$;

create or replace function private.prepare_attendance_v2_privilege_bootstrap(
  p_org_id uuid,p_binding_version bigint,p_office_id uuid,p_action text,p_expected_mode_version bigint,
  p_legal_staff_id uuid,p_legal_actor_id uuid,p_target_staff_id uuid,p_target_actor_id uuid,
  p_evidence_id uuid,p_valid_until date,p_employer_label text,p_office_label text,p_recipient_label text,p_lane text
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  b private.attendance_v2_privilege_bindings%rowtype;
  i private.attendance_v2_privilege_bootstrap_intakes%rowtype;
  v_registrar jsonb;
  v_source_review_actor uuid;
  v_issuer jsonb;
  v_legal jsonb;
  v_target jsonb;
  v_legal_assignment bigint;
  v_target_assignment bigint;
  v_case uuid;
  v_employer uuid;
  v_now timestamptz;
  v_today date;
  v_mode bigint;
  v_mode_name text;
  v_inventory bigint;
  v_denied constant jsonb := '{"status":"denied"}'::jsonb;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org_id is null or p_office_id is null or p_evidence_id is null
    or p_legal_actor_id is null or p_legal_staff_id is null or p_target_actor_id is null or p_target_staff_id is null
    or p_lane not in ('formal','setup-only') or p_lane is null
    or (p_lane='setup-only' and p_action is distinct from 'initial')
    or private.attendance_v2_privilege_bootstrap_scope(p_action) is null
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return v_denied; end if;
  v_registrar := private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,p_action,'register',pg_catalog.clock_timestamp());
  if v_registrar is null then return v_denied; end if;
  select * into i from private.attendance_v2_privilege_bootstrap_intakes a where a.evidence_id=p_evidence_id
    and (a.organization_id,a.registrar_actor_id,a.lane,a.action)=(p_org_id,v_actor,p_lane,p_action);
  if not found or (i.office_id,i.binding_version,i.mode_version,i.legal_staff_id,i.legal_actor_id,i.target_staff_id,i.target_actor_id,
      i.employer_label,i.office_label,i.recipient_label,i.valid_until) is distinct from
    (p_office_id,p_binding_version,p_expected_mode_version,p_legal_staff_id,p_legal_actor_id,p_target_staff_id,p_target_actor_id,
      p_employer_label,p_office_label,p_recipient_label,p_valid_until) then return v_held; end if;
  -- The office UUID is independently reviewed, not inferred from organization.
  -- Initial cases may establish it from #509's issued employer only; recovery
  -- requires an already valid exact binding and cannot change its office.
  if p_binding_version is null then
    if p_action<>'initial' then return v_held; end if;
    select issued.employer_id into v_employer from private.attendance_v2_identity_onboarding_issues issued where issued.organization_id=p_org_id;
    if not found then return v_held; end if;
  else
    select * into b from private.attendance_v2_privilege_bindings q where q.version=p_binding_version
      and q.organization_id=p_org_id and q.office_id=p_office_id and q.binding_kind='office-settings';
    if not found then return v_held; end if;
    v_employer := b.employer_id;
  end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_employer for no key update;
  if not found then return v_held; end if;
  select c.state_version,c.mode into v_mode,v_mode_name from private.attendance_v2_office_controls c
    where c.organization_id=p_org_id for share;
  if v_mode_name is distinct from p_lane or (p_lane='setup-only' and (v_mode is null
    or v_mode is distinct from private.attendance_v2_privilege_initial_setup_window_version(p_org_id))) then
    v_mode := null;
  end if;
  if not private.attendance_v2_privilege_lock_session() then return v_denied; end if;
  v_source_review_actor := private.attendance_v2_privilege_bootstrap_issuer_lock(p_org_id,v_employer);
  perform 1 from auth.users u where u.id in (v_actor,p_legal_actor_id,p_target_actor_id,v_source_review_actor,i.reviewer_actor_id) order by u.id for share;
  v_now := pg_catalog.clock_timestamp();
  if v_registrar is distinct from private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,p_action,'register',v_now)
    or not private.attendance_v2_privilege_session_at(v_now) then return v_denied; end if;
  if v_now<i.recorded_at or v_now>=i.expires_at
    or v_registrar is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',i.registrar_person_id,
      'attestationId',i.registrar_attestation_id,'version',i.registrar_authority_version)
    or private.attendance_v2_privilege_bootstrap_operator(p_org_id,i.reviewer_actor_id,p_action,'review',v_now)
        is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',i.reviewer_person_id,
          'attestationId',i.reviewer_attestation_id,'version',i.reviewer_authority_version)
    then return v_held; end if;
  v_today := (v_now at time zone 'Asia/Tokyo')::date;
  if v_mode is null or v_mode is distinct from p_expected_mode_version or (p_binding_version is not null and (
      not private.attendance_v2_privilege_binding_is_current(b.version,v_now) or p_valid_until>b.valid_until))
    or (p_binding_version is null and exists(select 1 from private.attendance_v2_privilege_bindings x
      where x.organization_id=p_org_id and x.office_id=p_office_id and x.binding_kind='office-settings'))
    or p_valid_until is null or p_valid_until<=v_today
    or v_actor in (p_legal_actor_id,p_target_actor_id) or p_legal_actor_id=p_target_actor_id then return v_held; end if;
  select pg_catalog.max(e.version) into v_inventory from private.attendance_v2_privilege_events e
    where e.organization_id=p_org_id and e.employer_id=v_employer and e.kind='responsible';
  if v_inventory is distinct from i.inventory_version
    or not private.attendance_v2_privilege_bootstrap_intake_current(i,v_now)
    then return v_held; end if;
  v_legal := private.resolve_attendance_v2_identity_person_at(v_employer,p_legal_staff_id,p_legal_actor_id,v_now);
  v_target := private.resolve_attendance_v2_identity_person_at(v_employer,p_target_staff_id,p_target_actor_id,v_now);
  v_legal_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org_id,v_employer,p_legal_staff_id,p_legal_actor_id,v_now);
  v_target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org_id,v_employer,p_target_staff_id,p_target_actor_id,v_now);
  v_issuer := private.attendance_v2_bootstrap_case_issuer(i,v_employer,v_now);
  if v_source_review_actor is null or v_legal_assignment is null or v_target_assignment is null
    or not private.attendance_v2_privilege_bootstrap_issuer_matches(v_issuer,p_legal_actor_id,(v_legal->>'personId')::uuid,
      i.issuer_source_id,i.issuer_source_version)
    or (v_legal->>'personId')::uuid is null or (v_target->>'personId')::uuid is null
    or v_legal->>'personId'=v_target->>'personId'
    or v_registrar->>'operatorIdentityId' in (v_legal->>'personId',v_target->>'personId')
    or i.reviewer_person_id::text in (v_legal->>'personId',v_target->>'personId')
    or (select count(*) from public.organization_members m
      where m.organization_id=p_org_id and m.user_id in (p_legal_actor_id,p_target_actor_id))<>2 then return v_held; end if;
  begin
    insert into private.attendance_v2_privilege_bootstrap_cases(intake_id,organization_id,employer_id,office_id,binding_version,lane,issuer_source_id,issuer_source_version,mode_version,inventory_version,
      action,registrar_actor_id,registrar_person_id,registrar_attestation_id,registrar_authority_version,
      legal_actor_id,legal_staff_id,legal_person_id,legal_account_version,legal_assignment_version,legal_authority_version,legal_incident_version,
      target_actor_id,target_staff_id,target_person_id,target_account_version,target_assignment_version,target_authority_version,target_incident_version,
      evidence_id,employer_label,office_label,recipient_label,authorization_date,valid_until,recorded_at,expires_at)
    values(i.intake_id,p_org_id,v_employer,p_office_id,p_binding_version,p_lane,(v_issuer->>'sourceId')::uuid,
      (v_issuer->>'sourceVersion')::bigint,v_mode,v_inventory,p_action,v_actor,
      (v_registrar->>'operatorIdentityId')::uuid,(v_registrar->>'attestationId')::uuid,(v_registrar->>'version')::bigint,
      p_legal_actor_id,p_legal_staff_id,(v_legal->>'personId')::uuid,(v_legal->>'accountVersion')::bigint,v_legal_assignment,
      (v_legal->>'actorAuthorityVersion')::bigint,(v_legal->>'incidentVersion')::bigint,
      p_target_actor_id,p_target_staff_id,(v_target->>'personId')::uuid,(v_target->>'accountVersion')::bigint,v_target_assignment,
      (v_target->>'actorAuthorityVersion')::bigint,(v_target->>'incidentVersion')::bigint,
      p_evidence_id,p_employer_label,p_office_label,p_recipient_label,v_today,p_valid_until,v_now,
      least(v_now+interval '30 minutes', (v_today+1)::timestamp at time zone 'Asia/Tokyo',case when i.legal_identity_pin ? 'recoverySigner'
        then i.expires_at else (v_issuer->>'sourceExpiresAt')::timestamptz end,i.expires_at))
    returning case_id into v_case;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org_id,v_actor,'attendance_v2.privilege.bootstrap.prepare','attendance_v2_privilege_bootstrap',v_case::text,
      auth.jwt()->>'session_id',v_case::text,'success',pg_catalog.jsonb_build_object('action',p_action));
  exception when integrity_constraint_violation then return v_held;
  end;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',v_case);
end
$$;

create or replace function private.attendance_v2_privilege_bootstrap_state(p_org_id uuid,p_case_id uuid,p_lane text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  c private.attendance_v2_privilege_bootstrap_cases%rowtype;
  f private.attendance_v2_privilege_bootstrap_confirmations%rowtype;
  i private.attendance_v2_privilege_bootstrap_intakes%rowtype;
  v_actor uuid := auth.uid();
  v_registrar jsonb;
  v_reviewer jsonb;
  v_authorized jsonb;
  v_now timestamptz;
  v_mode bigint;
  v_mode_name text;
  v_registered uuid;
  v_source_review_actor uuid;
  v_is_registrar boolean;
  v_denied constant jsonb := '{"status":"denied"}'::jsonb;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if v_actor is null or p_case_id is null or p_org_id is null or auth.role() is distinct from 'authenticated'
    or (auth.jwt()->>'client_id') is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return v_denied; end if;
  select * into c from private.attendance_v2_privilege_bootstrap_cases where case_id=p_case_id and organization_id=p_org_id and lane=p_lane;
  if not found then return v_denied; end if;
  select * into i from private.attendance_v2_privilege_bootstrap_intakes a where a.intake_id=c.intake_id;
  if not found or v_actor not in (i.registrar_actor_id,i.reviewer_actor_id) then return v_denied; end if;
  v_is_registrar := c.registrar_actor_id=v_actor;
  v_authorized := private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,c.action,
    case when v_is_registrar then 'register' else 'review' end,pg_catalog.clock_timestamp());
  if v_authorized is null then return v_denied; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  select s.state_version,s.mode into v_mode,v_mode_name from private.attendance_v2_office_controls s
    where s.organization_id=p_org_id for share;
  if v_mode_name is distinct from p_lane or (p_lane='setup-only' and (c.action is distinct from 'initial' or v_mode is null
    or v_mode is distinct from private.attendance_v2_privilege_initial_setup_window_version(p_org_id))) then
    v_mode := null;
  end if;
  if not private.attendance_v2_privilege_lock_session() then return v_denied; end if;
  select * into f from private.attendance_v2_privilege_bootstrap_confirmations where case_id=p_case_id;
  v_source_review_actor := private.attendance_v2_privilege_bootstrap_issuer_lock(p_org_id,c.employer_id);
  perform 1 from auth.users u where u.id in (v_actor,c.registrar_actor_id,f.reviewer_actor_id,c.legal_actor_id,c.target_actor_id,v_source_review_actor,i.reviewer_actor_id)
    order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org_id
    and m.user_id in (c.legal_actor_id,c.target_actor_id) order by m.user_id for share;
  if (select count(*) from public.organization_members m where m.organization_id=p_org_id
      and m.user_id in (c.legal_actor_id,c.target_actor_id))<>2 then return v_held; end if;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(c.organization_id,c.employer_id,
    c.legal_assignment_version,c.target_assignment_version);
  v_now := pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(v_now) then return v_denied; end if;
  select registered.decision_id into v_registered from private.attendance_v2_privilege_bootstrap_registrations registered
    where registered.case_id=p_case_id;
  v_registrar := private.attendance_v2_privilege_bootstrap_operator(p_org_id,c.registrar_actor_id,c.action,'register',v_now);
  if v_is_registrar and (
      (v_registrar->>'operatorIdentityId',v_registrar->>'attestationId',(v_registrar->>'version')::bigint)
      is distinct from (c.registrar_person_id::text,c.registrar_attestation_id::text,c.registrar_authority_version)) then return v_denied; end if;
  if not v_is_registrar then
    v_reviewer := private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,c.action,'review',v_now);
    if v_reviewer is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',i.reviewer_person_id,
      'attestationId',i.reviewer_attestation_id,'version',i.reviewer_authority_version)
      or v_actor in (c.legal_actor_id,c.target_actor_id)
      or (v_reviewer->>'operatorIdentityId')::uuid in (c.registrar_person_id,c.legal_person_id,c.target_person_id) then
      return v_denied;
    end if;
  end if;
  if (v_registrar->>'operatorIdentityId',v_registrar->>'attestationId',(v_registrar->>'version')::bigint)
      is distinct from (c.registrar_person_id::text,c.registrar_attestation_id::text,c.registrar_authority_version)
    or v_mode is distinct from c.mode_version or v_now>=c.expires_at
    or c.authorization_date is distinct from (v_now at time zone 'Asia/Tokyo')::date
    or (c.binding_version is not null and not private.attendance_v2_privilege_binding_is_current(c.binding_version,v_now))
    or (c.binding_version is null and v_registered is null and (
      not exists(select 1 from private.attendance_v2_identity_onboarding_issues issued
        where (issued.organization_id,issued.employer_id)=(c.organization_id,c.employer_id))
      or exists(select 1 from private.attendance_v2_privilege_bindings x
        where (x.organization_id,x.office_id,x.binding_kind)=(c.organization_id,c.office_id,'office-settings'))))
    or v_source_review_actor is null
    or not private.attendance_v2_privilege_bootstrap_issuer_matches(
      private.attendance_v2_bootstrap_case_issuer(i,c.employer_id,v_now),
      c.legal_actor_id,c.legal_person_id,c.issuer_source_id,c.issuer_source_version)
    or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.legal_staff_id,c.legal_actor_id,v_now,false)
      is distinct from c.legal_assignment_version
    or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.target_staff_id,c.target_actor_id,v_now,false)
      is distinct from c.target_assignment_version
    or not private.attendance_v2_privilege_actor_is_current(c.employer_id,c.legal_staff_id,c.legal_actor_id,c.legal_person_id,
      c.legal_account_version,c.legal_authority_version,c.legal_incident_version,v_now)
    or not private.attendance_v2_privilege_actor_is_current(c.employer_id,c.target_staff_id,c.target_actor_id,c.target_person_id,
      c.target_account_version,c.target_authority_version,c.target_incident_version,v_now)
    or (v_registered is null and not private.attendance_v2_privilege_bootstrap_available(c.organization_id,c.employer_id,c.action,c.inventory_version,v_now))
  then return v_held; end if;
  if v_registered is not null then
    return case when v_is_registrar then pg_catalog.jsonb_build_object('status','registered','decisionId',v_registered) else v_held end;
  end if;
  if (v_is_registrar and f.case_id is null) or (not v_is_registrar and f.case_id is not null) then return v_held; end if;
  if v_is_registrar then
    v_reviewer := private.attendance_v2_privilege_bootstrap_operator(p_org_id,f.reviewer_actor_id,c.action,'review',v_now);
    if (v_reviewer->>'operatorIdentityId',v_reviewer->>'attestationId',(v_reviewer->>'version')::bigint)
        is distinct from (f.reviewer_person_id::text,f.reviewer_attestation_id::text,f.reviewer_authority_version)
      or f.reviewer_actor_id in (c.registrar_actor_id,c.legal_actor_id,c.target_actor_id)
      or f.reviewer_person_id in (c.registrar_person_id,c.legal_person_id,c.target_person_id) then return v_held; end if;
  end if;
  return pg_catalog.jsonb_build_object('status','ready','stage',case when v_is_registrar then 'register' else 'review' end,
    'reviewId',c.review_id,'caseId',c.case_id,'action',c.action,
    'employerLabel',c.employer_label,'officeLabel',c.office_label,'recipientLabel',c.recipient_label,
    'validFrom',c.authorization_date,'validUntil',c.valid_until,'expiresAt',c.expires_at,
    'canReauthenticateWithPassword',public.current_user_has_password());
end
$$;

create or replace function private.attendance_v2_privilege_bootstrap_activation_veto()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  r private.attendance_v2_privilege_bootstrap_registrations%rowtype;
  c private.attendance_v2_privilege_bootstrap_cases%rowtype;
  f private.attendance_v2_privilege_bootstrap_confirmations%rowtype;
  op jsonb;
  rev jsonb;
  v_source_review_actor uuid;
  v_now timestamptz;
  i private.attendance_v2_privilege_bootstrap_intakes%rowtype;
begin
  select * into r from private.attendance_v2_privilege_bootstrap_registrations where decision_id=new.decision_id;
  if not found then return new; end if;
  select * into strict c from private.attendance_v2_privilege_bootstrap_cases where case_id=r.case_id;
  select * into strict i from private.attendance_v2_privilege_bootstrap_intakes where intake_id=c.intake_id;
  select * into strict f from private.attendance_v2_privilege_bootstrap_confirmations where case_id=r.case_id;
  v_source_review_actor := private.attendance_v2_privilege_bootstrap_issuer_lock(c.organization_id,c.employer_id);
  perform 1 from auth.users u where u.id in (r.registrar_actor_id,f.reviewer_actor_id,c.legal_actor_id,c.target_actor_id,v_source_review_actor)
    order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id
    and m.user_id in (c.legal_actor_id,c.target_actor_id) order by m.user_id for share;
  v_now := pg_catalog.clock_timestamp();
  op := private.attendance_v2_privilege_bootstrap_operator(c.organization_id,c.registrar_actor_id,c.action,'register',v_now);
  rev := private.attendance_v2_privilege_bootstrap_operator(c.organization_id,f.reviewer_actor_id,c.action,'review',v_now);
  if new.kind<>'responsible' or new.active is distinct from true or auth.uid() is distinct from c.legal_actor_id
    or (new.organization_id,new.employer_id,new.binding_version,new.mode_version,new.holder_person_id) is distinct from
      (c.organization_id,c.employer_id,r.binding_version,c.mode_version,c.target_person_id)
    or (op->>'operatorIdentityId',op->>'attestationId',(op->>'version')::bigint)
      is distinct from (c.registrar_person_id::text,c.registrar_attestation_id::text,c.registrar_authority_version)
    or (rev->>'operatorIdentityId',rev->>'attestationId',(rev->>'version')::bigint)
      is distinct from (f.reviewer_person_id::text,f.reviewer_attestation_id::text,f.reviewer_authority_version)
    or (select count(*) from public.organization_members m where m.organization_id=c.organization_id
      and m.user_id in (c.legal_actor_id,c.target_actor_id))<>2
    or v_source_review_actor is null
    or not private.attendance_v2_privilege_bootstrap_issuer_matches(
      private.attendance_v2_bootstrap_case_issuer(i,c.employer_id,v_now),
      c.legal_actor_id,c.legal_person_id,c.issuer_source_id,c.issuer_source_version)
    or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.legal_staff_id,c.legal_actor_id,v_now)
      is distinct from c.legal_assignment_version
    or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.target_staff_id,c.target_actor_id,v_now)
      is distinct from c.target_assignment_version
    or v_now>=c.expires_at or not private.attendance_v2_privilege_session_at(v_now)
  then raise exception using errcode='23514',message='attendance privilege bootstrap unavailable'; end if;
  return new;
end
$$;


-- Independent private custodian intake. This writes no decision or grant.
-- #208 still requires its separate registrar, reviewer and legal signer.
create function private.admit_attendance_v2_later_recovery(
 p private.attendance_v2_privilege_bootstrap_intakes
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
 employer uuid; signer jsonb; target jsonb; signer_at bigint; target_at bigint; proof jsonb; t timestamptz;
begin
 if p.action is distinct from 'recover' or p.lane is distinct from 'formal'
   or p.binding_version is null or p.inventory_version is null or p.intake_id is null
   or p.expires_at is null or p.valid_until is null or not isfinite(p.valid_until)
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select g.employer_id into strict employer from private.attendance_v2_identity_onboarding_issues g
 join private.attendance_v2_identity_employers e using(employer_id)
 where g.organization_id=p.organization_id for no key update of e;
 perform 1 from private.attendance_v2_office_controls o where
   (o.organization_id,o.state_version,o.mode)=(p.organization_id,p.mode_version,'formal') for share;
 if not found then return null;end if;
 proof:=private.attendance_v2_later_recovery_signer(p.organization_id,employer,clock_timestamp(),true);
 if proof is null or exists(select 1 from private.attendance_v2_privilege_bootstrap_intakes a
   where a.evidence_id in(p.evidence_id,p.independent_basis_id)
      or a.independent_basis_id in(p.evidence_id,p.independent_basis_id) or a.intake_id=p.intake_id)
 then return null;end if;
 perform 1 from auth.users u where u.id in(p.registrar_actor_id,p.reviewer_actor_id,p.legal_actor_id,p.target_actor_id)
   order by u.id for share;
 perform 1 from public.organization_members m where m.organization_id=p.organization_id
   and m.user_id in(p.legal_actor_id,p.target_actor_id) order by m.user_id for share;
 signer_at:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,employer,p.legal_staff_id,p.legal_actor_id,clock_timestamp());
 target_at:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,employer,p.target_staff_id,p.target_actor_id,clock_timestamp());
 t:=clock_timestamp();
 if p.expires_at<=t or p.expires_at>t+interval '30 minutes'
   or signer_at is null or target_at is null
   or not private.attendance_v2_ordinary_active_member(p.organization_id,p.target_actor_id,t)
   or not private.attendance_v2_privilege_bootstrap_available(p.organization_id,employer,'recover',p.inventory_version,t)
   or not exists(select 1 from private.attendance_v2_privilege_events e where
     (e.version,e.organization_id,e.employer_id,e.binding_version,e.kind)=(p.inventory_version,p.organization_id,employer,p.binding_version,'responsible'))
 then return null;end if;
 signer:=private.resolve_attendance_v2_identity_person_at(employer,p.legal_staff_id,p.legal_actor_id,t);
 target:=private.resolve_attendance_v2_identity_person_at(employer,p.target_staff_id,p.target_actor_id,t);
 p.legal_identity_pin:=jsonb_build_object('identity',signer,'assignmentVersion',signer_at,'recoverySigner',proof);
 p.target_identity_pin:=jsonb_build_object('identity',target,'assignmentVersion',target_at);
 p.recorded_by_role:=session_user;
 p.recorded_at:=t;
 if private.attendance_v2_privilege_bootstrap_intake_current(p,t) is distinct from true then return null;end if;
 insert into private.attendance_v2_privilege_bootstrap_intakes select p.*;
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
 values(p.organization_id,'attendance_v2.privilege.bootstrap.admit','attendance_v2_privilege_bootstrap_intake',
   p.intake_id::text,p.intake_id::text,'success',jsonb_build_object('maintenanceRole',session_user,'action',p.action));
 return p.intake_id;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.admit_attendance_v2_later_recovery(private.attendance_v2_privilege_bootstrap_intakes)
 from public,anon,authenticated,service_role,mcp_import;


-- Protected, independently attested final departure of a designated
-- responsible person. An archived V1 staff entry alone is never evidence.
-- No public RPC, assumed date, bulk exit, automatic appointment or grant.
-- Partial departures and ambiguous / scheduled changes fail closed here.
create function private.record_attendance_v2_responsible_departure(
 p_org uuid,p_employer uuid,p_mode bigint,p_responsible bigint,p_legacy uuid,p_expected jsonb,
 p_first_former date,p_signer jsonb,p_evidence uuid,p_expires_at timestamptz
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
 e private.attendance_v2_privilege_events%rowtype; c private.attendance_v2_identity_revisions%rowtype;
 t timestamptz; signer jsonb; pins jsonb; versions bigint[];
begin
 if current_setting('transaction_isolation')<>'read committed' or p_legacy is null or p_evidence is null
   or p_signer is null or p_first_former is null or p_expires_at is null or jsonb_typeof(p_expected) is distinct from 'array'
 then return false;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_evidence::text,51023));
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for no key update;
 if not found then return false;end if;
 perform 1 from private.attendance_v2_office_controls where
    (organization_id,state_version,mode)=(p_org,p_mode,'formal') for share;
 if not found then return false;end if;
 select r.* into strict e from private.attendance_v2_privilege_events r where
   (r.version,r.organization_id,r.employer_id,r.kind)=(p_responsible,p_org,p_employer,'responsible');
 signer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,clock_timestamp(),true);
 if signer is null or signer is distinct from p_signer
   or (signer->>'actorId')::uuid=e.holder_actor_id or (signer->'identity'->>'personId')::uuid=e.holder_person_id
 then return false;end if;
 perform 1 from public.staffs s where (s.organization_id,s.id,s.user_id)=(p_org,p_legacy,e.holder_actor_id)
   and s.archived_at is not null and s.deleted_at is null for share;
 if not found then return false;end if;
 t:=clock_timestamp();
 if p_first_former<>(t at time zone 'Asia/Tokyo')::date or p_expires_at<=t or p_expires_at>t+interval '30 minutes'
   or (private.attendance_v2_privilege_current_event(e.version,t)).version is null
   or not private.attendance_v2_privilege_actor_is_current(p_employer,e.holder_staff_id,e.holder_actor_id,
      e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,t)
   or exists(select 1 from private.attendance_v2_identity_revisions where approval_basis_id=p_evidence)
 then return false;end if;
 select r.* into strict c from private.attendance_v2_identity_live_revisions(p_employer,e.holder_staff_id,t) r
  where r.kind='employment' and (r.effective_until is null or r.effective_until>p_first_former);
 select jsonb_agg(r.version order by r.version) into pins
 from private.attendance_v2_identity_live_revisions(p_employer,e.holder_staff_id,t) r
 where r.kind<>'employer' and (r.effective_until is null or r.effective_until>p_first_former)
 having count(*) filter(where r.kind='account')=1 and count(*) filter(where r.kind='staff')=1
   and count(*) filter(where r.kind='assignment')=1
   and bool_and(r.effective_from<p_first_former
     and case r.kind
       when 'assignment' then (r.organization_id,r.legacy_staff_id,r.employment_contract_id)=(p_org,p_legacy,c.entity_id)
       when 'payroll' then r.employment_contract_id=c.entity_id
       when 'account' then (r.version,r.actor_id)=(e.holder_account_version,e.holder_actor_id)
       else r.kind in('employment','staff') end);
 if pins is distinct from p_expected then return false;end if;
 -- Re-attest the unchanged account link at a new generation. This prevents
 -- rehire or V1 restoration from reviving prior rights. Former access
 -- requires its own grant against the new generation and a sealed release.
 with changed as (
   insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
     legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,
     registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
   select r.kind,r.entity_id,r.employer_id,r.staff_id,r.organization_id,r.legacy_staff_id,r.actor_id,r.employment_contract_id,
     r.state,r.effective_from,case when r.kind='account' then r.effective_until else p_first_former end,
     t,t,(signer->>'actorId')::uuid,p_evidence,r.version
   from private.attendance_v2_identity_revisions r
   join jsonb_array_elements_text(pins) x(v) on r.version=x.v::bigint order by r.version
   returning version
 ) select array_agg(version order by version) into versions from changed;
 if cardinality(versions) is distinct from jsonb_array_length(pins) or p_expires_at<=clock_timestamp()
   or p_first_former<>(clock_timestamp() at time zone 'Asia/Tokyo')::date
   or signer is distinct from private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,clock_timestamp(),false)
   or private.attendance_v2_privilege_actor_is_current(p_employer,e.holder_staff_id,e.holder_actor_id,
      e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,clock_timestamp())
 then raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,request_id,outcome,details)
 values(p_org,(signer->>'actorId')::uuid,'attendance_v2.privilege.departure','attendance_v2_privilege_event',
    e.record_id::text,p_evidence::text,'success',jsonb_build_object('maintenanceRole',session_user,
      'designationVersion',e.version,'versions',versions,'priorVersions',pins,'effectiveUntil',p_first_former));
 return true;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows then return false;
end $$;
revoke all on function private.record_attendance_v2_responsible_departure(uuid,uuid,bigint,bigint,uuid,jsonb,date,jsonb,uuid,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;
