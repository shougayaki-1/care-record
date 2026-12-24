-- #510 initial or recovery case: platform registrar, independent reviewer,
-- and legal actor/recipient are separate. This stages the existing #535
-- decision and #206 review; only the legal human applies it in the existing
-- browser path. No accounts, attestations, roles or decisions are seeded.
-- Narrow protected handoff after operatives have verified the proposition and
-- independent basis outside the app. No browser/service-role write access.
create table private.attendance_v2_privilege_bootstrap_intakes (
  intake_id uuid primary key,
  organization_id uuid not null,
  issuer_source_id uuid not null references private.attendance_v2_identity_onboarding_sources(source_id),
  issuer_source_version bigint not null check (issuer_source_version between 1 and 9007199254740991),
  lane text not null check (lane in ('formal','setup-only')),
  action text not null check (action in ('initial','recover') and (lane='formal' or action='initial')),
  binding_version bigint,
  inventory_version bigint,
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  office_id uuid not null,
  legal_staff_id uuid not null,
  legal_actor_id uuid not null,
  target_staff_id uuid not null,
  target_actor_id uuid not null,
  legal_identity_pin jsonb not null,
  target_identity_pin jsonb not null,
  registrar_actor_id uuid not null,
  registrar_person_id uuid not null,
  registrar_attestation_id uuid not null,
  registrar_authority_version bigint not null check (registrar_authority_version between 1 and 9007199254740991),
  reviewer_actor_id uuid not null,
  reviewer_person_id uuid not null,
  reviewer_attestation_id uuid not null,
  reviewer_authority_version bigint not null check (reviewer_authority_version between 1 and 9007199254740991),
  evidence_id uuid not null unique,
  independent_basis_id uuid not null unique check (independent_basis_id<>evidence_id),
  employer_label text not null check (employer_label=pg_catalog.btrim(employer_label) and char_length(employer_label) between 1 and 120 and employer_label !~ '[[:cntrl:]]'),
  office_label text not null check (office_label=pg_catalog.btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  recipient_label text not null check (recipient_label=pg_catalog.btrim(recipient_label) and char_length(recipient_label) between 1 and 120 and recipient_label !~ '[[:cntrl:]]'),
  valid_until date not null,
  recorded_by_role name not null default session_user,
  recorded_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
  check (registrar_actor_id not in (reviewer_actor_id,legal_actor_id,target_actor_id)
    and reviewer_actor_id not in (legal_actor_id,target_actor_id) and legal_actor_id<>target_actor_id
    and registrar_person_id<>reviewer_person_id)
);
create index on private.attendance_v2_privilege_bootstrap_intakes(organization_id,lane,registrar_actor_id,expires_at);
create index on private.attendance_v2_privilege_bootstrap_intakes(organization_id,lane,reviewer_actor_id,expires_at);

create table private.attendance_v2_privilege_bootstrap_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  intake_id uuid not null unique references private.attendance_v2_privilege_bootstrap_intakes(intake_id),
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  binding_version bigint,
  lane text not null check (lane in ('formal','setup-only')),
  issuer_source_id uuid not null,
  issuer_source_version bigint not null check (issuer_source_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  inventory_version bigint,
  action text not null check (action in ('initial','recover')),
  registrar_actor_id uuid not null,
  registrar_person_id uuid not null,
  registrar_attestation_id uuid not null,
  registrar_authority_version bigint not null check (registrar_authority_version between 1 and 9007199254740991),
  legal_actor_id uuid not null,
  legal_staff_id uuid not null,
  legal_person_id uuid not null,
  legal_account_version bigint not null,
  legal_assignment_version bigint not null,
  legal_authority_version bigint not null,
  legal_incident_version bigint,
  target_actor_id uuid not null,
  target_staff_id uuid not null,
  target_person_id uuid not null,
  target_account_version bigint not null,
  target_assignment_version bigint not null,
  target_authority_version bigint not null,
  target_incident_version bigint,
  evidence_id uuid not null unique,
  employer_label text not null check (employer_label=pg_catalog.btrim(employer_label) and char_length(employer_label) between 1 and 120 and employer_label !~ '[[:cntrl:]]'),
  office_label text not null check (office_label=pg_catalog.btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  recipient_label text not null check (recipient_label=pg_catalog.btrim(recipient_label) and char_length(recipient_label) between 1 and 120 and recipient_label !~ '[[:cntrl:]]'),
  authorization_date date not null,
  valid_until date not null check (valid_until > authorization_date),
  recorded_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > recorded_at),
  check (binding_version is not null or action='initial'),
  check (lane='formal' or action='initial'),
  check (registrar_actor_id not in (legal_actor_id,target_actor_id) and legal_actor_id<>target_actor_id),
  check (registrar_person_id not in (legal_person_id,target_person_id) and legal_person_id<>target_person_id)
);
create table private.attendance_v2_privilege_bootstrap_confirmations (
  case_id uuid primary key references private.attendance_v2_privilege_bootstrap_cases(case_id),
  reviewer_actor_id uuid not null,
  reviewer_person_id uuid not null,
  reviewer_attestation_id uuid not null,
  reviewer_authority_version bigint not null check (reviewer_authority_version between 1 and 9007199254740991),
  independent_basis_id uuid not null unique,
  confirmed_at timestamptz not null
);
create table private.attendance_v2_privilege_bootstrap_registrations (
  case_id uuid primary key references private.attendance_v2_privilege_bootstrap_confirmations(case_id),
  decision_id uuid not null unique,
  registrar_actor_id uuid not null,
  binding_version bigint not null,
  registered_at timestamptz not null
);

do $$
declare t text;
begin
  foreach t in array array['attendance_v2_privilege_bootstrap_intakes','attendance_v2_privilege_bootstrap_cases','attendance_v2_privilege_bootstrap_confirmations',
    'attendance_v2_privilege_bootstrap_registrations'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public, anon, authenticated, service_role, mcp_import',t);
    execute pg_catalog.format('create trigger preserve_history before update or delete on private.%I for each row execute function private.attendance_v2_privilege_immutable()',t);
    execute pg_catalog.format('create trigger preserve_truncate before truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end
$$;

create function private.attendance_v2_privilege_bootstrap_scope(p_action text)
returns text language sql immutable security invoker set search_path = '' as $$
  select case p_action when 'initial' then 'privilege-initial' when 'recover' then 'privilege-recovery' end;
$$;

-- A protected platform attestation pins the actual human in the same
-- authoritative person-ID namespace as 509. It does not assert employment:
-- do not require the platform approvers to have a business staff record.
create function private.attendance_v2_privilege_bootstrap_operator(
  p_org uuid,p_actor uuid,p_action text,p_purpose text,p_at timestamptz
)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_proof jsonb;
begin
  v_proof := private.read_attendance_v2_onboarding_operator_at(p_org,p_actor,
    private.attendance_v2_privilege_bootstrap_scope(p_action),p_purpose,p_at);
  if v_proof is null then return null; end if;
  if (v_proof->>'operatorIdentityId')::uuid is null
    or (v_proof->>'attestationId')::uuid is null
    or not coalesce((v_proof->>'version')::bigint between 1 and 9007199254740991,false)
    then return null; end if;
  return v_proof;
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_scope(text),
  private.attendance_v2_privilege_bootstrap_operator(uuid,uuid,text,text,timestamptz)
  from public, anon, authenticated, service_role, mcp_import;

create function private.attendance_v2_privilege_bootstrap_available(
  p_org uuid,p_employer uuid,p_action text,p_inventory bigint,p_at timestamptz
)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_marker bigint;
  v_responsible bigint;
begin
  select pg_catalog.max(e.version),pg_catalog.count(*) filter (where
    (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version
    and private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,
      e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,p_at))
    into v_marker,v_responsible
  from private.attendance_v2_privilege_events e
  where e.organization_id=p_org and e.employer_id=p_employer and e.kind='responsible';
  return v_marker is not distinct from p_inventory and
    coalesce(case p_action when 'initial' then v_marker is null when 'recover' then v_marker is not null and v_responsible=0 else false end,false);
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_available(uuid,uuid,text,bigint,timestamptz)
  from public, anon, authenticated, service_role, mcp_import;

-- The initial employer's independent, completed #509 onboarding pins a
-- named employer signer. A V1 owner or a merely employed person cannot sign
-- a first/recovery #510 responsibility decision. New signer provenance,
-- if later needed, must come from a separately approved authoritative path.
create function private.attendance_v2_privilege_bootstrap_issuer_lock(
  p_org uuid,p_employer uuid
) returns uuid language sql volatile security invoker set search_path = '' as $$
  select s.checked_by_actor_id
  from private.attendance_v2_identity_onboarding_issues i
  join private.attendance_v2_identity_onboarding_intents t on t.intent_id=i.intent_id
  join private.attendance_v2_identity_onboarding_sources s on (s.source_id,s.organization_id)=(t.source_id,i.organization_id)
  where (i.organization_id,i.employer_id)=(p_org,p_employer)
  for share of s
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_issuer_lock(uuid,uuid)
  from public, anon, authenticated, service_role, mcp_import;

create function private.attendance_v2_privilege_bootstrap_issuer_matches(
  p_proof jsonb,p_actor uuid,p_person uuid,p_source uuid,p_version bigint
) returns boolean language sql immutable security invoker set search_path = '' as $$
  select p_actor is not null and p_person is not null and p_source is not null and p_version is not null
    and coalesce((p_proof->>'employerSignerActorId',p_proof->>'employerSignerHumanIdentityId',
      p_proof->>'sourceId',p_proof->>'sourceVersion')=(p_actor::text,p_person::text,p_source::text,p_version::text),false)
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_issuer_matches(jsonb,uuid,uuid,uuid,bigint)
  from public, anon, authenticated, service_role, mcp_import;

-- An account plus organization membership is insufficient. Pin an actual
-- currently approved assignment and its employment within this organization.
create function private.attendance_v2_privilege_bootstrap_assignment(
  p_org uuid,p_employer uuid,p_staff uuid,p_actor uuid,p_at timestamptz,p_lock_legacy boolean default true
) returns bigint language sql volatile security invoker set search_path='' as $$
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
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_assignment(uuid,uuid,uuid,uuid,timestamptz,boolean)
  from public, anon, authenticated, service_role, mcp_import;

-- Lock exactly the legacy source rows named by the protected immutable
-- assignment revisions. All later checks can evaluate without blocking,
-- against the clock captured after these row waits (even at JST midnight).
create function private.attendance_v2_privilege_bootstrap_lock_assignment_sources(
  p_org uuid,p_employer uuid,p_legal_version bigint,p_target_version bigint
) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  perform st.id from public.staffs st
    where st.organization_id=p_org and exists (
      select 1 from private.attendance_v2_identity_revisions a
      where a.version in (p_legal_version,p_target_version) and a.kind='assignment'
        and a.employer_id=p_employer and a.organization_id=p_org and a.legacy_staff_id=st.id
    )
    order by st.id for share of st;
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_lock_assignment_sources(uuid,uuid,bigint,bigint)
  from public, anon, authenticated, service_role, mcp_import;

-- Maintenance only: record an independently verified handoff after matching
-- source, named people, exact scope and expiry. The runtime cannot seed it.
create function private.admit_attendance_v2_privilege_bootstrap_intake(
  p private.attendance_v2_privilege_bootstrap_intakes
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  v_now timestamptz;
  v_employer uuid;
  v_issuer jsonb;
  v_source_reviewer uuid;
  v_legal jsonb;
  v_target jsonb;
  v_id uuid;
  v_legal_assignment bigint;
  v_target_assignment bigint;
begin
  if p.intake_id is null or p.organization_id is null or p.lane not in ('formal','setup-only') or p.action is distinct from 'initial' or p.inventory_version is not null then return null; end if;
  select g.employer_id into v_employer from private.attendance_v2_identity_onboarding_issues g
    where g.organization_id=p.organization_id;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_employer for no key update;
  perform 1 from private.attendance_v2_office_controls o where
    (o.organization_id,o.state_version,o.mode)=(p.organization_id,p.mode_version,p.lane) for share;
  if not found then return null; end if;
  v_source_reviewer:=private.attendance_v2_privilege_bootstrap_issuer_lock(p.organization_id,v_employer);
  perform 1 from auth.users u where u.id in (p.registrar_actor_id,p.reviewer_actor_id,p.legal_actor_id,p.target_actor_id,v_source_reviewer)
    order by u.id for share;
  v_now:=pg_catalog.clock_timestamp();
  if v_source_reviewer is null or p.expires_at is null or p.expires_at<=v_now or p.expires_at>v_now+interval '30 minutes'
    or (p.lane='setup-only' and p.mode_version is distinct from private.attendance_v2_privilege_initial_setup_window_version(p.organization_id))
    or p.valid_until<=(v_now at time zone 'Asia/Tokyo')::date then return null; end if;
  v_issuer:=private.read_attendance_v2_identity_onboarding_issuer_at(p.organization_id,v_employer,v_now);
  v_legal:=private.resolve_attendance_v2_identity_person_at(v_employer,p.legal_staff_id,p.legal_actor_id,v_now);
  v_target:=private.resolve_attendance_v2_identity_person_at(v_employer,p.target_staff_id,p.target_actor_id,v_now);
  v_legal_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,v_employer,p.legal_staff_id,p.legal_actor_id,v_now);
  v_target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p.organization_id,v_employer,p.target_staff_id,p.target_actor_id,v_now);
  if not private.attendance_v2_privilege_bootstrap_issuer_matches(v_issuer,p.legal_actor_id,(v_legal->>'personId')::uuid,
      p.issuer_source_id,p.issuer_source_version)
    or (v_target->>'personId')::uuid is null or v_legal->>'personId'=v_target->>'personId'
    or v_legal_assignment is null or v_target_assignment is null
    or p.registrar_person_id::text in (v_legal->>'personId',v_target->>'personId')
    or p.reviewer_person_id::text in (v_legal->>'personId',v_target->>'personId')
    or p.expires_at>(v_issuer->>'sourceExpiresAt')::timestamptz
    or private.attendance_v2_privilege_bootstrap_operator(p.organization_id,p.registrar_actor_id,p.action,'register',v_now)
      is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',p.registrar_person_id,
        'attestationId',p.registrar_attestation_id,'version',p.registrar_authority_version)
    or private.attendance_v2_privilege_bootstrap_operator(p.organization_id,p.reviewer_actor_id,p.action,'review',v_now)
      is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',p.reviewer_person_id,
        'attestationId',p.reviewer_attestation_id,'version',p.reviewer_authority_version)
    or (p.binding_version is not null and not exists (
      select 1 from private.attendance_v2_privilege_bindings b
      where (b.version,b.organization_id,b.employer_id,b.office_id,b.binding_kind)
        =(p.binding_version,p.organization_id,v_employer,p.office_id,'office-settings')
        and private.attendance_v2_privilege_binding_is_current(b.version,v_now))) then return null; end if;
  p.legal_identity_pin:=pg_catalog.jsonb_build_object('identity',v_legal,'assignmentVersion',v_legal_assignment);
  p.target_identity_pin:=pg_catalog.jsonb_build_object('identity',v_target,'assignmentVersion',v_target_assignment);
  p.recorded_by_role:=session_user;
  p.recorded_at:=v_now;
  begin
    insert into private.attendance_v2_privilege_bootstrap_intakes select p.* returning intake_id into v_id;
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p.organization_id,'attendance_v2.privilege.bootstrap.admit','attendance_v2_privilege_bootstrap_intake',
      v_id::text,v_id::text,'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user,'action',p.action));
  exception when integrity_constraint_violation then return null;
  end;
  return v_id;
