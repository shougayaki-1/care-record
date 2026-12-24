-- Shared #509/#510 browser-only proof scopes. Existing purposes are disjoint.
-- This fragment belongs once in #509 migration 20261222000205.
alter table public.reauth_grants
  add column attendance_v2_organization_id uuid,
  add column attendance_v2_decision_id uuid,
  add column attendance_v2_mode_version bigint,
  add column attendance_v2_review_id uuid;
alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
alter table public.reauth_grants add constraint reauth_grants_purpose_check check (purpose in (
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change', 'backup_restore',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset', 'mcp_connection',
  'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision'
));
alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check check (
  case purpose
    when 'attendance_v2_identity_setup_decision' then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is not null
      and attendance_v2_mode_version between 1 and 9007199254740991
      and attendance_v2_review_id is null
    when 'attendance_v2_privilege_decision' then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is null and attendance_v2_review_id is not null
    else attendance_v2_organization_id is null and attendance_v2_decision_id is null
      and attendance_v2_mode_version is null and attendance_v2_review_id is null
  end
);
-- Do not widen provider/SSO challenges; they do not carry this scope.
create function private.consume_attendance_v2_bound_reauth(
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
    or not coalesce(case p_purpose
      when 'attendance_v2_identity_setup_decision' then
        p_mode_version between 1 and 9007199254740991 and p_review_id is null
      when 'attendance_v2_privilege_decision' then p_mode_version is null and p_review_id is not null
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
-- #509. Admission to two initial canonical identity actions, not automatic
-- conversion from V1. Independent employer and identity decisions are empty.
-- Authenticated users can consume a reviewed row, never author one.
create table private.attendance_v2_identity_setup_issuers (
  designation_id uuid primary key,
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  operator_actor_id uuid not null,
  operator_staff_id uuid not null,
  operator_assignment_version bigint not null references private.attendance_v2_identity_revisions(version),
  operator_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  operator_authority_version bigint not null check (operator_authority_version between 1 and 9007199254740991),
  operator_incident_version bigint references private.attendance_v2_identity_incidents(version),
  reviewer_actor_id uuid not null,
  reviewer_staff_id uuid not null,
  reviewer_assignment_version bigint not null references private.attendance_v2_identity_revisions(version),
  reviewer_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  reviewer_authority_version bigint not null check (reviewer_authority_version between 1 and 9007199254740991),
  reviewer_incident_version bigint references private.attendance_v2_identity_incidents(version),
  authority_basis_id uuid not null unique,
  recorded_at timestamptz not null check (pg_catalog.isfinite(recorded_at)),
  valid_from date not null check (pg_catalog.isfinite(valid_from)),
  valid_until date not null check (pg_catalog.isfinite(valid_until) and valid_until > valid_from),
  unique (designation_id, organization_id, employer_id),
  foreign key (employer_id, operator_staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  foreign key (employer_id, reviewer_staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check (operator_actor_id <> reviewer_actor_id and operator_staff_id <> reviewer_staff_id)
);
create table private.attendance_v2_identity_setup_retractions (
  designation_id uuid primary key,
  organization_id uuid not null,
  employer_id uuid not null,
  retraction_basis_id uuid not null unique,
  foreign key (designation_id, organization_id, employer_id)
    references private.attendance_v2_identity_setup_issuers(designation_id, organization_id, employer_id)
);
create table private.attendance_v2_identity_setup_decisions (
  decision_id uuid primary key,
  designation_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null,
  operation text not null check (operation in ('register','rebind')),
  legacy_staff_id uuid not null,
  target_actor_id uuid not null,
  staff_id uuid,
  expected_employment_version bigint references private.attendance_v2_identity_revisions(version),
  expected_assignment_version bigint references private.attendance_v2_identity_revisions(version),
  expected_account_version bigint references private.attendance_v2_identity_revisions(version),
  expected_account_authority_version bigint check (expected_account_authority_version between 1 and 9007199254740991),
  expected_account_incident_version bigint references private.attendance_v2_identity_incidents(version),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  effective_from date not null check (pg_catalog.isfinite(effective_from)),
  effective_until date check (pg_catalog.isfinite(effective_until) and effective_until > effective_from),
  -- An independently witnessed person/target/period decision, not a browser
  -- checkbox, guessed account match or uploaded token.
  identity_evidence_id uuid not null unique,
  recorded_at timestamptz not null check (pg_catalog.isfinite(recorded_at)),
  approved_at timestamptz not null check (pg_catalog.isfinite(approved_at) and approved_at >= recorded_at),
  expires_at timestamptz not null check (pg_catalog.isfinite(expires_at) and expires_at > approved_at),
  foreign key (designation_id, organization_id, employer_id)
    references private.attendance_v2_identity_setup_issuers(designation_id, organization_id, employer_id),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check ((operation='register' and staff_id is null and expected_employment_version is null
          and expected_assignment_version is null and expected_account_version is null
          and expected_account_authority_version is null and expected_account_incident_version is null)
    or (operation='rebind' and staff_id is not null and expected_employment_version is not null
        and expected_assignment_version is not null and expected_account_version is not null
        and expected_account_authority_version is not null and effective_until is null))
);
create table private.attendance_v2_identity_setup_consumptions (
  decision_id uuid primary key references private.attendance_v2_identity_setup_decisions(decision_id),
  executed_by uuid not null,
  executed_at timestamptz not null,
  account_version bigint not null references private.attendance_v2_identity_revisions(version)
);
create index attendance_v2_identity_setup_decisions_by_scope
  on private.attendance_v2_identity_setup_decisions(organization_id, decision_id);

-- Use the same employer lock that serializes immutable #509/#510 revisions.
-- Hand-entered trusted evidence/retraction must not cross an in-flight issue.
create function private.attendance_v2_identity_setup_lock_source()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=new.employer_id for no key update;
  if not found then
    raise check_violation using message='identity setup source unavailable';
  end if;
  if tg_table_name='attendance_v2_identity_setup_issuers' then
    if new.recorded_at>pg_catalog.clock_timestamp() then
      raise check_violation using message='identity setup source unavailable';
    end if;
  elsif tg_table_name='attendance_v2_identity_setup_decisions' then
    if new.approved_at>pg_catalog.clock_timestamp() then
      raise check_violation using message='identity setup source unavailable';
    end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['attendance_v2_identity_setup_issuers','attendance_v2_identity_setup_retractions',
    'attendance_v2_identity_setup_decisions','attendance_v2_identity_setup_consumptions'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public, anon, authenticated, service_role, mcp_import',t);
    execute pg_catalog.format('create trigger immutable_setup_evidence before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_identity_reject_mutation()',t);
    if t <> 'attendance_v2_identity_setup_consumptions' then
      execute pg_catalog.format('create trigger serialize_setup_evidence before insert on private.%I for each row execute function private.attendance_v2_identity_setup_lock_source()',t);
    end if;
  end loop;
end $$;

-- A current actor proof alone does not prove active employment or the
-- designated workplace. An expired assignment/employment denies issuance.
create function private.attendance_v2_identity_setup_active_assignment(
  p_employer uuid,p_staff uuid,p_org uuid,p_assignment bigint,p_at timestamptz
)
returns boolean language sql stable security invoker set search_path='' as $$
  with day as (select (p_at at time zone 'Asia/Tokyo')::date t),
    live as materialized (
      select r.* from day, lateral private.attendance_v2_identity_live_revisions(p_employer,p_staff,p_at) r
      where r.effective_from<=day.t and (r.effective_until is null or r.effective_until>day.t)
    )
  select (select pg_catalog.count(*) from live a join live e
    on e.kind='employment' and e.entity_id=a.employment_contract_id
    where a.kind='assignment' and a.version=p_assignment and a.organization_id=p_org)=1
$$;

-- One clock taken after locks, with no trust in role/ownership names or a V1
-- match. Authorization failure and absence have the same empty response.
create function private.attendance_v2_identity_setup_review(p_org uuid,p_decision uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_identity_setup_decisions%rowtype;
  issuer private.attendance_v2_identity_setup_issuers%rowtype;
  old_account private.attendance_v2_identity_revisions%rowtype;
  assignment private.attendance_v2_identity_revisions%rowtype;
  employment private.attendance_v2_identity_revisions%rowtype;
  mode_value text;
  mode_pin bigint;
  checked_at timestamptz;
  checked_day date;
  people_count integer;
  display_name text;
  staff_locks integer;
  operator_proof jsonb;
  reviewer_proof jsonb;
  target_proof jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or (auth.jwt()->>'client_id') is not null or not private.is_session_active() then return null; end if;
  select d0.* into d from private.attendance_v2_identity_setup_decisions d0
    join private.attendance_v2_identity_setup_issuers i using (designation_id,organization_id,employer_id)
    where (d0.organization_id,d0.decision_id,i.operator_actor_id)=(p_org,p_decision,auth.uid());
  if not found then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  if not found then return null; end if;
  select mode,state_version into mode_value,mode_pin from private.attendance_v2_office_controls
    where organization_id=p_org for share;
  if mode_value is distinct from 'formal' or mode_pin is distinct from d.mode_version
    or not private.attendance_v2_privilege_lock_session() then return null; end if;
  select * into issuer from private.attendance_v2_identity_setup_issuers i where i.designation_id=d.designation_id;
  if not found or d.target_actor_id in (issuer.operator_actor_id,issuer.reviewer_actor_id)
    or exists(select 1 from private.attendance_v2_identity_setup_retractions r where r.designation_id=issuer.designation_id)
    or exists(select 1 from private.attendance_v2_identity_setup_consumptions c where c.decision_id=d.decision_id)
  then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org
    and m.user_id in (issuer.operator_actor_id,issuer.reviewer_actor_id,d.target_actor_id)
    order by m.user_id for share;
  get diagnostics people_count = row_count;
  if people_count<>3 then return null; end if;
  perform 1 from public.profiles p where p.id in (issuer.operator_actor_id,issuer.reviewer_actor_id,d.target_actor_id)
    and p.deleted_at is null order by p.id for share;
  get diagnostics people_count = row_count;
  if people_count<>3 then return null; end if;
  perform 1 from auth.users u where u.id in (issuer.operator_actor_id,issuer.reviewer_actor_id,d.target_actor_id)
    order by u.id for share;
  get diagnostics people_count = row_count;
  if people_count<>3 then return null; end if;
  -- Serialize the shared V1 staff identity even when competing employer
  -- decisions lock different employers. Acquire the three V1 rows in one order.
  perform 1 from public.staffs s where s.organization_id=p_org and s.deleted_at is null and s.archived_at is null
    and ((s.id,s.user_id)=(d.legacy_staff_id,d.target_actor_id) or exists (
      select 1 from private.attendance_v2_identity_revisions r where r.kind='assignment' and r.employer_id=d.employer_id
        and (r.organization_id,r.legacy_staff_id)=(s.organization_id,s.id)
        and ((r.version,s.user_id)=(issuer.operator_assignment_version,issuer.operator_actor_id)
          or (r.version,s.user_id)=(issuer.reviewer_assignment_version,issuer.reviewer_actor_id))
    )) order by s.id for no key update;
  get diagnostics staff_locks = row_count;
  if staff_locks<>3 then return null; end if;
  select pg_catalog.btrim(s.name) into display_name from public.staffs s
    where (s.organization_id,s.id,s.user_id)=(p_org,d.legacy_staff_id,d.target_actor_id)
      and s.deleted_at is null and s.archived_at is null;
  if not found or pg_catalog.char_length(display_name) not between 1 and 100 then return null; end if;

  checked_at := pg_catalog.clock_timestamp();
  checked_day := (checked_at at time zone 'Asia/Tokyo')::date;
  if checked_day<issuer.valid_from or checked_day>=issuer.valid_until or issuer.recorded_at>d.approved_at
    or checked_at<d.approved_at or checked_at>=d.expires_at
    or not private.attendance_v2_privilege_session_at(checked_at)
    or exists(select 1 from auth.users u where u.id in (issuer.operator_actor_id,issuer.reviewer_actor_id,d.target_actor_id)
      and (u.deleted_at is not null or u.banned_until>checked_at))
  then return null; end if;
  operator_proof := private.resolve_attendance_v2_identity_person_at(
    d.employer_id,issuer.operator_staff_id,issuer.operator_actor_id,checked_at);
  reviewer_proof := private.resolve_attendance_v2_identity_person_at(
    d.employer_id,issuer.reviewer_staff_id,issuer.reviewer_actor_id,checked_at);
  if operator_proof is null or reviewer_proof is null
    or operator_proof->>'personId'=reviewer_proof->>'personId'
    or (operator_proof->>'accountVersion')::bigint is distinct from issuer.operator_account_version
    or (operator_proof->>'actorAuthorityVersion')::bigint is distinct from issuer.operator_authority_version
    or (operator_proof->>'incidentVersion')::bigint is distinct from issuer.operator_incident_version
    or (reviewer_proof->>'accountVersion')::bigint is distinct from issuer.reviewer_account_version
    or (reviewer_proof->>'actorAuthorityVersion')::bigint is distinct from issuer.reviewer_authority_version
    or (reviewer_proof->>'incidentVersion')::bigint is distinct from issuer.reviewer_incident_version
    or not private.attendance_v2_identity_setup_active_assignment(d.employer_id,issuer.operator_staff_id,
      p_org,issuer.operator_assignment_version,checked_at)
    or not private.attendance_v2_identity_setup_active_assignment(d.employer_id,issuer.reviewer_staff_id,
      p_org,issuer.reviewer_assignment_version,checked_at)
    or exists(select 1 from private.attendance_v2_identity_revisions r
      where (r.employer_id,r.actor_id,r.kind)=(d.employer_id,d.target_actor_id,'account'))
  then return null; end if;
  if d.operation='register' then
    if d.effective_from<checked_day
      or exists(select 1 from private.attendance_v2_identity_revisions r where r.kind='assignment'
        and (r.organization_id,r.legacy_staff_id)=(p_org,d.legacy_staff_id))
      or (select pg_catalog.count(*) from private.attendance_v2_identity_live_revisions(d.employer_id,null,checked_at) r
        where r.kind='employer' and r.effective_from<=d.effective_from
          and (r.effective_until is null or (d.effective_until is not null and r.effective_until>=d.effective_until)))<>1
    then return null; end if;
  else
    select * into old_account from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,checked_at) r
      where r.kind='account' and r.version=d.expected_account_version;
    select * into assignment from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,checked_at) r
      where r.kind='assignment' and r.version=d.expected_assignment_version and (r.organization_id,r.legacy_staff_id)=(p_org,d.legacy_staff_id)
        and r.effective_from<=checked_day and (r.effective_until is null or r.effective_until>checked_day);
    select * into employment from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,checked_at) r
      where r.kind='employment' and r.version=d.expected_employment_version and r.entity_id=assignment.employment_contract_id
        and r.effective_from<=checked_day and (r.effective_until is null or r.effective_until>checked_day);
    target_proof := private.resolve_attendance_v2_identity_person_at(d.employer_id,d.staff_id,old_account.actor_id,checked_at);
    if d.effective_from<>checked_day or old_account.version is null or assignment.version is null or employment.version is null
      or d.staff_id in (issuer.operator_staff_id,issuer.reviewer_staff_id)
      or target_proof is null or (target_proof->>'accountVersion')::bigint is distinct from d.expected_account_version
      or (target_proof->>'actorAuthorityVersion')::bigint is distinct from d.expected_account_authority_version
      or (target_proof->>'incidentVersion')::bigint is distinct from d.expected_account_incident_version
      or target_proof->>'personId' in (operator_proof->>'personId',reviewer_proof->>'personId')
      or not private.attendance_v2_identity_setup_active_assignment(d.employer_id,d.staff_id,p_org,
        d.expected_assignment_version,checked_at)
      or exists(select 1 from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,checked_at) x
        where x.kind='account' and x.version<>old_account.version
          and (x.effective_until is null or x.effective_until>checked_day))
    then return null; end if;
  end if;

  return pg_catalog.jsonb_build_object('state','ready','organizationId',p_org,'actorId',auth.uid(),'decisionId',p_decision,
    'operation',d.operation,'effectiveFrom',pg_catalog.to_char(d.effective_from,'YYYY-MM-DD'),
    'effectiveUntil',pg_catalog.to_char(d.effective_until,'YYYY-MM-DD'),'legacyStaffDisplay',display_name,'modeVersion',mode_pin);
end $$;

create function public.get_attendance_v2_identity_setup_decision(p_organization_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id)
$$;

create function public.apply_attendance_v2_identity_setup_decision(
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
  issued_at timestamptz;
begin
  if p_expected_mode_version is null or p_reauth_token is null or
    p_reauth_token !~ '^[A-Za-z0-9_-]{43}$' then return false; end if;
  review := private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id);
  if review is null or (review->>'modeVersion')::bigint is distinct from p_expected_mode_version then return false; end if;
  select * into strict d from private.attendance_v2_identity_setup_decisions where decision_id=p_decision_id;
  select * into strict issuer from private.attendance_v2_identity_setup_issuers where designation_id=d.designation_id;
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
    person := pg_catalog.gen_random_uuid();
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
              d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
      legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values ('assignment',pg_catalog.gen_random_uuid(),d.employer_id,issue_staff,p_organization_id,
              d.legacy_staff_id,employment,'approved',d.effective_from,d.effective_until,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id);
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
  return true;
end $$;

revoke all on function private.attendance_v2_identity_setup_lock_source(),
  private.attendance_v2_identity_setup_active_assignment(uuid,uuid,uuid,bigint,timestamptz), private.attendance_v2_identity_setup_review(uuid,uuid) from public, anon, authenticated, service_role, mcp_import;
revoke all on function public.get_attendance_v2_identity_setup_decision(uuid,uuid),
  public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text) from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.get_attendance_v2_identity_setup_decision(uuid,uuid),
  public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text) to authenticated;
