-- Reconstructed 218; not interchangeable with the previous lost artifact.
-- Only private maintenance can admit/retract evidence. Existing app and
-- service roles cannot author canonical identities or evidence.
create table private.attendance_v2_additional_identity_sources (
  source_id uuid primary key default pg_catalog.gen_random_uuid(),
  source_version bigint not null unique default pg_catalog.nextval('private.attendance_v2_identity_version'::regclass),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  designation_id uuid not null,
  responsible_version bigint not null references private.attendance_v2_privilege_events(version),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  legal_actor_id uuid not null, target_actor_id uuid not null, legacy_staff_id uuid not null,
  human_ref uuid not null, identity_evidence_id uuid not null, employment_evidence_id uuid not null,
  custody_basis_id uuid not null, fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  effective_from date not null check (pg_catalog.isfinite(effective_from)),
  effective_until date not null check (pg_catalog.isfinite(effective_until) and effective_until>effective_from),
  prior_person_id uuid references private.attendance_v2_identity_people(person_id),
  prior_account_version bigint references private.attendance_v2_identity_revisions(version),
  prior_employment_version bigint references private.attendance_v2_identity_revisions(version),
  prior_assignment_version bigint references private.attendance_v2_identity_revisions(version),
  authority_proof jsonb not null, recorded_by_role name not null,
  recorded_at timestamptz not null check (pg_catalog.isfinite(recorded_at)),
  expires_at timestamptz not null check (pg_catalog.isfinite(expires_at) and expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
  foreign key (designation_id,organization_id,employer_id)
    references private.attendance_v2_identity_setup_issuers(designation_id,organization_id,employer_id),
  check (identity_evidence_id<>employment_evidence_id and custody_basis_id not in (identity_evidence_id,employment_evidence_id)),
  check (pg_catalog.num_nonnulls(prior_person_id,prior_account_version,prior_employment_version,prior_assignment_version) in (0,4))
);
create table private.attendance_v2_additional_identity_source_keys (
  evidence_id uuid primary key,
  source_id uuid not null references private.attendance_v2_additional_identity_sources(source_id),
  purpose text not null check (purpose in ('identity','employment','custody')), unique (source_id,purpose)
);
create table private.attendance_v2_additional_identity_source_withdrawals (
  source_id uuid primary key references private.attendance_v2_additional_identity_sources(source_id),
  basis_id uuid not null unique, recorded_by_role name not null, withdrawn_at timestamptz not null
);
create table private.attendance_v2_additional_identity_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  source_id uuid not null unique references private.attendance_v2_additional_identity_sources(source_id),
  office_binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  signer_staff_id uuid not null references private.attendance_v2_identity_staff(staff_id),
  signer_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  signer_authority_version bigint not null,
  signer_incident_version bigint references private.attendance_v2_identity_incidents(version),
  signer_assignment_version bigint not null references private.attendance_v2_identity_revisions(version),
  sign_action_id uuid not null unique default pg_catalog.gen_random_uuid(),
  review_action_id uuid not null unique default pg_catalog.gen_random_uuid(),
  prepared_at timestamptz not null,
  check (sign_action_id<>review_action_id and case_id not in (sign_action_id,review_action_id))
);
create table private.attendance_v2_additional_identity_confirmations (
  case_id uuid not null references private.attendance_v2_additional_identity_cases(case_id),
  stage text not null check (stage in ('sign','review')),
  action_id uuid not null unique, actor_id uuid not null, confirmed_at timestamptz not null,
  primary key (case_id,stage)
);
create table private.attendance_v2_additional_identity_legacy_links (
  human_ref uuid primary key,
  canonical_person_id uuid not null unique references private.attendance_v2_identity_people(person_id),
  case_id uuid not null unique references private.attendance_v2_additional_identity_cases(case_id)
);
create table private.attendance_v2_additional_identity_claims (
  human_ref uuid primary key,
  canonical_person_id uuid not null unique references private.attendance_v2_identity_people(person_id),
  case_id uuid not null unique references private.attendance_v2_additional_identity_cases(case_id),
  account_version bigint not null unique references private.attendance_v2_identity_revisions(version)
);

do $$
declare name text;
begin
  foreach name in array array['sources','source_keys','source_withdrawals','cases','confirmations','legacy_links','claims'] loop
    name:='attendance_v2_additional_identity_'||name;
    execute pg_catalog.format('alter table private.%I enable row level security',name);
    execute pg_catalog.format('alter table private.%I force row level security',name);
    execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',name);
    execute pg_catalog.format('create trigger immutable_additional_identity before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',name);
  end loop;
end
$$;

