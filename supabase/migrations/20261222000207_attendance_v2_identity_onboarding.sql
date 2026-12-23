-- Shared 207/208 additions (207 contains this once). 205 columns and reauth behavior remain intact.
alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
alter table public.reauth_grants add constraint reauth_grants_purpose_check check (purpose in (
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change', 'backup_restore',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset', 'mcp_connection',
  'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register'
));
alter table public.reauth_grants drop constraint reauth_grants_attendance_v2_scope_check;
alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check check (
  case
    when purpose = 'attendance_v2_identity_setup_decision' then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is not null
      and attendance_v2_mode_version between 1 and 9007199254740991
      and attendance_v2_review_id is null
    when purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
      'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register') then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is null and attendance_v2_review_id is not null
    else attendance_v2_organization_id is null and attendance_v2_decision_id is null
      and attendance_v2_mode_version is null and attendance_v2_review_id is null
  end
);
-- Do not widen provider/SSO challenges; they do not carry this scope.
create or replace function private.consume_attendance_v2_bound_reauth(
  p_purpose text, p_organization_id uuid, p_decision_id uuid,
  p_mode_version bigint, p_review_id uuid, p_token text
)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_session text := auth.jwt()->>'session_id';
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_used uuid;
begin
  if v_actor is null or v_session is null or p_organization_id is null or p_decision_id is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.attendance_v2_privilege_session_at(v_now)
    or p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$'
    or not coalesce(case
      when p_purpose = 'attendance_v2_identity_setup_decision' then
        p_mode_version between 1 and 9007199254740991 and p_review_id is null
      when p_purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
        'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register')
      then p_mode_version is null and p_review_id is not null
      else false
    end, false) then return false; end if;

  -- Caller holds its own domain and session locks. This UPDATE both locks and
  -- consumes the single matching proof, within the caller's write transaction.
  update public.reauth_grants g set used_at = pg_catalog.clock_timestamp()
    where g.user_id = v_actor and g.auth_session_id = v_session and g.purpose = p_purpose
      and g.attendance_v2_organization_id = p_organization_id and g.attendance_v2_decision_id = p_decision_id
      and g.attendance_v2_mode_version is not distinct from p_mode_version
      and g.attendance_v2_review_id is not distinct from p_review_id
      and g.token_hash = pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex')
      and g.used_at is null and g.expires_at > pg_catalog.clock_timestamp()
    returning g.user_id into v_used;
  return v_used is not null;
end
$$;
revoke all on function private.consume_attendance_v2_bound_reauth(text,uuid,uuid,bigint,uuid,text)
  from public, anon, authenticated, service_role, mcp_import;
-- #509 first-use control plane. No operator, employer, identity or grant seeded.
-- The Supabase Auth administrator provisions each bounded operator separately.
create table private.attendance_v2_onboarding_operator_attestations (
  version bigint primary key check (version between 1 and 9007199254740991),
  attestation_id uuid not null unique,
  organization_id uuid not null,
  actor_id uuid not null,
  operator_identity_id uuid not null,
  scope text not null check (scope in ('identity-initial','privilege-initial','privilege-recovery')),
  purpose text not null check (purpose in ('register','review')),
  authority_basis_id uuid not null unique,
  reviewed_by_identity_id uuid not null check (reviewed_by_identity_id<>operator_identity_id),
  provisioned_by_role name not null,
  provisioned_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>provisioned_at and expires_at<=provisioned_at+interval '24 hours')
);
create index attendance_v2_onboarding_operator_actor_version
  on private.attendance_v2_onboarding_operator_attestations(actor_id,version desc);
alter table private.attendance_v2_onboarding_operator_attestations enable row level security;
alter table private.attendance_v2_onboarding_operator_attestations force row level security;
revoke all on table private.attendance_v2_onboarding_operator_attestations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_onboarding_operator_attestation before update or delete or truncate
  on private.attendance_v2_onboarding_operator_attestations for each statement execute function private.attendance_v2_identity_reject_mutation();

-- Maintenance-only operator provisioning, never a browser/MCP function. The
-- protected operator verifies the independent human record before invoking it.
-- actor/expiry/version permissions do not equate to employer business rights.
create function private.provision_attendance_v2_onboarding_operator(
  p_org uuid,p_actor uuid,p_operator_identity uuid,p_scope text,p_purpose text,
  p_authority_basis uuid,p_reviewed_by_identity uuid,p_expires_at timestamptz,p_expected_prior bigint
)
returns bigint language plpgsql security invoker set search_path='' as $$
declare current_marker jsonb; v_now timestamptz; v_version bigint; v_id uuid;
begin
  if p_org is null or p_actor is null or p_operator_identity is null or p_authority_basis is null or
    p_reviewed_by_identity is null or p_reviewed_by_identity=p_operator_identity or p_scope is null or p_purpose is null or
    p_scope not in ('identity-initial','privilege-initial','privilege-recovery') or p_purpose not in ('register','review')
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

create function private.revoke_attendance_v2_onboarding_operator(
  p_org uuid,p_actor uuid,p_expected_version bigint,p_independent_basis uuid
)
returns boolean language plpgsql security invoker set search_path='' as $$
declare prior private.attendance_v2_onboarding_operator_attestations%rowtype;
begin
  if p_independent_basis is null then return false; end if;
  -- Lock the currently enrolled account and write an immutable revocation
  -- receipt. No old metadata or other Auth attributes are made accessible.
  perform 1 from auth.users u where u.id=p_actor
    and u.raw_app_meta_data->'attendance_v2_onboarding'->>'version'=p_expected_version::text for update;
  if not found then return false; end if;
  select * into prior from private.attendance_v2_onboarding_operator_attestations a
    where (a.organization_id,a.actor_id,a.version)=(p_org,p_actor,p_expected_version);
  if not found then return false; end if;
  insert into private.attendance_v2_onboarding_operator_revocations(attestation_id,organization_id,actor_id,recorded_by_role,recorded_at,basis_id)
    values(prior.attestation_id,p_org,p_actor,session_user,pg_catalog.clock_timestamp(),p_independent_basis);
  update auth.users set raw_app_meta_data=raw_app_meta_data-'attendance_v2_onboarding' where id=p_actor;
  return true;