end
$$;
revoke all on function private.admit_attendance_v2_privilege_bootstrap_intake(private.attendance_v2_privilege_bootstrap_intakes)
  from public, anon, authenticated, service_role, mcp_import;

-- 209 may connect the dedicated initial-only policy. Until then there
-- is no setup window, even if the caller presents a guessed version.
create function private.attendance_v2_privilege_initial_setup_window_version(p_org uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select null::bigint;
$$;
revoke all on function private.attendance_v2_privilege_initial_setup_window_version(uuid)
  from public, anon, authenticated, service_role, mcp_import;

-- Re-evaluate the same protected handoff before disclosure and execution.
-- An authorized viewer never sees labels from a stale scoped proposal, even
-- when a later write would also reject it. This helper performs no writes.
create function private.attendance_v2_privilege_bootstrap_intake_current(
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
  v_source:=private.read_attendance_v2_identity_onboarding_issuer_at(p.organization_id,v_employer,p_at);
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
    or p.legal_identity_pin is distinct from pg_catalog.jsonb_build_object('identity',v_legal,'assignmentVersion',v_legal_assignment)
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
revoke all on function private.attendance_v2_privilege_bootstrap_intake_current(private.attendance_v2_privilege_bootstrap_intakes,timestamptz,boolean)
  from public, anon, authenticated, service_role, mcp_import;

-- Prepare creates only an immutable pending case. It cannot create a decision,
-- an authority or a setting. All final step-ups use a purpose distinct from
-- the legal human's later (206) privilege decision authorization.
create function private.prepare_attendance_v2_privilege_bootstrap(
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
  v_issuer := private.read_attendance_v2_identity_onboarding_issuer_at(p_org_id,v_employer,v_now);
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
      least(v_now+interval '30 minutes', (v_today+1)::timestamp at time zone 'Asia/Tokyo',(v_issuer->>'sourceExpiresAt')::timestamptz,i.expires_at))
    returning case_id into v_case;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org_id,v_actor,'attendance_v2.privilege.bootstrap.prepare','attendance_v2_privilege_bootstrap',v_case::text,
      auth.jwt()->>'session_id',v_case::text,'success',pg_catalog.jsonb_build_object('action',p_action));
  exception when integrity_constraint_violation then return v_held;
  end;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',v_case);
end
$$;

revoke all on function private.prepare_attendance_v2_privilege_bootstrap(uuid,bigint,uuid,text,bigint,uuid,uuid,uuid,uuid,uuid,date,text,text,text,text)
  from public, anon, authenticated, service_role, mcp_import;





-- Base validation shares the write locks with all 208 stages. Re-read the
-- canonical pins, exact mode, office scope, and both platform attestations
-- after waits. Non-authorized case selectors are indistinguishable.
create function private.attendance_v2_privilege_bootstrap_state(p_org_id uuid,p_case_id uuid,p_lane text)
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
      private.read_attendance_v2_identity_onboarding_issuer_at(c.organization_id,c.employer_id,v_now),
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
revoke all on function private.attendance_v2_privilege_bootstrap_state(uuid,uuid,text) from public, anon, authenticated, service_role, mcp_import;

create function public.read_attendance_v2_privilege_bootstrap(p_org_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_bootstrap_state(p_org_id,p_case_id,'formal');
$$;

create function private.attendance_v2_privilege_bootstrap_step(
  p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text,p_stage text,p_independent_basis_id uuid,p_lane text
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  c private.attendance_v2_privilege_bootstrap_cases%rowtype;
  f private.attendance_v2_privilege_bootstrap_confirmations%rowtype;
  v_actor uuid := auth.uid();
  v_state jsonb;
  v_review_issuer jsonb;
  v_now timestamptz;
  v_decision uuid;
  v_binding bigint;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if p_stage not in ('register','review') or p_stage is null then return '{"status":"denied"}'::jsonb; end if;
  v_state := private.attendance_v2_privilege_bootstrap_state(p_org_id,p_case_id,p_lane);
  if v_state->>'status'='denied' then return '{"status":"denied"}'::jsonb; end if;
  if v_state->>'status' is distinct from 'ready' or v_state->>'stage' is distinct from p_stage
    or (v_state->>'reviewId')::uuid is distinct from p_review_id
    or (v_state->>'canReauthenticateWithPassword')::boolean is distinct from true then return v_held; end if;
  select * into strict c from private.attendance_v2_privilege_bootstrap_cases where case_id=p_case_id;
  if (p_stage='review' and (p_independent_basis_id is null or p_independent_basis_id=c.evidence_id
    or not exists (select 1 from private.attendance_v2_privilege_bootstrap_intakes a
      where a.intake_id=c.intake_id and a.reviewer_actor_id=v_actor and a.independent_basis_id=p_independent_basis_id)))
    or (p_stage='register' and p_independent_basis_id is not null) then return v_held; end if;
  v_now := pg_catalog.clock_timestamp();
  begin
    if not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_bootstrap_'||p_stage,
      p_org_id,p_case_id,null,p_review_id,p_token) then return v_held; end if;
    -- Revalidation after proof acquisition is deliberately in the same
    -- subtransaction so any proof use rolls back if underlying authority did.
    v_state := private.attendance_v2_privilege_bootstrap_state(p_org_id,p_case_id,p_lane);
    if v_state->>'status' is distinct from 'ready' or v_state->>'stage' is distinct from p_stage
      or (v_state->>'reviewId')::uuid is distinct from p_review_id then
      raise exception using errcode='23514',message='attendance privilege bootstrap unavailable';
    end if;
    v_now := pg_catalog.clock_timestamp();
    if p_stage='review' then
      v_review_issuer := private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,c.action,'review',v_now);
      insert into private.attendance_v2_privilege_bootstrap_confirmations(case_id,reviewer_actor_id,reviewer_person_id,
        reviewer_attestation_id,reviewer_authority_version,independent_basis_id,confirmed_at)
      values(p_case_id,v_actor,(v_review_issuer->>'operatorIdentityId')::uuid,(v_review_issuer->>'attestationId')::uuid,
        (v_review_issuer->>'version')::bigint,p_independent_basis_id,v_now);
    else
      select * into strict f from private.attendance_v2_privilege_bootstrap_confirmations where case_id=p_case_id;
      v_decision := pg_catalog.gen_random_uuid();
      v_binding := c.binding_version;
      if v_binding is null then
        -- First office binding uses the reviewed independent evidence. Still
        -- no operational access: no responsibility or user grant is issued.
        insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,
          scope_basis_id,valid_from,valid_until,active)
        values(pg_catalog.gen_random_uuid(),c.organization_id,c.employer_id,c.office_id,'office-settings',c.evidence_id,
          c.authorization_date,c.valid_until,true) returning version into v_binding;
      end if;
      -- This is registration of an independently confirmed decision, not
      -- execution: d.actor is the genuine legal human, never the platform ops
      -- user substituted as canonical employee. The office-review executor
      -- will separately check its own password, session and current authority.
      insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
        actor_person_id,actor_account_version,actor_authority_version,actor_incident_version,binding_version,expected_inventory_version,
        target_record_id,target_actor_id,target_staff_id,target_person_id,target_account_version,target_authority_version,
        target_incident_version,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
      values(v_decision,c.organization_id,c.employer_id,c.action,c.legal_actor_id,c.legal_staff_id,c.legal_person_id,c.legal_account_version,
        c.legal_authority_version,c.legal_incident_version,v_binding,c.inventory_version,pg_catalog.gen_random_uuid(),c.target_actor_id,
        c.target_staff_id,c.target_person_id,c.target_account_version,c.target_authority_version,c.target_incident_version,
        f.independent_basis_id,c.authorization_date,v_now,v_now,c.expires_at,'Independently reviewed attendance privilege bootstrap case');
      insert into private.attendance_v2_privilege_office_reviews(review_id,decision_id,mode_version,scope_from,scope_until,
        valid_from,valid_until,employer_label,office_label,recipient_label,expires_at)
      values(pg_catalog.gen_random_uuid(),v_decision,c.mode_version,c.authorization_date,c.valid_until,c.authorization_date,c.valid_until,
        c.employer_label,c.office_label,c.recipient_label,c.expires_at);
      insert into private.attendance_v2_privilege_bootstrap_registrations(case_id,decision_id,registrar_actor_id,binding_version,registered_at)
      values(c.case_id,v_decision,v_actor,v_binding,v_now);
    end if;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org_id,v_actor,'attendance_v2.privilege.bootstrap.'||p_stage,'attendance_v2_privilege_bootstrap',c.case_id::text,
      auth.jwt()->>'session_id',c.case_id::text,'success',pg_catalog.jsonb_build_object('action',c.action));
    if pg_catalog.clock_timestamp()>=c.expires_at or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
      then raise exception using errcode='23514',message='attendance privilege bootstrap unavailable'; end if;
  exception when integrity_constraint_violation or invalid_transaction_state or serialization_failure or deadlock_detected then return v_held;
  end;
  if p_stage='review' then return '{"status":"confirmed"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status','registered','decisionId',v_decision);
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_step(uuid,uuid,uuid,text,text,uuid,text)
  from public, anon, authenticated, service_role, mcp_import;