-- The #208 published management scope is the actual authority, not a legacy
-- role or any #201 event merely mentioning the organization.
create function private.attendance_v2_additional_identity_responsible(
  p_org uuid,p_employer uuid,p_office uuid,p_version bigint,p_operator uuid,p_legal uuid,p_proof jsonb,p_at timestamptz
) returns private.attendance_v2_privilege_events
language sql stable security invoker set search_path='' as $$
  select r.* from private.attendance_v2_privilege_current_event(p_version,p_at) r
  join private.attendance_v2_privilege_bootstrap_registrations z
    on (z.decision_id,z.binding_version)=(r.decision_id,r.binding_version)
  join private.attendance_v2_privilege_bootstrap_confirmations k on k.case_id=z.case_id
  join private.attendance_v2_privilege_bootstrap_cases c on c.case_id=z.case_id
  join private.attendance_v2_privilege_bindings b on b.version=r.binding_version
  where (r.organization_id,r.employer_id,r.kind,r.holder_actor_id)=(p_org,p_employer,'responsible',p_operator)
    and (c.organization_id,c.employer_id,c.office_id,c.legal_actor_id,c.target_actor_id,c.target_staff_id)
      =(p_org,p_employer,p_office,p_legal,p_operator,r.holder_staff_id)
    and (c.issuer_source_id::text,c.issuer_source_version::text,c.legal_person_id::text)
      =(p_proof->>'sourceId',p_proof->>'sourceVersion',p_proof->>'employerSignerHumanIdentityId')
    and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,p_employer,p_office,'office-settings')
    and private.attendance_v2_privilege_binding_is_current(b.version,p_at);
$$;

-- Canonical #207 identity used the confirmed source's stable key itself.
-- Older opaque #205 random keys require independent legacy reconciliation.
create function private.attendance_v2_additional_identity_native_key(p_person uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from private.attendance_v2_identity_people p
    join private.attendance_v2_identity_staff st on st.person_id=p.person_id
    join private.attendance_v2_identity_onboarding_issues o on o.employer_id=st.employer_id
    join private.attendance_v2_identity_onboarding_intents i on i.intent_id=o.intent_id
    join private.attendance_v2_identity_onboarding_sources s
      on (s.source_id,s.source_version,s.organization_id,s.draft)=(i.source_id,i.source_version,o.organization_id,i.draft)
    cross join lateral (values(i.draft->'operator'),(i.draft->'reviewer'),(i.draft->'signer')) n(item)
    where p.person_id=p_person and n.item->>'humanIdentityId'=p.person_id::text
      and n.item->>'identityBasisId'=p.approval_basis_id::text
  );
$$;