end $$;

create table private.attendance_v2_onboarding_operator_revocations (
  attestation_id uuid primary key references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  organization_id uuid not null,
  actor_id uuid not null,
  recorded_by_role name not null,
  recorded_at timestamptz not null,
  basis_id uuid not null unique
);
alter table private.attendance_v2_onboarding_operator_revocations enable row level security;
alter table private.attendance_v2_onboarding_operator_revocations force row level security;
revoke all on table private.attendance_v2_onboarding_operator_revocations from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_onboarding_operator_revocation before update or delete or truncate
  on private.attendance_v2_onboarding_operator_revocations for each statement execute function private.attendance_v2_identity_reject_mutation();

-- Shared read-only trust root for #509/#510. It reads the current backend
-- metadata, never JWT metadata or the self-editable profile. The reserved
-- metadata object must match exactly; other metadata keys are neither read
-- into the receipt nor exposed. Caller owns active-session and row locks.
create function private.read_attendance_v2_onboarding_operator_at(
  p_organization_id uuid,p_actor_id uuid,p_scope text,p_purpose text,p_at timestamptz
)
returns jsonb language sql stable security invoker set search_path='' as $$
  select pg_catalog.jsonb_build_object('operatorIdentityId',a.operator_identity_id,
    'attestationId',a.attestation_id,'version',a.version)
  from auth.users u join private.attendance_v2_onboarding_operator_attestations a on a.actor_id=u.id
  where u.id=p_actor_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at)
    and (a.organization_id,a.scope,a.purpose)=(p_organization_id,p_scope,p_purpose)
    and p_at>=a.provisioned_at and p_at<a.expires_at
    and not exists(select 1 from private.attendance_v2_onboarding_operator_attestations n where n.actor_id=a.actor_id and n.version>a.version)
    and not exists(select 1 from private.attendance_v2_onboarding_operator_revocations r where r.attestation_id=a.attestation_id)
    and u.raw_app_meta_data->'attendance_v2_onboarding'=pg_catalog.jsonb_build_object('version',a.version,
      'attestationId',a.attestation_id,'organizationId',a.organization_id,'scope',a.scope,'purpose',a.purpose)
$$;

revoke all on function private.provision_attendance_v2_onboarding_operator(uuid,uuid,uuid,text,text,uuid,uuid,timestamptz,bigint),
  private.revoke_attendance_v2_onboarding_operator(uuid,uuid,bigint,uuid),
  private.read_attendance_v2_onboarding_operator_at(uuid,uuid,text,text,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- Explicit external evidence admission. A syntactically valid browser draft
-- cannot provide the substantive human/legal affirmation by itself.
create table private.attendance_v2_identity_onboarding_sources (
  source_id uuid primary key,
  source_version bigint not null unique check (source_version between 1 and 9007199254740991),
  organization_id uuid not null,
  case_code text not null check (case_code ~ '^[A-Z0-9][A-Z0-9-]{5,31}$'),
  registration_actor_id uuid not null,
  registration_identity_id uuid not null,
  registration_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  registration_version bigint not null,
  draft jsonb not null,
  source_issuer_identity_id uuid not null,
  source_kind text not null check (source_kind='employer-reviewed-identity-and-employment'),
  document_ref uuid not null unique,
  document_fingerprint text not null unique check (document_fingerprint ~ '^[0-9a-f]{64}$'),
  checked_by_actor_id uuid not null,
  checked_by_identity_id uuid not null check (checked_by_identity_id<>source_issuer_identity_id),
  checked_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  checked_attestation_version bigint not null,
  independent_review_basis_id uuid not null unique,
  checked_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>checked_at and expires_at<=checked_at+interval '24 hours'),
  recorded_by_role name not null,
  unique (organization_id,case_code),
  check (registration_actor_id<>checked_by_actor_id and registration_identity_id<>checked_by_identity_id)
);
create index attendance_v2_identity_onboarding_source_scope
  on private.attendance_v2_identity_onboarding_sources(organization_id,checked_at desc);
create table private.attendance_v2_identity_onboarding_source_withdrawals (
  source_id uuid primary key references private.attendance_v2_identity_onboarding_sources(source_id),
  organization_id uuid not null,
  recorded_by_role name not null,
  recorded_at timestamptz not null,
  independent_basis_id uuid not null unique
);