create function public.register_attendance_v2_privilege_bootstrap(
  p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text
) returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_bootstrap_step(p_org_id,p_case_id,p_review_id,p_token,'register',null,'formal');
$$;

create function public.read_attendance_v2_privilege_bootstrap_setup(p_org_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_bootstrap_state(p_org_id,p_case_id,'setup-only');
$$;

create function public.register_attendance_v2_privilege_bootstrap_setup(
  p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text
) returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_bootstrap_step(p_org_id,p_case_id,p_review_id,p_token,'register',null,'setup-only');
$$;

create function private.attendance_v2_privilege_bootstrap_inbox(p_org_id uuid,p_lane text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  i private.attendance_v2_privilege_bootstrap_intakes%rowtype;
  c uuid;
  v_actor uuid:=auth.uid();
  v_now timestamptz;
  v_result jsonb;
  v_proof jsonb;
  v_purpose text;
  v_employer uuid;
  v_source_reviewer uuid;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb; end if;
  begin
    select a.* into strict i from private.attendance_v2_privilege_bootstrap_intakes a
      where a.organization_id=p_org_id and a.lane=p_lane and pg_catalog.clock_timestamp() between a.recorded_at and a.expires_at
        and v_actor in (a.registrar_actor_id,a.reviewer_actor_id)
        and not exists (select 1 from private.attendance_v2_privilege_bootstrap_cases b
          join private.attendance_v2_privilege_bootstrap_registrations r on r.case_id=b.case_id where b.intake_id=a.intake_id);
  exception when no_data_found or too_many_rows then return '{"status":"denied"}'::jsonb; end;
  v_now:=pg_catalog.clock_timestamp();
  v_purpose:=case when i.registrar_actor_id=v_actor then 'register' else 'review' end;
  v_proof:=private.attendance_v2_privilege_bootstrap_operator(p_org_id,v_actor,i.action,v_purpose,v_now);
  if v_proof is distinct from (case v_purpose
      when 'register' then pg_catalog.jsonb_build_object('operatorIdentityId',i.registrar_person_id,'attestationId',i.registrar_attestation_id,'version',i.registrar_authority_version)
      else pg_catalog.jsonb_build_object('operatorIdentityId',i.reviewer_person_id,'attestationId',i.reviewer_attestation_id,'version',i.reviewer_authority_version)
    end) then return '{"status":"denied"}'::jsonb; end if;
  select b.case_id into c from private.attendance_v2_privilege_bootstrap_cases b where b.intake_id=i.intake_id;
  if c is not null then
    v_result:=private.attendance_v2_privilege_bootstrap_state(p_org_id,c,p_lane);
    if v_result->>'status' is distinct from 'ready' then return v_result; end if;
    return v_result||pg_catalog.jsonb_build_object('intakeId',i.intake_id);
  end if;
  if v_purpose<>'register' then return '{"status":"held"}'::jsonb; end if;
  select g.employer_id into v_employer from private.attendance_v2_identity_onboarding_issues g
    where g.organization_id=p_org_id;
  if not found then return '{"status":"held"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_employer for no key update;
  perform 1 from private.attendance_v2_office_controls o where o.organization_id=p_org_id for share;
  if not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
  v_source_reviewer:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org_id,v_employer);
  if v_source_reviewer is null then return '{"status":"held"}'::jsonb; end if;
  perform 1 from auth.users u where u.id in
    (v_actor,i.reviewer_actor_id,i.legal_actor_id,i.target_actor_id,v_source_reviewer) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org_id
    and m.user_id in (i.legal_actor_id,i.target_actor_id) order by m.user_id for share;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(p_org_id,v_employer,
    (i.legal_identity_pin->>'assignmentVersion')::bigint,(i.target_identity_pin->>'assignmentVersion')::bigint);

  -- Re-read all current evidence after the last wait; the final read-only
  -- predicate takes no additional row locks. A case may have been prepared
  -- (or an active session, authorization or time window may have ended).
  v_now:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(v_now) then return '{"status":"denied"}'::jsonb; end if;
  if exists(select 1 from private.attendance_v2_privilege_bootstrap_cases b where b.intake_id=i.intake_id)
    or not private.attendance_v2_privilege_bootstrap_intake_current(i,v_now,false) then
    return '{"status":"held"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object('status','ready','stage','prepare','intakeId',i.intake_id,
    'action',i.action,'employerLabel',i.employer_label,'officeLabel',i.office_label,'recipientLabel',i.recipient_label,
    'validUntil',i.valid_until,'expiresAt',i.expires_at);
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_inbox(uuid,text)
  from public, anon, authenticated, service_role, mcp_import;