create function private.attendance_v2_additional_identity_target_at(
  s private.attendance_v2_additional_identity_sources,p_at timestamptz,p_inflight bigint
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  st uuid; a private.attendance_v2_identity_revisions%rowtype;
  e private.attendance_v2_identity_revisions%rowtype; b private.attendance_v2_identity_revisions%rowtype;
  pin jsonb; issued_person uuid; issued_contract uuid;
begin
  if not exists(select 1 from public.staffs v where (v.id,v.organization_id,v.user_id)
      =(s.legacy_staff_id,s.organization_id,s.target_actor_id) and v.deleted_at is null and v.archived_at is null)
    or exists(select 1 from private.attendance_v2_additional_identity_legacy_links l where
      (l.human_ref=s.human_ref and l.canonical_person_id is distinct from s.prior_person_id)
      or (l.canonical_person_id=s.prior_person_id and l.human_ref<>s.human_ref))
    or exists(select 1 from private.attendance_v2_additional_identity_claims c where
      (c.human_ref=s.human_ref and c.canonical_person_id is distinct from s.prior_person_id)
      or (c.canonical_person_id=s.prior_person_id and c.human_ref<>s.human_ref))
  then return false; end if;
  if s.prior_person_id is not null then
    if p_inflight is not null
      or (private.attendance_v2_additional_identity_native_key(s.prior_person_id) and s.human_ref<>s.prior_person_id)
      or exists(select 1 from private.attendance_v2_identity_people p where p.person_id=s.human_ref and p.person_id<>s.prior_person_id)
    then return false; end if;
    select q.staff_id into st from private.attendance_v2_identity_staff q
      where (q.employer_id,q.person_id)=(s.employer_id,s.prior_person_id);
    if st is null then return false; end if;
    pin:=private.resolve_attendance_v2_identity_person_at(s.employer_id,st,s.target_actor_id,p_at);
    if (pin->>'personId',pin->>'accountVersion') is distinct from (s.prior_person_id::text,s.prior_account_version::text)
      then return false; end if;
    select * into a from private.attendance_v2_identity_live_revisions(s.employer_id,st,p_at) r
      where (r.kind,r.version,r.actor_id)=('account',s.prior_account_version,s.target_actor_id);
    select * into b from private.attendance_v2_identity_live_revisions(s.employer_id,st,p_at) r
      where (r.kind,r.version,r.organization_id,r.legacy_staff_id)=('assignment',s.prior_assignment_version,s.organization_id,s.legacy_staff_id);
    select * into e from private.attendance_v2_identity_live_revisions(s.employer_id,st,p_at) r
      where (r.kind,r.version,r.entity_id)=('employment',s.prior_employment_version,b.employment_contract_id);
    return a.version is not null and b.version is not null and e.version is not null
      and greatest(a.effective_from,b.effective_from,e.effective_from)<=s.effective_from
      and not ((least(a.effective_until,b.effective_until,e.effective_until)<s.effective_until) is true)
      and private.attendance_v2_identity_setup_active_assignment(s.employer_id,st,s.organization_id,b.version,p_at)
      and not exists(select 1 from private.attendance_v2_identity_live_revisions(s.employer_id,st,p_at) r
        where r.kind='employment' and r.version<>e.version and r.effective_from<s.effective_until
          and (r.effective_until is null or r.effective_until>s.effective_from));
  end if;

  -- Until older opaque people are reconciled, a different incoming ID alone
  -- is not evidence of a different human. Check global authoritative history.
  if exists(select 1 from private.attendance_v2_identity_people p
    where p.person_id is distinct from case when p_inflight is not null then s.human_ref end
      and (p.person_id=s.human_ref or (
        not private.attendance_v2_additional_identity_native_key(p.person_id)
        and not exists(select 1 from private.attendance_v2_additional_identity_claims c where c.canonical_person_id=p.person_id)
        and not exists(select 1 from private.attendance_v2_additional_identity_legacy_links l where l.canonical_person_id=p.person_id))))
  then return false; end if;
  if p_inflight is not null then
    select q.person_id,r.staff_id into issued_person,st
    from private.attendance_v2_identity_revisions r
    join private.attendance_v2_identity_staff q on (q.employer_id,q.staff_id)=(r.employer_id,r.staff_id)
    join private.attendance_v2_identity_people p on p.person_id=q.person_id
    where (r.version,r.kind,r.employer_id,r.actor_id,r.approval_basis_id,r.effective_from)
      =(p_inflight,'account',s.employer_id,s.target_actor_id,s.identity_evidence_id,s.effective_from)
      and p.approval_basis_id=s.identity_evidence_id;
    if issued_person is distinct from s.human_ref then return false; end if;
    select r.entity_id into issued_contract from private.attendance_v2_identity_revisions r
    where (r.kind,r.employer_id,r.staff_id,r.approval_basis_id,r.effective_from,r.effective_until)
      =('employment',s.employer_id,st,s.employment_evidence_id,s.effective_from,s.effective_until);
    if issued_contract is null or not exists(select 1 from private.attendance_v2_identity_revisions r
      where (r.kind,r.employer_id,r.staff_id,r.organization_id,r.legacy_staff_id,r.employment_contract_id,r.approval_basis_id,r.effective_from,r.effective_until)
        =('assignment',s.employer_id,st,s.organization_id,s.legacy_staff_id,issued_contract,s.employment_evidence_id,s.effective_from,s.effective_until))
    then return false; end if;
  end if;
  return not exists(select 1 from private.attendance_v2_identity_revisions r
    where ((r.kind,r.organization_id,r.legacy_staff_id)=('assignment',s.organization_id,s.legacy_staff_id)
          or (r.kind,r.employer_id,r.actor_id)=('account',s.employer_id,s.target_actor_id))
      and r.staff_id is distinct from st);
end $$;
-- All callers must use READ COMMITTED, take the same employer/key/session
-- locks, then evaluate a new clock. Custody is never a browser actor lane.
create function private.attendance_v2_additional_identity_current(
  p_org uuid,p_source uuid,p_stage text,p_case uuid default null,p_inflight bigint default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  s private.attendance_v2_additional_identity_sources%rowtype;
  d private.attendance_v2_identity_setup_issuers%rowtype;
  v private.attendance_v2_additional_identity_cases%rowtype;
  r private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  actors uuid[]; checker uuid; t timestamptz; today date; n integer;
  proof jsonb; legal jsonb; op jsonb; rev jsonb; signer_staff uuid; signer_assignment bigint;
begin
  if p_stage is null or p_stage not in ('custody','sign','review','apply')
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or (p_inflight is not null and (p_stage<>'apply' or p_case is null))
    or (p_stage<>'custody' and (auth.uid() is null or auth.role() is distinct from 'authenticated'
      or auth.jwt()->>'client_id' is not null)) then return null; end if;
  select * into s from private.attendance_v2_additional_identity_sources q
    where (q.organization_id,q.source_id)=(p_org,p_source);
  if not found then return null; end if;
  select * into d from private.attendance_v2_identity_setup_issuers q where q.designation_id=s.designation_id;
  if not found or (p_stage<>'custody' and auth.uid() is distinct from
    case p_stage when 'sign' then s.legal_actor_id when 'review' then d.reviewer_actor_id else d.operator_actor_id end)
  then return null; end if;
  if p_case is not null then
    select * into v from private.attendance_v2_additional_identity_cases q where (q.source_id,q.case_id)=(p_source,p_case);
    if not found then return null; end if;
  end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=s.employer_id for no key update;
  if not found then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(s.human_ref::text,21801));
  perform 1 from private.attendance_v2_office_controls x
    where (x.organization_id,x.mode,x.state_version)=(p_org,'formal',s.mode_version) for share;
  if not found or (p_stage<>'custody' and not private.attendance_v2_privilege_lock_session()) then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select q.checked_by_actor_id into checker from private.attendance_v2_identity_onboarding_sources q
    where (q.organization_id,q.source_id::text,q.source_version::text)
      =(p_org,s.authority_proof->>'sourceId',s.authority_proof->>'sourceVersion') for share;
  if checker is null or checker=s.target_actor_id then return null; end if;
  actors:=array[d.operator_actor_id,d.reviewer_actor_id,s.legal_actor_id,s.target_actor_id];
  if (select pg_catalog.count(distinct id) from pg_catalog.unnest(actors) id)<>4 then return null; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=any(actors)
    order by m.user_id for share;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;
  -- Pin the current Web actor's explicitly selected workspace through the
  -- transaction, rather than trusting a stale selection from the frontend.
  perform 1 from public.profiles p where p.id=any(actors) and p.deleted_at is null
    and (p_stage='custody' or p.id<>auth.uid() or p.last_organization_id=p_org)
    order by p.id for share;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;
  perform 1 from auth.users u where u.id=any(actors) or u.id=checker order by u.id for share;
  perform 1 from public.staffs st where st.organization_id=p_org and st.deleted_at is null and st.archived_at is null
    and ((st.id,st.user_id)=(s.legacy_staff_id,s.target_actor_id) or st.user_id=s.legal_actor_id
      or exists(select 1 from private.attendance_v2_identity_revisions a
        where (a.kind,a.organization_id,a.legacy_staff_id)=('assignment',p_org,st.id)
          and ((a.version,st.user_id)=(d.operator_assignment_version,d.operator_actor_id)
            or (a.version,st.user_id)=(d.reviewer_assignment_version,d.reviewer_actor_id))))
    order by st.id for no key update;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;

  t:=pg_catalog.clock_timestamp(); today:=(t at time zone 'Asia/Tokyo')::date;
  if (p_stage<>'custody' and not private.attendance_v2_privilege_session_at(t))
    or (select pg_catalog.count(*) from auth.users u where u.id=any(actors)
       and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t))<>4
    or t<s.recorded_at or t>=s.expires_at or today<>(s.recorded_at at time zone 'Asia/Tokyo')::date
    or today<d.valid_from or today>=d.valid_until or s.effective_from<today
    or exists(select 1 from private.attendance_v2_identity_setup_retractions x where x.designation_id=d.designation_id)
    or exists(select 1 from private.attendance_v2_additional_identity_source_withdrawals x where x.source_id=p_source)
    or (select pg_catalog.count(*) from private.attendance_v2_additional_identity_source_keys q
         where q.source_id=p_source and (q.evidence_id,q.purpose) in ((s.identity_evidence_id,'identity'),
           (s.employment_evidence_id,'employment'),(s.custody_basis_id,'custody')))<>3
    or not exists(select 1 from private.attendance_v2_identity_onboarding_issues x
      where (x.organization_id,x.employer_id,x.designation_id)=(p_org,s.employer_id,d.designation_id) and x.registered_at<=t)
    or not private.attendance_v2_additional_identity_target_at(s,t,p_inflight)
  then return null; end if;
  proof:=private.read_attendance_v2_identity_onboarding_issuer_at(p_org,s.employer_id,t);
  if proof is distinct from s.authority_proof or proof->>'employerSignerActorId' is distinct from s.legal_actor_id::text
    then return null; end if;
  select st.staff_id into signer_staff from private.attendance_v2_identity_staff st
    where (st.employer_id,st.person_id::text)=(s.employer_id,proof->>'employerSignerHumanIdentityId');
  if signer_staff is null then return null; end if;
  legal:=private.resolve_attendance_v2_identity_person_at(s.employer_id,signer_staff,s.legal_actor_id,t);
  signer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,s.employer_id,signer_staff,s.legal_actor_id,t,false);
  op:=private.resolve_attendance_v2_identity_person_at(s.employer_id,d.operator_staff_id,d.operator_actor_id,t);
  rev:=private.resolve_attendance_v2_identity_person_at(s.employer_id,d.reviewer_staff_id,d.reviewer_actor_id,t);
  if signer_assignment is null or legal is null or op is null or rev is null
    or (legal->>'personId') is distinct from (proof->>'employerSignerHumanIdentityId')
    or legal->>'personId' in (op->>'personId',rev->>'personId',s.human_ref::text,s.prior_person_id::text)
    or op->>'personId' in (rev->>'personId',s.human_ref::text,s.prior_person_id::text)
    or rev->>'personId' in (s.human_ref::text,s.prior_person_id::text)
    or not private.attendance_v2_privilege_actor_is_current(s.employer_id,d.operator_staff_id,d.operator_actor_id,
      (op->>'personId')::uuid,d.operator_account_version,d.operator_authority_version,d.operator_incident_version,t)
    or not private.attendance_v2_privilege_actor_is_current(s.employer_id,d.reviewer_staff_id,d.reviewer_actor_id,
      (rev->>'personId')::uuid,d.reviewer_account_version,d.reviewer_authority_version,d.reviewer_incident_version,t)
    or not private.attendance_v2_identity_setup_active_assignment(s.employer_id,d.operator_staff_id,p_org,d.operator_assignment_version,t)
    or not private.attendance_v2_identity_setup_active_assignment(s.employer_id,d.reviewer_staff_id,p_org,d.reviewer_assignment_version,t)
  then return null; end if;
  if p_case is not null and (v.signer_staff_id,v.signer_account_version,v.signer_authority_version,v.signer_incident_version,v.signer_assignment_version)
    is distinct from (signer_staff,(legal->>'accountVersion')::bigint,(legal->>'actorAuthorityVersion')::bigint,
      (legal->>'incidentVersion')::bigint,signer_assignment) then return null; end if;
  r:=private.attendance_v2_additional_identity_responsible(p_org,s.employer_id,s.office_id,s.responsible_version,
    d.operator_actor_id,s.legal_actor_id,proof,t);
  if r.version is null or (p_case is not null and r.binding_version is distinct from v.office_binding_version)
    or not private.attendance_v2_privilege_actor_is_current(r.employer_id,r.holder_staff_id,r.holder_actor_id,
      r.holder_person_id,r.holder_account_version,r.holder_authority_version,r.holder_incident_version,t)
    or s.effective_from<r.scope_from or s.effective_until>least(r.scope_until,r.valid_until)
  then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings q where q.version=r.binding_version;
  if not found or s.effective_from<b.valid_from or s.effective_until>b.valid_until
    or (select pg_catalog.count(*) from private.attendance_v2_identity_live_revisions(s.employer_id,null,t) e
      where e.kind='employer' and e.effective_from<=s.effective_from
        and (e.effective_until is null or s.effective_until<=e.effective_until))<>1
  then return null; end if;
  return pg_catalog.jsonb_build_object('officeBindingVersion',b.version,'legal',legal,'signerStaff',signer_staff,
    'signerAssignmentVersion',signer_assignment,'operatorActor',d.operator_actor_id,'reviewerActor',d.reviewer_actor_id);