create table private.attendance_v2_identity_onboarding_intents (
  intent_id uuid primary key,
  review_id uuid not null unique,
  organization_id uuid not null,
  registration_actor_id uuid not null,
  registration_identity_id uuid not null,
  registration_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  registration_version bigint not null,
  setup_version bigint not null check (setup_version between 1 and 9007199254740991),
  draft jsonb not null,
  source_id uuid not null references private.attendance_v2_identity_onboarding_sources(source_id),
  source_version bigint not null,
  source_epochs jsonb not null,
  recorded_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>recorded_at and expires_at<=recorded_at+interval '24 hours'),
  unique(source_id,source_version,setup_version)
);
create table private.attendance_v2_identity_onboarding_reviews (
  intent_id uuid primary key references private.attendance_v2_identity_onboarding_intents(intent_id),
  review_actor_id uuid not null,
  review_identity_id uuid not null,
  review_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  review_version bigint not null,
  reviewed_at timestamptz not null,
  independent_basis_id uuid not null unique
);
create table private.attendance_v2_identity_onboarding_issues (
  intent_id uuid primary key references private.attendance_v2_identity_onboarding_intents(intent_id),
  organization_id uuid not null unique,
  employer_id uuid not null unique references private.attendance_v2_identity_employers(employer_id),
  designation_id uuid not null unique references private.attendance_v2_identity_setup_issuers(designation_id),
  registered_at timestamptz not null
);
do $$
declare t text;
begin
  foreach t in array array['attendance_v2_identity_onboarding_sources','attendance_v2_identity_onboarding_source_withdrawals',
    'attendance_v2_identity_onboarding_intents','attendance_v2_identity_onboarding_reviews',
    'attendance_v2_identity_onboarding_issues'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
    execute pg_catalog.format('create trigger immutable_onboarding before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_identity_reject_mutation()',t);
  end loop;
end $$;

-- Only exact IDs and dates; no names, email, document bodies, legal
-- assumptions, opt-ins or generated payroll/permission choices.
create function private.attendance_v2_identity_onboarding_draft_valid(v jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare n jsonb; x text; from_day date; until_day date;
  fields text[]:=array['legacyStaffId','actorId','humanIdentityId','identityBasisId','employmentBasisId','effectiveFrom','effectiveUntil'];
  keys text[]:=array['employerSignerActorId','employerSignerHumanIdentityId','employerBasisId','issuerBasisId','issuerValidUntil','operator','reviewer','signer'];
begin
  if v is null or pg_catalog.jsonb_typeof(v)<>'object' or not(v ?& keys)
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v))<>8 then return false; end if;
  foreach x in array keys[1:4] loop
    if pg_catalog.jsonb_typeof(v->x)<>'string' or (v->>x)::uuid is null then return false; end if;
  end loop;
  if pg_catalog.jsonb_typeof(v->'issuerValidUntil')<>'string' or v->>'issuerValidUntil' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'
    or not pg_catalog.isfinite((v->>'issuerValidUntil')::date) then return false; end if;
  foreach x in array array['operator','reviewer','signer'] loop
    n:=v->x;
    if pg_catalog.jsonb_typeof(n)<>'object' or not(n ?& fields)
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(n))<>7 then return false; end if;
    if pg_catalog.jsonb_typeof(n->'legacyStaffId')<>'string' or (n->>'legacyStaffId')::uuid is null
      or pg_catalog.jsonb_typeof(n->'actorId')<>'string' or (n->>'actorId')::uuid is null
      or pg_catalog.jsonb_typeof(n->'humanIdentityId')<>'string' or (n->>'humanIdentityId')::uuid is null
      or pg_catalog.jsonb_typeof(n->'identityBasisId')<>'string' or (n->>'identityBasisId')::uuid is null
      or pg_catalog.jsonb_typeof(n->'employmentBasisId')<>'string' or (n->>'employmentBasisId')::uuid is null
      or pg_catalog.jsonb_typeof(n->'effectiveFrom')<>'string' or n->>'effectiveFrom' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'
    then return false; end if;
    from_day:=(n->>'effectiveFrom')::date;
    until_day:=(n->>'effectiveUntil')::date;
    if from_day is null or not pg_catalog.isfinite(from_day) or
      (until_day is not null and (n->>'effectiveUntil' !~ '^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'
        or not pg_catalog.isfinite(until_day) or until_day<=from_day)) then return false; end if;
  end loop;
  if (v->>'employerSignerActorId')::uuid is distinct from (v->'signer'->>'actorId')::uuid
    or (v->>'employerSignerHumanIdentityId')::uuid is distinct from (v->'signer'->>'humanIdentityId')::uuid
    or (v->'signer'->>'legacyStaffId')::uuid in ((v->'operator'->>'legacyStaffId')::uuid,(v->'reviewer'->>'legacyStaffId')::uuid)
    or (v->>'employerSignerActorId')::uuid in ((v->'operator'->>'actorId')::uuid,(v->'reviewer'->>'actorId')::uuid)
    or (v->>'employerSignerHumanIdentityId')::uuid in ((v->'operator'->>'humanIdentityId')::uuid,(v->'reviewer'->>'humanIdentityId')::uuid)
    or ((v->'operator'->>'actorId')::uuid=(v->'reviewer'->>'actorId')::uuid)
    or ((v->'operator'->>'legacyStaffId')::uuid=(v->'reviewer'->>'legacyStaffId')::uuid)
    or ((v->'operator'->>'humanIdentityId')::uuid=(v->'reviewer'->>'humanIdentityId')::uuid)
    or (select pg_catalog.count(distinct s::uuid) from (values (v->>'employerBasisId'),(v->>'issuerBasisId'),
      (v->'operator'->>'identityBasisId'),(v->'reviewer'->>'identityBasisId'),
      (v->'operator'->>'employmentBasisId'),(v->'reviewer'->>'employmentBasisId'),
      (v->'signer'->>'identityBasisId'),(v->'signer'->>'employmentBasisId')) k(s))<>8
  then return false; end if;
  return true;
exception when data_exception then return false;
end $$;

create function private.attendance_v2_identity_onboarding_signers_valid(p_org uuid,v jsonb,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare n jsonb; r integer; today date;
begin
  if not private.attendance_v2_identity_onboarding_draft_valid(v) then return false; end if;
  today:=(p_at at time zone 'Asia/Tokyo')::date;
  if (v->>'issuerValidUntil')::date<=today then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in
    ((v->>'employerSignerActorId')::uuid,(v->'operator'->>'actorId')::uuid,(v->'reviewer'->>'actorId')::uuid)
    order by m.user_id for share;
  get diagnostics r = row_count;
  if r<>3 then return false; end if;
  perform 1 from auth.users u where u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at)
    and u.id in ((v->>'employerSignerActorId')::uuid,(v->'operator'->>'actorId')::uuid,(v->'reviewer'->>'actorId')::uuid)
    order by u.id for share;
  get diagnostics r = row_count;
  if r<>3 then return false; end if;
  perform 1 from public.staffs st where st.organization_id=p_org and st.deleted_at is null and st.archived_at is null
    and (st.id,st.user_id) in (
      ((v->'operator'->>'legacyStaffId')::uuid,(v->'operator'->>'actorId')::uuid),
      ((v->'reviewer'->>'legacyStaffId')::uuid,(v->'reviewer'->>'actorId')::uuid),
      ((v->'signer'->>'legacyStaffId')::uuid,(v->'signer'->>'actorId')::uuid))
    order by st.id for no key update;
  get diagnostics r = row_count;
  if r<>3 then return false; end if;
  for n in select v->'operator' union all select v->'reviewer' union all select v->'signer' loop
    if (n->>'effectiveFrom')::date>today
      or ((n->>'effectiveUntil')::date < (v->>'issuerValidUntil')::date) is true
      or exists(select 1 from private.attendance_v2_identity_people p where p.person_id=(n->>'humanIdentityId')::uuid)
      or exists(select 1 from private.attendance_v2_identity_revisions a where a.kind='assignment'
        and (a.organization_id,a.legacy_staff_id)=(p_org,(n->>'legacyStaffId')::uuid))
    then return false; end if;
  end loop;
  return true;