-- View and submission use the same intake scope. An opaque receipt is only
-- a selector; the actor/tenant/generation checks remain mandatory.
create function private.attendance_v2_privilege_bootstrap_inbox_step(
  p_org_id uuid,p_intake_id uuid,p_review_id uuid,p_token text,p_lane text,p_stage text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  i private.attendance_v2_privilege_bootstrap_intakes%rowtype;
  box jsonb:=private.attendance_v2_privilege_bootstrap_inbox(p_org_id,p_lane);
begin
  if p_intake_id is null or box->>'status' is distinct from 'ready' or box->>'stage' is distinct from p_stage
    or box->>'intakeId' is distinct from p_intake_id::text then return '{"status":"denied"}'::jsonb; end if;
  select * into strict i from private.attendance_v2_privilege_bootstrap_intakes where intake_id=p_intake_id;
  if p_stage='prepare' then
    return private.prepare_attendance_v2_privilege_bootstrap(p_org_id,i.binding_version,i.office_id,i.action,i.mode_version,
      i.legal_staff_id,i.legal_actor_id,i.target_staff_id,i.target_actor_id,i.evidence_id,i.valid_until,
      i.employer_label,i.office_label,i.recipient_label,p_lane);
  end if;
  if p_stage='review' then
    return private.attendance_v2_privilege_bootstrap_step(p_org_id,(box->>'caseId')::uuid,p_review_id,
      p_token,'review',i.independent_basis_id,p_lane);
  end if;
  return '{"status":"denied"}'::jsonb;
end
$$;
revoke all on function private.attendance_v2_privilege_bootstrap_inbox_step(uuid,uuid,uuid,text,text,text)
  from public, anon, authenticated, service_role, mcp_import;

create function public.attendance_v2_privilege_bootstrap_inbox(p_org_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox(p_org_id,'formal');
$$;
create function public.attendance_v2_privilege_bootstrap_prepare_from_intake(p_org_id uuid,p_intake_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox_step(p_org_id,p_intake_id,null,null,'formal','prepare');
$$;
create function public.attendance_v2_privilege_bootstrap_review_from_intake(p_org_id uuid,p_intake_id uuid,p_review_id uuid,p_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox_step(p_org_id,p_intake_id,p_review_id,p_token,'formal','review');
$$;
create function public.attendance_v2_privilege_bootstrap_inbox_setup(p_org_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox(p_org_id,'setup-only');
$$;
create function public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(p_org_id uuid,p_intake_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox_step(p_org_id,p_intake_id,null,null,'setup-only','prepare');
$$;
create function public.attendance_v2_privilege_bootstrap_review_from_intake_setup(p_org_id uuid,p_intake_id uuid,p_review_id uuid,p_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_inbox_step(p_org_id,p_intake_id,p_review_id,p_token,'setup-only','review');
$$;

revoke all on function public.attendance_v2_privilege_bootstrap_inbox(uuid),
  public.attendance_v2_privilege_bootstrap_prepare_from_intake(uuid,uuid),
  public.attendance_v2_privilege_bootstrap_review_from_intake(uuid,uuid,uuid,text),
  public.attendance_v2_privilege_bootstrap_inbox_setup(uuid),
  public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(uuid,uuid),
  public.attendance_v2_privilege_bootstrap_review_from_intake_setup(uuid,uuid,uuid,text)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.attendance_v2_privilege_bootstrap_inbox(uuid),
  public.attendance_v2_privilege_bootstrap_prepare_from_intake(uuid,uuid),
  public.attendance_v2_privilege_bootstrap_review_from_intake(uuid,uuid,uuid,text),
  public.attendance_v2_privilege_bootstrap_inbox_setup(uuid),
  public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(uuid,uuid),
  public.attendance_v2_privilege_bootstrap_review_from_intake_setup(uuid,uuid,uuid,text)
  to authenticated;

revoke all on function public.read_attendance_v2_privilege_bootstrap(uuid,uuid),public.register_attendance_v2_privilege_bootstrap(uuid,uuid,uuid,text),
  public.read_attendance_v2_privilege_bootstrap_setup(uuid,uuid),
  public.register_attendance_v2_privilege_bootstrap_setup(uuid,uuid,uuid,text) from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_privilege_bootstrap(uuid,uuid),public.register_attendance_v2_privilege_bootstrap(uuid,uuid,uuid,text),
  public.read_attendance_v2_privilege_bootstrap_setup(uuid,uuid),
  public.register_attendance_v2_privilege_bootstrap_setup(uuid,uuid,uuid,text) to authenticated;


-- The final legal-human activation still uses the old #535 trigger and its
-- existing locks. This extra veto is limited to 208-originated decisions; it
-- never approves a privilege or changes older rows/legacy private tests.
create function private.attendance_v2_privilege_bootstrap_activation_veto()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  r private.attendance_v2_privilege_bootstrap_registrations%rowtype;
  c private.attendance_v2_privilege_bootstrap_cases%rowtype;
  f private.attendance_v2_privilege_bootstrap_confirmations%rowtype;
  op jsonb;
  rev jsonb;
  v_source_review_actor uuid;
  v_now timestamptz;
begin
  select * into r from private.attendance_v2_privilege_bootstrap_registrations where decision_id=new.decision_id;
  if not found then return new; end if;
  select * into strict c from private.attendance_v2_privilege_bootstrap_cases where case_id=r.case_id;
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
      private.read_attendance_v2_identity_onboarding_issuer_at(c.organization_id,c.employer_id,v_now),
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
-- Same BEFORE timing, lexicographically after the existing event transition,
-- so employer/office/session lock order is preserved.
create trigger zz_attendance_v2_privilege_bootstrap_activation_veto before insert
  on private.attendance_v2_privilege_events for each row execute function private.attendance_v2_privilege_bootstrap_activation_veto();
revoke all on function private.attendance_v2_privilege_bootstrap_activation_veto()
  from public, anon, authenticated, service_role, mcp_import;