end $$;

create function private.register_attendance_v2_additional_identity_source(
  p_org uuid,p_employer uuid,p_office uuid,p_designation uuid,p_responsible bigint,p_mode bigint,
  p_legacy_staff uuid,p_target_actor uuid,p_human_ref uuid,p_identity_evidence uuid,p_employment_evidence uuid,
  p_custody_basis uuid,p_fingerprint text,p_from date,p_until date,p_expires timestamptz,
  p_prior_person uuid,p_prior_account bigint,p_prior_employment bigint,p_prior_assignment bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz; proof jsonb; sid uuid; ver bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=p_employer for no key update;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  proof:=private.read_attendance_v2_identity_onboarding_issuer_at(p_org,p_employer,t);
  if proof is null or p_expires is null or not pg_catalog.isfinite(p_expires)
    or p_expires>least(t+interval '30 minutes',(proof->>'sourceExpiresAt')::timestamptz) or p_expires<=t then return null; end if;
  insert into private.attendance_v2_additional_identity_sources(organization_id,employer_id,office_id,designation_id,
    responsible_version,mode_version,legal_actor_id,target_actor_id,legacy_staff_id,human_ref,
    identity_evidence_id,employment_evidence_id,custody_basis_id,fingerprint,effective_from,effective_until,
    prior_person_id,prior_account_version,prior_employment_version,prior_assignment_version,authority_proof,recorded_by_role,recorded_at,expires_at)
  values(p_org,p_employer,p_office,p_designation,p_responsible,p_mode,(proof->>'employerSignerActorId')::uuid,
    p_target_actor,p_legacy_staff,p_human_ref,p_identity_evidence,p_employment_evidence,p_custody_basis,p_fingerprint,p_from,p_until,
    p_prior_person,p_prior_account,p_prior_employment,p_prior_assignment,proof,session_user,t,p_expires)
  returning source_id,source_version into sid,ver;
  insert into private.attendance_v2_additional_identity_source_keys(evidence_id,source_id,purpose)
    select k.evidence_id,sid,k.purpose from (values(p_identity_evidence,'identity'),(p_employment_evidence,'employment'),
      (p_custody_basis,'custody')) k(evidence_id,purpose) order by k.evidence_id;
  if private.attendance_v2_additional_identity_current(p_org,sid,'custody') is null then raise check_violation; end if;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.identity.additional.source.admit','attendance_v2_identity_setup',sid::text,sid::text,
      'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user));
  if private.attendance_v2_additional_identity_current(p_org,sid,'custody') is null then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('sourceId',sid,'sourceVersion',ver);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_additional_identity_source(p_org uuid,p_source uuid,p_version bigint,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_additional_identity_sources%rowtype;
begin
  if p_basis is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false; end if;
  select * into s from private.attendance_v2_additional_identity_sources q
    where (q.organization_id,q.source_id,q.source_version)=(p_org,p_source,p_version);
  if not found or p_basis in (s.identity_evidence_id,s.employment_evidence_id,s.custody_basis_id) then return false; end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=s.employer_id for no key update;
  if not found or exists(select 1 from private.attendance_v2_additional_identity_cases c
      join private.attendance_v2_identity_setup_consumptions k on k.decision_id=c.case_id where c.source_id=p_source)
    or exists(select 1 from private.attendance_v2_additional_identity_cases c
      join private.attendance_v2_additional_identity_confirmations f on (f.case_id,f.stage)=(c.case_id,'review')
      where c.source_id=p_source and s.prior_person_id is not null)
  then return false; end if;
  insert into private.attendance_v2_additional_identity_source_withdrawals(source_id,basis_id,recorded_by_role,withdrawn_at)
    values(p_source,p_basis,session_user,pg_catalog.clock_timestamp()) on conflict (source_id) do nothing;
  if not found then return false; end if;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.identity.additional.source.withdraw','attendance_v2_identity_setup',p_source::text,p_source::text,
      'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user));
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;
-- Only the legitimate legal signer can prepare the immutable protected
-- source. Ordinary Web receives no source document or canonical personal ID.
create function public.prepare_attendance_v2_additional_identity_case(p_organization_id uuid,p_source_id uuid,p_source_version bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.attendance_v2_additional_identity_sources%rowtype;
  c private.attendance_v2_additional_identity_cases%rowtype; pin jsonb;
begin
  select * into s from private.attendance_v2_additional_identity_sources q
    where (q.organization_id,q.source_id,q.source_version,q.legal_actor_id)
      =(p_organization_id,p_source_id,p_source_version,auth.uid());
  if not found then return null; end if;
  pin:=private.attendance_v2_additional_identity_current(p_organization_id,p_source_id,'sign');
  if pin is null then return null; end if;
  select * into c from private.attendance_v2_additional_identity_cases q where q.source_id=s.source_id;
  if found then
    if private.attendance_v2_additional_identity_current(p_organization_id,p_source_id,'sign',c.case_id) is null then return null; end if;
  else
    insert into private.attendance_v2_additional_identity_cases(source_id,office_binding_version,signer_staff_id,signer_account_version,
      signer_authority_version,signer_incident_version,signer_assignment_version,prepared_at)
    values(s.source_id,(pin->>'officeBindingVersion')::bigint,(pin->>'signerStaff')::uuid,(pin->'legal'->>'accountVersion')::bigint,
      (pin->'legal'->>'actorAuthorityVersion')::bigint,(pin->'legal'->>'incidentVersion')::bigint,
      (pin->>'signerAssignmentVersion')::bigint,pg_catalog.clock_timestamp())
    returning * into c;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.identity.additional.intake','attendance_v2_identity_setup',
      c.case_id::text,auth.jwt()->>'session_id','success');
    if private.attendance_v2_additional_identity_current(p_organization_id,p_source_id,'sign',c.case_id) is null then raise check_violation; end if;
  end if;
  return pg_catalog.jsonb_build_object('caseId',c.case_id,'signDecisionId',c.sign_action_id,
    'reviewDecisionId',c.review_action_id,'modeVersion',s.mode_version,
    'operation',case when s.prior_person_id is null then 'register' else 'reuse' end);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_additional_identity_case(p_organization_id uuid,p_case_id uuid,p_stage text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_additional_identity_cases%rowtype;
  s private.attendance_v2_additional_identity_sources%rowtype; label text; action uuid; done boolean;
begin
  if p_stage is null or p_stage not in ('sign','review') then return null; end if;
  select * into c from private.attendance_v2_additional_identity_cases q where q.case_id=p_case_id;
  if not found or private.attendance_v2_additional_identity_current(p_organization_id,c.source_id,p_stage,p_case_id) is null
  then return null; end if;
  select * into s from private.attendance_v2_additional_identity_sources q where q.source_id=c.source_id;
  if p_stage='review' and not exists(select 1 from private.attendance_v2_additional_identity_confirmations k
    where (k.case_id,k.stage,k.action_id,k.actor_id)=(p_case_id,'sign',c.sign_action_id,s.legal_actor_id))
  then return null; end if;
  select pg_catalog.btrim(st.name) into label from public.staffs st
    where (st.organization_id,st.id,st.user_id)=(p_organization_id,s.legacy_staff_id,s.target_actor_id)
      and st.deleted_at is null and st.archived_at is null;
  if label is null or pg_catalog.char_length(label) not between 1 and 100 or label ~ '[[:cntrl:]]'
    or private.attendance_v2_additional_identity_current(p_organization_id,c.source_id,p_stage,p_case_id) is null
  then return null; end if;
  action:=case p_stage when 'sign' then c.sign_action_id else c.review_action_id end;
  done:=exists(select 1 from private.attendance_v2_additional_identity_confirmations k
    where (k.case_id,k.stage,k.action_id,k.actor_id)=(p_case_id,p_stage,action,auth.uid()));
  return pg_catalog.jsonb_build_object('state',case when done then 'confirmed' else 'ready' end,
    'organizationId',p_organization_id,'actorId',auth.uid(),'caseId',p_case_id,'stage',p_stage,
    'actionId',action,'modeVersion',s.mode_version,'effectiveFrom',pg_catalog.to_char(s.effective_from,'YYYY-MM-DD'),
    'effectiveUntil',pg_catalog.to_char(s.effective_until,'YYYY-MM-DD'),'legacyStaffDisplay',label,
    'operation',case when s.prior_person_id is null then 'register' else 'reuse' end,'expiresAt',s.expires_at);
end $$;

create function public.confirm_attendance_v2_additional_identity_case(
  p_organization_id uuid,p_case_id uuid,p_stage text,p_expected_mode_version bigint,p_reauth_token text
) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_additional_identity_cases%rowtype;
  s private.attendance_v2_additional_identity_sources%rowtype; projection jsonb; action uuid; t timestamptz;
begin
  projection:=public.read_attendance_v2_additional_identity_case(p_organization_id,p_case_id,p_stage);
  if projection->>'state' is distinct from 'ready' or (projection->>'modeVersion')::bigint is distinct from p_expected_mode_version
    then return false; end if;
  select * into strict c from private.attendance_v2_additional_identity_cases q where q.case_id=p_case_id;
  select * into strict s from private.attendance_v2_additional_identity_sources q where q.source_id=c.source_id;
  action:=(projection->>'actionId')::uuid;
  if not private.consume_attendance_v2_bound_reauth('attendance_v2_identity_setup_decision',
    p_organization_id,action,s.mode_version,null,p_reauth_token) then return false; end if;
  if public.read_attendance_v2_additional_identity_case(p_organization_id,p_case_id,p_stage) is distinct from projection
    then raise check_violation; end if;
  t:=pg_catalog.clock_timestamp();
  insert into private.attendance_v2_additional_identity_confirmations(case_id,stage,action_id,actor_id,confirmed_at)
    values(p_case_id,p_stage,action,auth.uid(),t);
  if p_stage='review' and s.prior_person_id is null then
    insert into private.attendance_v2_identity_setup_decisions(decision_id,designation_id,organization_id,employer_id,operation,
      legacy_staff_id,target_actor_id,mode_version,effective_from,effective_until,identity_evidence_id,recorded_at,approved_at,expires_at)
    values(p_case_id,s.designation_id,p_organization_id,s.employer_id,'register',s.legacy_staff_id,s.target_actor_id,
      s.mode_version,s.effective_from,s.effective_until,s.identity_evidence_id,c.prepared_at,t,s.expires_at);
  elsif p_stage='review' and not private.attendance_v2_additional_identity_native_key(s.prior_person_id)
    and not exists(select 1 from private.attendance_v2_additional_identity_claims q where q.canonical_person_id=s.prior_person_id)
    and not exists(select 1 from private.attendance_v2_additional_identity_legacy_links q
      where (q.human_ref,q.canonical_person_id)=(s.human_ref,s.prior_person_id)) then
    insert into private.attendance_v2_additional_identity_legacy_links(human_ref,canonical_person_id,case_id)
      values(s.human_ref,s.prior_person_id,p_case_id);
  end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.identity.additional.'||p_stage,'attendance_v2_identity_setup',
      p_case_id::text,auth.jwt()->>'session_id',action::text,'success');
  if private.attendance_v2_additional_identity_current(p_organization_id,s.source_id,p_stage,p_case_id) is null
    then raise check_violation; end if;
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- Existing public #205 get shape and original decisions remain intact.
create or replace function public.get_attendance_v2_identity_setup_decision(p_organization_id uuid,p_decision_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v uuid;
begin
  select c.source_id into v from private.attendance_v2_additional_identity_cases c where c.case_id=p_decision_id;
  if found and private.attendance_v2_additional_identity_current(p_organization_id,v,'apply',p_decision_id) is null
    then return null; end if;
  return private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id);
end $$;

create function private.attendance_v2_additional_identity_apply_veto()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_additional_identity_cases%rowtype;
  s private.attendance_v2_additional_identity_sources%rowtype; pin jsonb;
begin
  select * into c from private.attendance_v2_additional_identity_cases q where q.case_id=new.decision_id;
  if not found then return new; end if;
  select * into strict s from private.attendance_v2_additional_identity_sources q where q.source_id=c.source_id;
  pin:=private.attendance_v2_additional_identity_current(s.organization_id,s.source_id,'apply',c.case_id,new.account_version);
  if pin is null or s.prior_person_id is not null or new.executed_by::text is distinct from pin->>'operatorActor'
    or (select pg_catalog.count(*) from private.attendance_v2_additional_identity_confirmations k
      where k.case_id=c.case_id and ((k.stage,k.action_id,k.actor_id)=('sign',c.sign_action_id,s.legal_actor_id)
        or (k.stage,k.action_id,k.actor_id)=('review',c.review_action_id,(pin->>'reviewerActor')::uuid)))<>2
    then raise check_violation using message='identity setup unavailable'; end if;
  insert into private.attendance_v2_additional_identity_claims(human_ref,canonical_person_id,case_id,account_version)
    values(s.human_ref,s.human_ref,c.case_id,new.account_version);
  return new;
end $$;
create trigger additional_identity_consumption_veto before insert on private.attendance_v2_identity_setup_consumptions
  for each row execute function private.attendance_v2_additional_identity_apply_veto();

revoke all on function private.attendance_v2_additional_identity_responsible(uuid,uuid,uuid,bigint,uuid,uuid,jsonb,timestamptz),
  private.attendance_v2_additional_identity_native_key(uuid),
  private.attendance_v2_additional_identity_target_at(private.attendance_v2_additional_identity_sources,timestamptz,bigint),
  private.attendance_v2_additional_identity_current(uuid,uuid,text,uuid,bigint),
  private.register_attendance_v2_additional_identity_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,uuid,uuid,uuid,uuid,uuid,text,date,date,timestamptz,uuid,bigint,bigint,bigint),
  private.withdraw_attendance_v2_additional_identity_source(uuid,uuid,bigint,uuid),
  private.attendance_v2_additional_identity_apply_veto(),
  public.prepare_attendance_v2_additional_identity_case(uuid,uuid,bigint),
  public.read_attendance_v2_additional_identity_case(uuid,uuid,text),
  public.confirm_attendance_v2_additional_identity_case(uuid,uuid,text,bigint,text)
from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.prepare_attendance_v2_additional_identity_case(uuid,uuid,bigint),
  public.read_attendance_v2_additional_identity_case(uuid,uuid,text),
  public.confirm_attendance_v2_additional_identity_case(uuid,uuid,text,bigint,text) to authenticated;
create or replace function public.apply_attendance_v2_identity_setup_decision(
  p_organization_id uuid,p_decision_id uuid,p_expected_mode_version bigint,p_reauth_token text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  review jsonb;
  d private.attendance_v2_identity_setup_decisions%rowtype;
  issuer private.attendance_v2_identity_setup_issuers%rowtype;
  old_account private.attendance_v2_identity_revisions%rowtype;
  issue_staff uuid;
  person uuid;
  employment uuid;
  account_version bigint;
  observed_at timestamptz;
  additional private.attendance_v2_additional_identity_sources%rowtype;
  employment_basis uuid;
  issued_at timestamptz;
begin
  if p_expected_mode_version is null or p_reauth_token is null or
    p_reauth_token !~ '^[A-Za-z0-9_-]{43}$' then return false; end if;
  review := private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id);
  if review is null or (review->>'modeVersion')::bigint is distinct from p_expected_mode_version then return false; end if;
  select * into strict d from private.attendance_v2_identity_setup_decisions where decision_id=p_decision_id;
  select * into strict issuer from private.attendance_v2_identity_setup_issuers where designation_id=d.designation_id;
  select s.* into additional from private.attendance_v2_additional_identity_cases c
    join private.attendance_v2_additional_identity_sources s on s.source_id=c.source_id where c.case_id=p_decision_id;
  if found and (d.operation<>'register' or additional.prior_person_id is not null
    or private.attendance_v2_additional_identity_current(p_organization_id,additional.source_id,'apply',p_decision_id) is null)
  then return false; end if;
  observed_at := pg_catalog.clock_timestamp();
  -- The private shared step-up helper consumes only the exact decision proof.
  if not private.consume_attendance_v2_bound_reauth('attendance_v2_identity_setup_decision',
    p_organization_id,p_decision_id,p_expected_mode_version,null,p_reauth_token
  ) then return false; end if;
  issued_at := pg_catalog.clock_timestamp();
  if issued_at>=d.expires_at or (issued_at at time zone 'Asia/Tokyo')::date
      is distinct from (observed_at at time zone 'Asia/Tokyo')::date
    or not private.attendance_v2_privilege_session_at(issued_at)
    or private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id) is null
  then
    -- Unlike a pre-dispatch refusal, a transaction reaching this step rolls
    -- the reserved one-shot proof back together with any provisional write.
    raise check_violation using message='identity setup unavailable';
  end if;
  if d.operation='register' then
    -- The protected 218 issuer supplies the verified stable person key.
    -- Every old #205 decision still uses the original key and evidence logic.
    person := coalesce(additional.human_ref,pg_catalog.gen_random_uuid());
    employment_basis := coalesce(additional.employment_evidence_id,d.identity_evidence_id);
    issue_staff := pg_catalog.gen_random_uuid();
    employment := pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values (person,d.recorded_at,d.approved_at,issuer.reviewer_actor_id,d.identity_evidence_id);
    insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values (issue_staff,d.employer_id,person,d.recorded_at,d.approved_at,issuer.reviewer_actor_id,d.identity_evidence_id);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,
      effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values ('staff',issue_staff,d.employer_id,issue_staff,'approved',d.effective_from,null,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id),
             ('employment',employment,d.employer_id,issue_staff,'approved',d.effective_from,d.effective_until,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,employment_basis);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
      legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values ('assignment',pg_catalog.gen_random_uuid(),d.employer_id,issue_staff,p_organization_id,
              d.legacy_staff_id,employment,'approved',d.effective_from,d.effective_until,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,employment_basis);
  else
    issue_staff := d.staff_id;
    select * into strict old_account from private.attendance_v2_identity_revisions where version=d.expected_account_version;
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
      effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
      values ('account',old_account.entity_id,d.employer_id,issue_staff,old_account.actor_id,'revoked',
              old_account.effective_from,old_account.effective_until,issued_at,issued_at,issuer.reviewer_actor_id,
              d.identity_evidence_id,old_account.version);
  end if;
  insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
      effective_from,registered_at,approved_at,approved_by,approval_basis_id)
    values ('account',pg_catalog.gen_random_uuid(),d.employer_id,issue_staff,d.target_actor_id,'approved',
            d.effective_from,d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id)
    returning version into account_version;
  insert into private.attendance_v2_identity_setup_consumptions(decision_id,executed_by,executed_at,account_version)
    values(p_decision_id,auth.uid(),issued_at,account_version);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_organization_id,auth.uid(),'attendance_v2.identity.'||d.operation,'attendance_v2_identity_setup',
      p_decision_id::text,auth.jwt()->>'session_id',p_decision_id::text,'success',
      pg_catalog.jsonb_build_object('accountVersion',account_version));
  if additional.source_id is not null then
    issued_at:=pg_catalog.clock_timestamp();
    if issued_at>=additional.expires_at or not private.attendance_v2_privilege_session_at(issued_at)
      or (issued_at at time zone 'Asia/Tokyo')::date is distinct from (observed_at at time zone 'Asia/Tokyo')::date
      or private.read_attendance_v2_identity_onboarding_issuer_at(p_organization_id,d.employer_id,issued_at)
        is distinct from additional.authority_proof
    then raise check_violation using message='identity setup unavailable'; end if;
  end if;
  return true;
end $$;