end $$;

-- Exact revisions of the existing scoped source rows across the short-lived
-- onboarding intent. MVCC epochs are only a conservative V1 source change
-- detector: they are never stored as an official identity or grant version.
-- The caller already owns these rows' locks before observation.
create function private.attendance_v2_identity_onboarding_source_epochs(p_org uuid,v jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  select pg_catalog.jsonb_build_object(
    'staffs',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(s.id,s.xmin::text) order by s.id)
      from public.staffs s where s.organization_id=p_org and s.id in
      ((v->'operator'->>'legacyStaffId')::uuid,(v->'reviewer'->>'legacyStaffId')::uuid,(v->'signer'->>'legacyStaffId')::uuid)),
    'memberships',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(m.id,m.xmin::text) order by m.id)
      from public.organization_members m where m.organization_id=p_org and m.user_id in
      ((v->'operator'->>'actorId')::uuid,(v->'reviewer'->>'actorId')::uuid,(v->>'employerSignerActorId')::uuid)))
$$;

create function private.attendance_v2_identity_onboarding_actor_excluded(v jsonb,p_actor uuid,p_identity uuid)
returns boolean language sql immutable security invoker set search_path='' as $$
  select p_actor in ((v->>'employerSignerActorId')::uuid,(v->'operator'->>'actorId')::uuid,(v->'reviewer'->>'actorId')::uuid)
    or p_identity in ((v->>'employerSignerHumanIdentityId')::uuid,(v->'operator'->>'humanIdentityId')::uuid,(v->'reviewer'->>'humanIdentityId')::uuid)
$$;

-- Protected intake for one actual independently reviewed evidence package.
-- No proof body is accepted. The evidence custody system/its human verifier
-- must establish authenticity before using this maintenance-only operation.
create function private.register_attendance_v2_identity_onboarding_source(
  p_org uuid,p_draft jsonb,p_document_ref uuid,p_fingerprint text,p_registrar uuid,p_reviewer uuid,
  p_case_code text,p_independent_basis uuid,p_expires_at timestamptz
)
returns uuid language plpgsql security invoker set search_path='' as $$
declare a jsonb; registrar jsonb; observed timestamptz; source_uuid uuid;
begin
  if p_document_ref is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$'
    or p_registrar is null or p_reviewer is null or p_registrar=p_reviewer or p_case_code is null
    or p_case_code !~ '^[A-Z0-9][A-Z0-9-]{5,31}$' or p_independent_basis is null or p_independent_basis=p_document_ref
    or not private.attendance_v2_identity_onboarding_draft_valid(p_draft)
  then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for update;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id in (p_registrar,p_reviewer) order by u.id for share;
  observed:=pg_catalog.clock_timestamp();
  a:=private.read_attendance_v2_onboarding_operator_at(p_org,p_reviewer,'identity-initial','review',observed);
  registrar:=private.read_attendance_v2_onboarding_operator_at(p_org,p_registrar,'identity-initial','register',observed);
  if a is null or registrar is null or a->>'operatorIdentityId'=registrar->>'operatorIdentityId'
    or p_expires_at is null or not pg_catalog.isfinite(p_expires_at)
    or p_expires_at<=observed or p_expires_at>observed+interval '24 hours'
    or private.attendance_v2_identity_onboarding_actor_excluded(p_draft,p_reviewer,(a->>'operatorIdentityId')::uuid)
    or private.attendance_v2_identity_onboarding_actor_excluded(p_draft,p_registrar,(registrar->>'operatorIdentityId')::uuid)
    or p_independent_basis in ((p_draft->>'employerBasisId')::uuid,(p_draft->>'issuerBasisId')::uuid,
      (p_draft->'operator'->>'identityBasisId')::uuid,(p_draft->'reviewer'->>'identityBasisId')::uuid,
      (p_draft->'operator'->>'employmentBasisId')::uuid,(p_draft->'reviewer'->>'employmentBasisId')::uuid,
      (p_draft->'signer'->>'identityBasisId')::uuid,(p_draft->'signer'->>'employmentBasisId')::uuid)
    or not private.attendance_v2_identity_onboarding_signers_valid(p_org,p_draft,observed)
  then return null; end if;
  source_uuid:=pg_catalog.gen_random_uuid();
  insert into private.attendance_v2_identity_onboarding_sources(source_id,source_version,organization_id,case_code,
    registration_actor_id,registration_identity_id,registration_attestation_id,registration_version,draft,
    source_issuer_identity_id,source_kind,document_ref,document_fingerprint,checked_by_actor_id,checked_by_identity_id,
    checked_attestation_id,checked_attestation_version,independent_review_basis_id,checked_at,expires_at,recorded_by_role)
    values(source_uuid,pg_catalog.nextval('private.attendance_v2_identity_version'::regclass),p_org,p_case_code,
      p_registrar,(registrar->>'operatorIdentityId')::uuid,(registrar->>'attestationId')::uuid,(registrar->>'version')::bigint,p_draft,
      (p_draft->>'employerSignerHumanIdentityId')::uuid,'employer-reviewed-identity-and-employment',
      p_document_ref,p_fingerprint,p_reviewer,(a->>'operatorIdentityId')::uuid,(a->>'attestationId')::uuid,
      (a->>'version')::bigint,p_independent_basis,observed,p_expires_at,session_user);
  return source_uuid;
end $$;

create function private.withdraw_attendance_v2_identity_onboarding_source(p_org uuid,p_source uuid,p_basis uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if p_basis is null then return false; end if;
  perform 1 from public.organizations o where o.id=p_org for update;
  if not found then return false; end if;
  perform 1 from private.attendance_v2_identity_onboarding_sources s
    where (s.organization_id,s.source_id)=(p_org,p_source) for no key update;
  if not found then return false; end if;
  insert into private.attendance_v2_identity_onboarding_source_withdrawals(source_id,organization_id,recorded_by_role,recorded_at,independent_basis_id)
    values(p_source,p_org,session_user,pg_catalog.clock_timestamp(),p_basis)
    on conflict (source_id) do nothing;
  return found;
end $$;

-- #209 is responsible for the actual setup-only state. Until it is
-- installed and explicitly enabled, even attested operators cannot obtain
-- an onboarding intent. No V2 business runtime switch changes here.
create function private.attendance_v2_identity_onboarding_window_version(p_org uuid)
returns bigint language sql stable security invoker set search_path='' as $$
  select null::bigint
$$;

-- Current source + both explicit authority pins. This helper reads only
-- authorized matching attestation rows and never returns their metadata.
create function private.attendance_v2_identity_onboarding_source_is_current(
  s private.attendance_v2_identity_onboarding_sources,p_at timestamptz
)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(p_at>=s.checked_at and p_at<s.expires_at
    and not exists(select 1 from private.attendance_v2_identity_onboarding_source_withdrawals w where w.source_id=s.source_id)
    and private.read_attendance_v2_onboarding_operator_at(s.organization_id,s.registration_actor_id,'identity-initial','register',p_at)
      =pg_catalog.jsonb_build_object('operatorIdentityId',s.registration_identity_id,'attestationId',s.registration_attestation_id,
        'version',s.registration_version)
    and private.read_attendance_v2_onboarding_operator_at(s.organization_id,s.checked_by_actor_id,'identity-initial','review',p_at)
      =pg_catalog.jsonb_build_object('operatorIdentityId',s.checked_by_identity_id,'attestationId',s.checked_attestation_id,
        'version',s.checked_attestation_version),false)
$$;

-- Non-sensitive caseCode and exact selection references only. Not a tenant
-- directory, not a source-provisioning endpoint, and never an unscoped count.
create function public.list_attendance_v2_identity_onboarding(p_organization_id uuid,p_purpose text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare at_read timestamptz; setup_pin bigint; items jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.is_session_active() or p_purpose is null or p_purpose not in ('register','review') then return null; end if;
  perform 1 from public.organizations o where o.id=p_organization_id and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_organization_id for share;
  setup_pin:=private.attendance_v2_identity_onboarding_window_version(p_organization_id);
  if setup_pin is null or setup_pin not between 1 and 9007199254740991
    or exists(select 1 from private.attendance_v2_identity_onboarding_issues g where g.organization_id=p_organization_id)
    or exists(select 1 from private.attendance_v2_identity_setup_issuers g where g.organization_id=p_organization_id)
  then return null; end if;
  perform 1 from auth.users u where u.id=auth.uid() for share;
  if not private.attendance_v2_privilege_lock_session() then return null; end if;
  at_read:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(at_read) then return null; end if;
  with selected as materialized (
    select s.case_code,s.source_id,s.source_version,s.expires_at,i.intent_id,i.review_id,r.intent_id is not null is_reviewed
    from private.attendance_v2_identity_onboarding_sources s
    left join private.attendance_v2_identity_onboarding_intents i
      on (i.organization_id,i.source_id,i.source_version,i.setup_version)=(s.organization_id,s.source_id,s.source_version,setup_pin)
      and i.recorded_at<=at_read and i.expires_at>at_read
    left join private.attendance_v2_identity_onboarding_reviews r on r.intent_id=i.intent_id
    where s.organization_id=p_organization_id and (case p_purpose
      when 'register' then s.registration_actor_id=auth.uid()
      when 'review' then s.checked_by_actor_id=auth.uid() and i.intent_id is not null and r.intent_id is null
      else false end)
      and private.attendance_v2_identity_onboarding_source_is_current(s,at_read)
    order by s.case_code limit 21
  )
  select case when pg_catalog.count(*) between 1 and 20 then pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('caseCode',case_code,'expiresAt',expires_at) ||
    case when intent_id is null then pg_catalog.jsonb_build_object('state','start','sourceId',source_id,'sourceVersion',source_version)
         else pg_catalog.jsonb_build_object('state',case when p_purpose='review' then 'review'
            when is_reviewed then 'register' else 'awaiting-review' end,'intentId',intent_id,'reviewId',review_id) end
    order by case_code) end into items from selected;
  if items is null or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  return pg_catalog.jsonb_build_object('organizationId',p_organization_id,'purpose',p_purpose,'cases',items);
end $$;

-- Only an opaque already-admitted case selection crosses the Web boundary.
create function public.prepare_attendance_v2_identity_onboarding(
  p_organization_id uuid,p_source_id uuid,p_source_version bigint
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare observed timestamptz; i uuid; r uuid; setup_pin bigint;
  origin private.attendance_v2_identity_onboarding_sources%rowtype;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.is_session_active() or p_source_id is null or p_source_version is null
  then return null; end if;
  perform 1 from public.organizations o where o.id=p_organization_id and o.deleted_at is null for update;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_organization_id for share;
  setup_pin:=private.attendance_v2_identity_onboarding_window_version(p_organization_id);
  if setup_pin is null or setup_pin not between 1 and 9007199254740991 then return null; end if;
  select s.* into origin from private.attendance_v2_identity_onboarding_sources s
    where (s.organization_id,s.source_id,s.source_version,s.registration_actor_id)=(p_organization_id,p_source_id,p_source_version,auth.uid())
    for share;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id in (origin.registration_actor_id,origin.checked_by_actor_id) order by u.id for share;
  if not private.attendance_v2_privilege_lock_session() then return null; end if;
  observed:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(observed)
    or not private.attendance_v2_identity_onboarding_source_is_current(origin,observed)
    or exists(select 1 from private.attendance_v2_identity_onboarding_issues g where g.organization_id=p_organization_id)
    or exists(select 1 from private.attendance_v2_identity_setup_issuers g where g.organization_id=p_organization_id)
    or exists(select 1 from private.attendance_v2_identity_onboarding_intents prior
      where (prior.source_id,prior.source_version,prior.setup_version)=(p_source_id,p_source_version,setup_pin))
    or not private.attendance_v2_identity_onboarding_signers_valid(p_organization_id,origin.draft,observed)
  then return null; end if;
  i:=pg_catalog.gen_random_uuid();
  r:=pg_catalog.gen_random_uuid();
  insert into private.attendance_v2_identity_onboarding_intents(intent_id,review_id,organization_id,registration_actor_id,
    registration_identity_id,registration_attestation_id,registration_version,setup_version,draft,source_id,source_version,
    source_epochs,recorded_at,expires_at)
    values(i,r,p_organization_id,origin.registration_actor_id,origin.registration_identity_id,origin.registration_attestation_id,
      origin.registration_version,setup_pin,origin.draft,origin.source_id,origin.source_version,
      private.attendance_v2_identity_onboarding_source_epochs(p_organization_id,origin.draft),observed,origin.expires_at);
  return pg_catalog.jsonb_build_object('intentId',i,'reviewId',r);
end $$;

-- Shared preflight for review/final issue. No parameters can provide actor,
-- human identity, authority version or target details. Take locks in the same
-- order across bootstrap calls; the bound proof is consumed after this check.
create function private.attendance_v2_identity_onboarding_preflight(p_org uuid,p_intent uuid,p_review uuid,p_purpose text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare i private.attendance_v2_identity_onboarding_intents%rowtype;
  r private.attendance_v2_identity_onboarding_reviews%rowtype;
  origin private.attendance_v2_identity_onboarding_sources%rowtype;
  operator_now jsonb; reviewer_now jsonb; before_op jsonb; before_review jsonb;
  v_checked_at timestamptz; actual_reviewer uuid;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.is_session_active() or p_purpose is null or p_purpose not in ('register','review')
  then return null; end if;
  select * into i from private.attendance_v2_identity_onboarding_intents v
    where (v.organization_id,v.intent_id,v.review_id)=(p_org,p_intent,p_review);
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for update;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
  if i.setup_version is distinct from private.attendance_v2_identity_onboarding_window_version(p_org)
    then return null; end if;
  select * into r from private.attendance_v2_identity_onboarding_reviews v where v.intent_id=i.intent_id;
  if p_purpose='register' then
    if auth.uid()<>i.registration_actor_id or r.review_actor_id is null then return null; end if;
    actual_reviewer:=r.review_actor_id;
  else
    if auth.uid()=i.registration_actor_id or r.review_actor_id is not null then return null; end if;
    actual_reviewer:=auth.uid();
  end if;
  perform 1 from auth.users u where u.id in (i.registration_actor_id,actual_reviewer)
    order by u.id for share;
  if not private.attendance_v2_privilege_lock_session() then return null; end if;
  v_checked_at:=pg_catalog.clock_timestamp();
  select * into origin from private.attendance_v2_identity_onboarding_sources s
    where (s.source_id,s.source_version,s.organization_id,s.draft)=(i.source_id,i.source_version,p_org,i.draft)
    and (s.registration_actor_id,s.registration_identity_id,s.registration_attestation_id,s.registration_version)
      =(i.registration_actor_id,i.registration_identity_id,i.registration_attestation_id,i.registration_version)
    and s.checked_by_actor_id=actual_reviewer and private.attendance_v2_identity_onboarding_source_is_current(s,v_checked_at);
  if not found or v_checked_at>=i.expires_at or not private.attendance_v2_privilege_session_at(v_checked_at)
    or exists(select 1 from private.attendance_v2_identity_onboarding_issues g where g.organization_id=p_org)
    or exists(select 1 from private.attendance_v2_identity_setup_issuers g where g.organization_id=p_org)
    or not private.attendance_v2_identity_onboarding_signers_valid(p_org,i.draft,v_checked_at)
    or i.source_epochs is distinct from private.attendance_v2_identity_onboarding_source_epochs(p_org,i.draft)
  then return null; end if;
  operator_now:=private.read_attendance_v2_onboarding_operator_at(p_org,i.registration_actor_id,'identity-initial','register',v_checked_at);
  reviewer_now:=private.read_attendance_v2_onboarding_operator_at(p_org,actual_reviewer,'identity-initial','review',v_checked_at);
  before_op:=pg_catalog.jsonb_build_object('operatorIdentityId',i.registration_identity_id,
    'attestationId',i.registration_attestation_id,'version',i.registration_version);
  before_review:=pg_catalog.jsonb_build_object('operatorIdentityId',r.review_identity_id,
    'attestationId',r.review_attestation_id,'version',r.review_version);
  if operator_now is null or operator_now is distinct from before_op or reviewer_now is null
    or reviewer_now is distinct from pg_catalog.jsonb_build_object('operatorIdentityId',origin.checked_by_identity_id,
      'attestationId',origin.checked_attestation_id,'version',origin.checked_attestation_version)
    or (p_purpose='register' and (reviewer_now is distinct from before_review
      or r.independent_basis_id is distinct from origin.independent_review_basis_id))
    or operator_now->>'operatorIdentityId'=reviewer_now->>'operatorIdentityId'
    or private.attendance_v2_identity_onboarding_actor_excluded(i.draft,i.registration_actor_id,
      (operator_now->>'operatorIdentityId')::uuid)
    or private.attendance_v2_identity_onboarding_actor_excluded(i.draft,actual_reviewer,
      (reviewer_now->>'operatorIdentityId')::uuid)
  then return null; end if;
  return pg_catalog.jsonb_build_object('reviewer',reviewer_now,'operator',operator_now,'at',v_checked_at,
    'independentBasisId',origin.independent_review_basis_id,'caseCode',origin.case_code);
end $$;

-- Authorized preview contains only independent receipt identifiers and dates,
-- not Auth IDs, staff IDs, shared human identities, names or document bodies.
create function public.get_attendance_v2_identity_onboarding(
  p_organization_id uuid,p_intent_id uuid,p_review_id uuid,p_purpose text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i private.attendance_v2_identity_onboarding_intents%rowtype; proof jsonb;
begin
  proof:=private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,p_purpose);
  if proof is null then return null; end if;
  select * into strict i from private.attendance_v2_identity_onboarding_intents v where v.intent_id=p_intent_id;
  return pg_catalog.jsonb_build_object('purpose',p_purpose,'organizationId',p_organization_id,
    'intentId',p_intent_id,'reviewId',p_review_id,'caseCode',proof->>'caseCode',
    'verifiedReviewBasis',case when p_purpose='review' then proof->>'independentBasisId' end,'employerBasisId',i.draft->>'employerBasisId',
    'issuerBasisId',i.draft->>'issuerBasisId','issuerValidUntil',i.draft->>'issuerValidUntil','expiresAt',i.expires_at,'operatorIdentityBasisId',i.draft->'operator'->>'identityBasisId',
    'reviewerIdentityBasisId',i.draft->'reviewer'->>'identityBasisId',
    'operatorEmploymentBasisId',i.draft->'operator'->>'employmentBasisId',
    'reviewerEmploymentBasisId',i.draft->'reviewer'->>'employmentBasisId',
    'operatorEffectiveFrom',i.draft->'operator'->>'effectiveFrom','operatorEffectiveUntil',i.draft->'operator'->>'effectiveUntil',
    'reviewerEffectiveFrom',i.draft->'reviewer'->>'effectiveFrom','reviewerEffectiveUntil',i.draft->'reviewer'->>'effectiveUntil',
    'signerIdentityBasisId',i.draft->'signer'->>'identityBasisId','signerEmploymentBasisId',i.draft->'signer'->>'employmentBasisId',
    'signerEffectiveFrom',i.draft->'signer'->>'effectiveFrom','signerEffectiveUntil',i.draft->'signer'->>'effectiveUntil');
end $$;

create function public.review_attendance_v2_identity_onboarding(
  p_organization_id uuid,p_intent_id uuid,p_review_id uuid,p_independent_basis_id uuid,p_reauth_token text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare proof jsonb; i private.attendance_v2_identity_onboarding_intents%rowtype;
begin
  if p_independent_basis_id is null then return false; end if;
  proof:=private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,'review');
  if proof is null then return false; end if;
  select * into strict i from private.attendance_v2_identity_onboarding_intents v where v.intent_id=p_intent_id;
  if p_independent_basis_id is distinct from (proof->>'independentBasisId')::uuid
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_identity_onboarding_review',
      p_organization_id,p_intent_id,null,p_review_id,p_reauth_token)
  then return false; end if;
  proof:=private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,'review');
  if proof is null then raise check_violation using message='identity onboarding unavailable'; end if;
  insert into private.attendance_v2_identity_onboarding_reviews(intent_id,review_actor_id,review_identity_id,review_attestation_id,
    review_version,reviewed_at,independent_basis_id)
    values(p_intent_id,auth.uid(),(proof->'reviewer'->>'operatorIdentityId')::uuid,
      (proof->'reviewer'->>'attestationId')::uuid,(proof->'reviewer'->>'version')::bigint,
      (proof->>'at')::timestamptz,p_independent_basis_id);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values (p_organization_id,auth.uid(),'attendance_v2.identity_onboarding.review','attendance_v2_identity_onboarding',
      p_intent_id::text,auth.jwt()->>'session_id',p_review_id::text,'success');
  return true;
end $$;

create function public.register_attendance_v2_identity_onboarding(
  p_organization_id uuid,p_intent_id uuid,p_review_id uuid,p_reauth_token text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare i private.attendance_v2_identity_onboarding_intents%rowtype;
  r private.attendance_v2_identity_onboarding_reviews%rowtype;
  proof jsonb; at_issue timestamptz; on_day date; finish_day date; n jsonb;
  employer uuid; signer uuid; person uuid; identity_approver uuid; cur_staff uuid; employment uuid; cur_account bigint; cur_assignment bigint;
  actor_ids uuid[]:='{}'; staff_ids uuid[]:='{}'; account_versions bigint[]:='{}'; assignment_versions bigint[]:='{}';
  designation uuid;
begin
  if private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,'register') is null
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_identity_onboarding_register',
      p_organization_id,p_intent_id,null,p_review_id,p_reauth_token)
  then return false; end if;
  proof:=private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,'register');
  if proof is null then raise check_violation using message='identity onboarding unavailable'; end if;
  select * into strict i from private.attendance_v2_identity_onboarding_intents where intent_id=p_intent_id;
  select * into strict r from private.attendance_v2_identity_onboarding_reviews where intent_id=p_intent_id;
  at_issue:=(proof->>'at')::timestamptz;
  on_day:=(at_issue at time zone 'Asia/Tokyo')::date;
  finish_day:=(i.draft->>'issuerValidUntil')::date;
  if finish_day<=on_day then raise check_violation using message='identity onboarding unavailable'; end if;
  signer:=(i.draft->>'employerSignerActorId')::uuid;
  employer:=pg_catalog.gen_random_uuid();
  -- Same externally approved employer source can never silently seed a
  -- second workspace/employer. A future approved linking operation is separate.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(i.draft->>'employerBasisId',207));
  proof:=private.attendance_v2_identity_onboarding_preflight(p_organization_id,p_intent_id,p_review_id,'register');
  if proof is null or ((proof->>'at')::timestamptz at time zone 'Asia/Tokyo')::date is distinct from on_day
    or exists(select 1 from private.attendance_v2_identity_employers e where e.approval_basis_id=(i.draft->>'employerBasisId')::uuid)
  then raise check_violation using message='identity onboarding unavailable'; end if;
  at_issue:=(proof->>'at')::timestamptz;
  insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
    values(employer,i.recorded_at,r.reviewed_at,signer,(i.draft->>'employerBasisId')::uuid);
  insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,state,effective_from,
    registered_at,approved_at,approved_by,approval_basis_id)
    values('employer',employer,employer,'approved',on_day,i.recorded_at,at_issue,signer,(i.draft->>'employerBasisId')::uuid);
  for n in select i.draft->'operator' union all select i.draft->'reviewer' union all select i.draft->'signer' loop
    person:=(n->>'humanIdentityId')::uuid;
    -- The signer does not approve their own identity/assignment. Their
    -- separately admitted source is attested by the distinct human checker.
    identity_approver:=case when (n->>'actorId')::uuid=signer then r.review_actor_id else signer end;
    cur_staff:=pg_catalog.gen_random_uuid();
    employment:=pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values(person,i.recorded_at,r.reviewed_at,identity_approver,(n->>'identityBasisId')::uuid);
    insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values(cur_staff,employer,person,i.recorded_at,r.reviewed_at,identity_approver,(n->>'identityBasisId')::uuid);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,
      effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values('staff',cur_staff,employer,cur_staff,'approved',(n->>'effectiveFrom')::date,null,
        i.recorded_at,at_issue,identity_approver,(n->>'identityBasisId')::uuid),
      ('employment',employment,employer,cur_staff,'approved',(n->>'effectiveFrom')::date,(n->>'effectiveUntil')::date,
        i.recorded_at,at_issue,identity_approver,(n->>'employmentBasisId')::uuid);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
      employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values('assignment',pg_catalog.gen_random_uuid(),employer,cur_staff,p_organization_id,(n->>'legacyStaffId')::uuid,
        employment,'approved',(n->>'effectiveFrom')::date,(n->>'effectiveUntil')::date,
        i.recorded_at,at_issue,identity_approver,(n->>'employmentBasisId')::uuid) returning version into cur_assignment;
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
      registered_at,approved_at,approved_by,approval_basis_id)
      values('account',pg_catalog.gen_random_uuid(),employer,cur_staff,(n->>'actorId')::uuid,'approved',on_day,
        i.recorded_at,at_issue,identity_approver,(n->>'identityBasisId')::uuid) returning version into cur_account;
    actor_ids:=pg_catalog.array_append(actor_ids,(n->>'actorId')::uuid);
    staff_ids:=pg_catalog.array_append(staff_ids,cur_staff);
    account_versions:=pg_catalog.array_append(account_versions,cur_account);
    assignment_versions:=pg_catalog.array_append(assignment_versions,cur_assignment);
  end loop;
  designation:=pg_catalog.gen_random_uuid();
  insert into private.attendance_v2_identity_setup_issuers(designation_id,organization_id,employer_id,
    operator_actor_id,operator_staff_id,operator_assignment_version,operator_account_version,operator_authority_version,
    reviewer_actor_id,reviewer_staff_id,reviewer_assignment_version,reviewer_account_version,reviewer_authority_version,
    authority_basis_id,recorded_at,valid_from,valid_until)
    values(designation,p_organization_id,employer,actor_ids[1],staff_ids[1],assignment_versions[1],account_versions[1],1,
      actor_ids[2],staff_ids[2],assignment_versions[2],account_versions[2],1,(i.draft->>'issuerBasisId')::uuid,at_issue,on_day,finish_day);
  insert into private.attendance_v2_identity_onboarding_issues(intent_id,organization_id,employer_id,designation_id,registered_at)
    values(p_intent_id,p_organization_id,employer,designation,at_issue);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.identity_onboarding.register','attendance_v2_identity_onboarding',
      p_intent_id::text,auth.jwt()->>'session_id',p_review_id::text,'success');
  return true;
end $$;

-- Narrow #510 handoff: authenticity and current protected evidence only.
-- This is not the signer's identity resolver, a role or a business grant.
create function private.read_attendance_v2_identity_onboarding_issuer_at(
  p_org uuid,p_employer uuid,p_at timestamptz
)
returns jsonb language sql stable security invoker set search_path='' as $$
  select pg_catalog.jsonb_build_object('employerSignerActorId',i.draft->>'employerSignerActorId',
    'employerSignerHumanIdentityId',s.source_issuer_identity_id,'sourceId',s.source_id,
    'sourceVersion',s.source_version,'sourceExpiresAt',s.expires_at)
  from private.attendance_v2_identity_onboarding_issues g
  join private.attendance_v2_identity_onboarding_intents i on i.intent_id=g.intent_id and i.organization_id=g.organization_id
  join private.attendance_v2_identity_onboarding_reviews r on r.intent_id=g.intent_id
  join private.attendance_v2_identity_onboarding_sources s
    on (s.source_id,s.source_version,s.organization_id,s.draft)=(i.source_id,i.source_version,g.organization_id,i.draft)
  where (g.organization_id,g.employer_id)=(p_org,p_employer) and g.registered_at<=p_at
    and (r.review_actor_id,r.review_identity_id,r.review_attestation_id,r.review_version,r.independent_basis_id)
      =(s.checked_by_actor_id,s.checked_by_identity_id,s.checked_attestation_id,s.checked_attestation_version,s.independent_review_basis_id)
    and s.checked_at<=p_at and p_at<s.expires_at
    and not exists(select 1 from private.attendance_v2_identity_onboarding_source_withdrawals w where w.source_id=s.source_id)
    and private.read_attendance_v2_onboarding_operator_at(p_org,r.review_actor_id,'identity-initial','review',p_at)
      =pg_catalog.jsonb_build_object('operatorIdentityId',r.review_identity_id,'attestationId',r.review_attestation_id,'version',r.review_version)
$$;

revoke all on function private.register_attendance_v2_identity_onboarding_source(uuid,jsonb,uuid,text,uuid,uuid,text,uuid,timestamptz),
  private.withdraw_attendance_v2_identity_onboarding_source(uuid,uuid,uuid),
  private.read_attendance_v2_identity_onboarding_issuer_at(uuid,uuid,timestamptz),
  private.attendance_v2_identity_onboarding_draft_valid(jsonb),
  private.attendance_v2_identity_onboarding_signers_valid(uuid,jsonb,timestamptz),
  private.attendance_v2_identity_onboarding_actor_excluded(jsonb,uuid,uuid),
  private.attendance_v2_identity_onboarding_source_epochs(uuid,jsonb),
  private.attendance_v2_identity_onboarding_preflight(uuid,uuid,uuid,text),
  private.attendance_v2_identity_onboarding_window_version(uuid),
  private.attendance_v2_identity_onboarding_source_is_current(private.attendance_v2_identity_onboarding_sources,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
revoke all on function public.prepare_attendance_v2_identity_onboarding(uuid,uuid,bigint),
  public.list_attendance_v2_identity_onboarding(uuid,text),
  public.get_attendance_v2_identity_onboarding(uuid,uuid,uuid,text),
  public.review_attendance_v2_identity_onboarding(uuid,uuid,uuid,uuid,text),
  public.register_attendance_v2_identity_onboarding(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.prepare_attendance_v2_identity_onboarding(uuid,uuid,bigint),
  public.list_attendance_v2_identity_onboarding(uuid,text),
  public.get_attendance_v2_identity_onboarding(uuid,uuid,uuid,text),
  public.review_attendance_v2_identity_onboarding(uuid,uuid,uuid,uuid,text),
  public.register_attendance_v2_identity_onboarding(uuid,uuid,uuid,text) to authenticated;
