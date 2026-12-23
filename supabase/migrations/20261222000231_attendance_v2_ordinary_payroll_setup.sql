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
    old_check,'attendance_v2_ordinary_payroll_setup_decision');
  alter table public.reauth_grants drop constraint reauth_grants_attendance_v2_scope_check;
  execute pg_catalog.format('alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check
    check (case when purpose=%L then attendance_v2_organization_id is not null
      and attendance_v2_decision_id is not null and attendance_v2_review_id is not null
      and attendance_v2_mode_version is not null and attendance_v2_mode_version between 1 and 9007199254740991
      else (%s) end)', 'attendance_v2_ordinary_payroll_setup_decision',old_scope);
end $reauth$;

create function private.consume_attendance_v2_ordinary_payroll_setup_reauth(p_org uuid,p_decision uuid,p_mode bigint,p_review uuid,p_token text)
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
        g.attendance_v2_mode_version,g.attendance_v2_review_id)=(actor,session_id,'attendance_v2_ordinary_payroll_setup_decision',p_org,p_decision,p_mode,p_review)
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
revoke all on function private.consume_attendance_v2_ordinary_payroll_setup_reauth(uuid,uuid,bigint,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;

-- 231: protected ordinary payroll contract / rate / exact duty grants.
-- Shared reauth owner supplies the purpose constraint/consumer separately.
-- There is no runtime grant to the intake or to these immutable ledgers.
create table private.attendance_v2_ordinary_payroll_setup_cases (
  decision_id uuid primary key default pg_catalog.gen_random_uuid(),
  reviewer_ref uuid not null unique default pg_catalog.gen_random_uuid(),
  operator_ref uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
  assignment_version bigint not null, employment_version bigint not null, responsible_version bigint not null,
  mode_version bigint not null, reviewer_id uuid not null, operator_id uuid not null check (operator_id<>reviewer_id),
  scope_from date not null, scope_until date not null check (scope_until>scope_from),
  contract_valid_until date not null, grant_valid_until date not null
    check (scope_until<grant_valid_until and grant_valid_until<=contract_valid_until),
  hourly_yen integer not null check (hourly_yen between 1 and 1000000),
  office_label text not null, contract_source uuid not null, rate_source uuid not null, grant_source uuid not null,
  fingerprint text not null check (fingerprint~'^[a-f0-9]{64}$'),
  explicit_grants jsonb not null check (jsonb_typeof(explicit_grants)='array'),
  participants jsonb not null check (jsonb_typeof(participants)='object'),
  recorded_at timestamptz not null, expires_at timestamptz not null check (expires_at>recorded_at)
);
create table private.attendance_v2_ordinary_payroll_setup_sources (
  source_key text primary key,
  decision_id uuid not null references private.attendance_v2_ordinary_payroll_setup_cases(decision_id),
  source_kind text not null check (source_kind in ('contract','rate','grant','packet')),
  unique(decision_id,source_kind)
);
create table private.attendance_v2_ordinary_payroll_setup_withdrawals (
  source_key text primary key references private.attendance_v2_ordinary_payroll_setup_sources(source_key),
  basis_id uuid not null unique, recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_payroll_setup_reviews (
  decision_id uuid primary key references private.attendance_v2_ordinary_payroll_setup_cases(decision_id),
  reviewer_id uuid not null, review_id uuid not null unique, confirmed_at timestamptz not null
);
create table private.attendance_v2_ordinary_payroll_setup_receipts (
  decision_id uuid primary key references private.attendance_v2_ordinary_payroll_setup_reviews(decision_id),
  organization_id uuid not null, payroll_version bigint not null unique, binding_version bigint not null unique,
  rate_version bigint not null unique, grant_versions bigint[] not null,
  created_at timestamptz not null
);
do $$
declare t text;
begin
  foreach t in array array['cases','sources','withdrawals','reviews','receipts'] loop
    t:='attendance_v2_ordinary_payroll_setup_'||t;
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public, anon, authenticated, service_role, mcp_import',t);
    execute pg_catalog.format(
      'create trigger immutable_payroll_setup before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end
$$;

create function private.attendance_v2_payroll_setup_human(p_org uuid,p_employer uuid,p_actor uuid,p_at timestamptz)
returns jsonb language sql volatile security invoker set search_path='' as $$
  with members as materialized (
    select a.staff_id,a.legacy_staff_id,a.version,a.employment_contract_id,s.name,person.proof
    from private.attendance_v2_identity_revisions a
    join public.staffs s on (s.id,s.organization_id,s.user_id)=(a.legacy_staff_id,p_org,p_actor)
      and s.deleted_at is null and s.archived_at is null
    join public.organization_members m on (m.organization_id,m.user_id)=(p_org,p_actor)
    join public.organizations o on o.id=p_org and o.deleted_at is null
    join auth.users u on u.id=p_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at)
    cross join lateral (select private.resolve_attendance_v2_identity_person_at(p_employer,a.staff_id,p_actor,p_at) proof) person
    where a.employer_id=p_employer and a.organization_id=p_org and a.kind='assignment'
      and person.proof is not null and a.approved_at<=p_at and a.state='approved'
      and a.effective_from<=(p_at at time zone 'Asia/Tokyo')::date
      and (a.effective_until is null or a.effective_until>(p_at at time zone 'Asia/Tokyo')::date)
      and not exists(select 1 from private.attendance_v2_identity_revisions b where b.replaces_version=a.version and b.approved_at<=p_at)
  )
  select pg_catalog.jsonb_build_object('actorId',p_actor,'staffId',w.staff_id,'personId',w.proof->'personId',
    'accountVersion',w.proof->'accountVersion','authorityVersion',w.proof->'actorAuthorityVersion',
    'incidentVersion',w.proof->'incidentVersion','assignmentVersion',w.version,'label',pg_catalog.btrim(w.name))
  from members w
  where (select count(*) from members)=1 and char_length(pg_catalog.btrim(w.name)) between 1 and 120 and w.name!~'[[:cntrl:]]'
    -- Names display the pinned canonical person, never select that person.
    -- A UI that cannot distinguish same-name staff must hold the entire packet.
    and not exists(select 1 from public.staffs s where s.organization_id=p_org and s.id<>w.legacy_staff_id
      and s.deleted_at is null and s.archived_at is null
      and pg_catalog.regexp_replace(pg_catalog.btrim(normalize(s.name,NFKC)),'[[:space:]]+',' ','g')
        =pg_catalog.regexp_replace(pg_catalog.btrim(normalize(w.name,NFKC)),'[[:space:]]+',' ','g'));
$$;

create function private.attendance_v2_payroll_setup_parties(
  d private.attendance_v2_ordinary_payroll_setup_cases,p_at timestamptz,p_pending boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t record; g jsonb; a jsonb; op jsonb; independent jsonb; subject jsonb; origin jsonb;
  responsible private.attendance_v2_privilege_events%rowtype; placed uuid; contract uuid; rule text; people jsonb:='[]'::jsonb;
  today date; n integer;
begin
  today:=(p_at at time zone 'Asia/Tokyo')::date;
  if d.scope_from is null or d.scope_from<>((d.recorded_at at time zone 'Asia/Tokyo')::date)
    or d.scope_from>=d.scope_until or d.scope_until>=d.grant_valid_until or d.grant_valid_until>d.contract_valid_until
    or pg_catalog.jsonb_typeof(d.explicit_grants) is distinct from 'array'
    or pg_catalog.jsonb_array_length(d.explicit_grants) not between 1 and 16 then return null; end if;
  responsible:=private.attendance_v2_privilege_current_event(d.responsible_version,p_at);
  if responsible.kind is distinct from 'responsible' or (responsible.organization_id,responsible.employer_id,d.operator_id)
    is distinct from (d.organization_id,d.employer_id,responsible.holder_actor_id)
    or responsible.scope_from>d.scope_from or responsible.scope_until<d.scope_until
    or responsible.valid_until<d.grant_valid_until
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=responsible.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(d.organization_id,d.employer_id,d.office_id,'office-settings')
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)) then return null; end if;
  op:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.operator_id,p_at);
  origin:=private.attendance_v2_manual_initial_signer_proof(d.organization_id,d.employer_id,p_at);
  independent:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.reviewer_id,p_at);
  if op is null or origin is null or independent is null
    or (op->>'personId')::uuid is distinct from responsible.holder_person_id
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,responsible.holder_staff_id,d.operator_id,
      responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,p_at)
    or (origin->>'employerSignerActorId')::uuid is distinct from d.reviewer_id
    or origin->>'employerSignerHumanIdentityId' is distinct from independent->>'personId'
    or independent->>'personId'=op->>'personId' then return null; end if;

  select count(*)::integer,(array_agg(v.actor_id))[1] into n,placed
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) v where v.kind='account'
      and v.effective_from<=today and (v.effective_until is null or v.effective_until>today);
  if n<>1 or placed is null then return null; end if;
  subject:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,placed,p_at);
  if (subject->>'staffId')::uuid is distinct from d.staff_id or (subject->>'assignmentVersion')::bigint is distinct from d.assignment_version
    or subject->>'personId' in (op->>'personId',independent->>'personId') then return null; end if;
  select e.entity_id into contract
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) e
    join private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) s
      on s.kind='assignment' and s.version=d.assignment_version and s.employment_contract_id=e.entity_id
    where e.kind='employment' and e.version=d.employment_version and s.organization_id=d.organization_id
      and e.effective_from<=d.scope_from and s.effective_from<=d.scope_from
      and (e.effective_until is null or e.effective_until>=d.contract_valid_until)
      and (s.effective_until is null or s.effective_until>=d.contract_valid_until);
  if contract is null or (p_pending and exists(
    select 1 from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) r where r.kind='payroll'
      and r.effective_from<d.contract_valid_until and (r.effective_until is null or r.effective_until>d.scope_from))) then return null; end if;
  for t in select z.value entry from pg_catalog.jsonb_array_elements(d.explicit_grants) with ordinality z(value,n) order by z.n loop
    g:=t.entry;
    rule:=g->>'operation';
    if pg_catalog.jsonb_typeof(g) is distinct from 'object'
      or (select count(*) from pg_catalog.jsonb_object_keys(g))<>2
      or rule is null or rule not in ('payroll-simulate','payroll-view-simulation','payroll-finalize','payroll-export-formal','payroll-retrieve-output')
      then return null; end if;
    a:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,(g->>'actorId')::uuid,p_at);
    if a is null or a->>'personId' in (op->>'personId',independent->>'personId',subject->>'personId')
      or exists(select 1 from pg_catalog.jsonb_array_elements(people) p where p->>'personId'=a->>'personId' and p->>'operation'=rule)
      then return null; end if;
    people:=people||pg_catalog.jsonb_build_array(a||pg_catalog.jsonb_build_object('operation',rule));
  end loop;
  return pg_catalog.jsonb_build_object('subject',subject,'operator',op,'reviewer',independent,'legal',origin,
    'employmentContractId',contract,'grants',people);
exception when data_exception then return null;
end
$$;

-- No infinite/sentinel date can be an explicit signed contract or grant end.
create function private.attendance_v2_ordinary_payroll_setup_dates(
  p_from date,p_until date,p_contract_until date,p_grant_until date
) returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(pg_catalog.isfinite(p_from) and pg_catalog.isfinite(p_until)
    and pg_catalog.isfinite(p_contract_until) and pg_catalog.isfinite(p_grant_until)
    and p_from<p_until and p_until<p_grant_until and p_grant_until<=p_contract_until,false)
$$;

create function private.record_attendance_v2_ordinary_payroll_setup(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_assignment bigint,p_employment bigint,
  p_from date,p_until date,p_contract_until date,p_grant_until date,p_rate integer,p_responsible bigint,p_reviewer uuid,p_grants jsonb,
  p_office_label text,p_contract_evidence uuid,p_rate_evidence uuid,p_grant_evidence uuid,p_fingerprint text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; t timestamptz; result uuid;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_rate is null or p_rate not between 1 and 1000000
    or p_office_label is null or p_office_label<>pg_catalog.btrim(p_office_label)
    or char_length(p_office_label) not between 1 and 120 or p_office_label~'[[:cntrl:]]'
    or p_contract_evidence is null or p_rate_evidence is null or p_grant_evidence is null
    or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
    or p_expires is null or not pg_catalog.isfinite(p_expires)
    or not private.attendance_v2_ordinary_payroll_setup_dates(p_from,p_until,p_contract_until,p_grant_until) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select m.state_version into d.mode_version from private.attendance_v2_office_controls m
    where m.organization_id=p_org and m.mode='formal' for share;
  t:=pg_catalog.clock_timestamp();
  if d.mode_version is null or p_expires<=t or p_expires>t+interval '15 minutes'
    or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date then return null; end if;
  d.organization_id:=p_org;d.employer_id:=p_employer;d.office_id:=p_office;d.staff_id:=p_staff;
  d.assignment_version:=p_assignment;d.employment_version:=p_employment;d.responsible_version:=p_responsible;
  d.reviewer_id:=p_reviewer;d.operator_id:=(private.attendance_v2_privilege_current_event(p_responsible,t)).holder_actor_id;
  d.scope_from:=p_from;d.scope_until:=p_until;d.contract_valid_until:=p_contract_until;d.grant_valid_until:=p_grant_until;
  d.explicit_grants:=p_grants;d.recorded_at:=t;
  d.participants:=private.attendance_v2_payroll_setup_parties(d,t,true);
  if d.participants is null then return null; end if;
  insert into private.attendance_v2_ordinary_payroll_setup_cases(organization_id,employer_id,office_id,staff_id,assignment_version,
    employment_version,responsible_version,mode_version,reviewer_id,operator_id,scope_from,scope_until,contract_valid_until,grant_valid_until,
    hourly_yen,office_label,contract_source,rate_source,grant_source,fingerprint,explicit_grants,participants,recorded_at,expires_at)
    values(p_org,p_employer,p_office,p_staff,p_assignment,p_employment,p_responsible,d.mode_version,p_reviewer,d.operator_id,p_from,p_until,
      p_contract_until,p_grant_until,p_rate,p_office_label,p_contract_evidence,p_rate_evidence,p_grant_evidence,p_fingerprint,p_grants,d.participants,t,p_expires)
    returning decision_id into result;
  insert into private.attendance_v2_ordinary_payroll_setup_sources(source_key,decision_id,source_kind)
    select z.key,result,z.kind from (values(p_contract_evidence::text,'contract'),(p_rate_evidence::text,'rate'),
      (p_grant_evidence::text,'grant'),(p_fingerprint,'packet')) z(key,kind) order by z.key collate "C";
  if pg_catalog.clock_timestamp()>=p_expires then raise check_violation; end if;
  return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;
create function private.withdraw_attendance_v2_ordinary_payroll_setup_source(
  p_org uuid,p_case uuid,p_source_key text,p_basis uuid
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_source_key is null or p_basis is null then return false; end if;
  select * into d from private.attendance_v2_ordinary_payroll_setup_cases w where (w.organization_id,w.decision_id)=(p_org,p_case);
  if not found then return false; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  -- A protected withdrawal also invalidates future use of an already
  -- registered packet. The contract, grants, results and receipts are retained.
  if not found or not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_sources s
      where (s.decision_id,s.source_key)=(d.decision_id,p_source_key)) then return false; end if;
  insert into private.attendance_v2_ordinary_payroll_setup_withdrawals(source_key,basis_id,recorded_at)
    values(p_source_key,p_basis,pg_catalog.clock_timestamp());
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end
$$;

-- The 230 case/current read and every separate use (including issuance and
-- download) run this with the employer lock; withdrawal takes it exclusively.
-- Require the exact private receipt, all 4 reserved sources and the actual
-- effective epochs. Historical rows are never rewritten or revoked here.
create or replace function private.attendance_v2_ordinary_payroll_setup_is_current(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_payroll bigint,p_binding bigint,
  p_rate bigint,p_grant bigint,p_mode bigint,p_from date,p_until date,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from private.attendance_v2_ordinary_payroll_setup_receipts r
      join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
      join private.attendance_v2_ordinary_payroll_setup_reviews q on q.decision_id=d.decision_id
        and (q.reviewer_id,q.review_id)=(d.reviewer_id,d.reviewer_ref)
      join private.attendance_v2_office_controls m on (m.organization_id,m.mode,m.state_version)=(p_org,'formal',p_mode)
    where (d.organization_id,r.organization_id,d.employer_id,d.office_id,d.staff_id,d.mode_version,
        r.payroll_version,r.binding_version,r.rate_version,d.scope_from,d.scope_until)
      =(p_org,p_org,p_employer,p_office,p_staff,p_mode,p_payroll,p_binding,p_rate,p_from,p_until)
      and q.confirmed_at>=d.recorded_at and q.confirmed_at<d.expires_at
      and r.created_at>=q.confirmed_at and r.created_at<d.expires_at and r.created_at<=p_at
      and (p_at at time zone 'Asia/Tokyo')::date>=d.scope_from
      and (p_at at time zone 'Asia/Tokyo')::date<d.grant_valid_until
      and (p_at at time zone 'Asia/Tokyo')::date<d.contract_valid_until
      and (p_grant is null or p_grant=any(r.grant_versions))
      and (select count(*) from private.attendance_v2_ordinary_payroll_setup_sources s where s.decision_id=d.decision_id
        and (s.source_key,s.source_kind) in (
          (d.contract_source::text,'contract'),(d.rate_source::text,'rate'),(d.grant_source::text,'grant'),(d.fingerprint,'packet'))
        and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_withdrawals w where w.source_key=s.source_key))=4
  )
$$;
revoke all on function private.attendance_v2_ordinary_payroll_setup_is_current(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,date,date,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_payroll_setup_state(p_org uuid,p_case uuid,p_reviewing boolean,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; t timestamptz; won boolean; confirmed boolean;
  ref uuid; org_label text; grants jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_ordinary_payroll_setup_cases w where (w.organization_id,w.decision_id)=(p_org,p_case);
  if not found or auth.uid() is distinct from (case when p_reviewing then d.reviewer_id else d.operator_id end)
    then return '{"status":"denied"}'::jsonb; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;
  end if;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.mode,m.state_version)=(p_org,'formal',d.mode_version) for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
  -- Match the actual browser principal’s current selector inside this
  -- transaction, without deriving any business authority from the profile.
  perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org
    and x.deleted_at is null for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_onboarding_sources o
    where o.source_id=(d.participants->'legal'->>'sourceId')::uuid and o.source_version=(d.participants->'legal'->>'sourceVersion')::bigint for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by m.user_id for share;
  perform 1 from auth.users u where u.id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by u.id for share;
  t:=pg_catalog.clock_timestamp();
  if (select count(*) from private.attendance_v2_ordinary_payroll_setup_sources s
    where s.decision_id=d.decision_id and not exists(
      select 1 from private.attendance_v2_ordinary_payroll_setup_withdrawals w where w.source_key=s.source_key))<>4
    then return '{"status":"held"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts o where o.decision_id=d.decision_id) into won;
  if not private.attendance_v2_privilege_session_at(t)
    or private.attendance_v2_payroll_setup_parties(d,t,not won) is distinct from d.participants
    then return '{"status":"denied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews s
    where (s.decision_id,s.reviewer_id,s.review_id)=(d.decision_id,d.reviewer_id,d.reviewer_ref)
      and s.confirmed_at>=d.recorded_at and s.confirmed_at<d.expires_at) into confirmed;
  ref:=case when p_reviewing then d.reviewer_ref else d.operator_ref end;
  if p_reviewing and confirmed then return pg_catalog.jsonb_build_object('status','confirmed','reviewId',ref); end if;
  if not p_reviewing and won and confirmed then return pg_catalog.jsonb_build_object('status','applied','reviewId',ref); end if;
  if t>=d.expires_at or (t at time zone 'Asia/Tokyo')::date<>d.scope_from or (not p_reviewing and not confirmed)
    then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.btrim(o.name) into org_label from public.organizations o where o.id=p_org and o.deleted_at is null;
  if org_label is null then return '{"status":"denied"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('operation',x->'operation','recipientLabel',x->'label') order by i) into grants
    from pg_catalog.jsonb_array_elements(d.participants->'grants') with ordinality list(x,i);
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',d.decision_id,'reviewId',ref,'modeVersion',d.mode_version,'expiresAt',d.expires_at,
    'organizationLabel',org_label,'officeLabel',d.office_label,'workerLabel',d.participants->'subject'->'label',
    'scopeFrom',d.scope_from,'scopeUntil',d.scope_until,'contractValidUntil',d.contract_valid_until,'grantValidUntil',d.grant_valid_until,
    'hourlyYen',d.hourly_yen,'grants',grants,'canReauthenticateWithPassword',public.current_user_has_password()));
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.read_attendance_v2_ordinary_payroll_setup(p_organization_id uuid,p_decision_id uuid,p_lane text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  if p_lane is null or p_lane not in ('review','register') then return '{"status":"denied"}'::jsonb; end if;
  return private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,p_lane='review',false);
end
$$;

create function public.confirm_attendance_v2_ordinary_payroll_setup(
  p_organization_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb; d private.attendance_v2_ordinary_payroll_setup_cases%rowtype;
begin
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,true,true);
  if s->>'status' is distinct from 'ready' then return s; end if;
  if (s->'review'->>'reviewId')::uuid is distinct from p_review_id or
    (s->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return '{"status":"held"}'::jsonb; end if;
  select * into strict d from private.attendance_v2_ordinary_payroll_setup_cases q
    where (q.organization_id,q.decision_id,q.reviewer_id,q.reviewer_ref)=(p_organization_id,p_decision_id,auth.uid(),p_review_id);
  if not private.consume_attendance_v2_ordinary_payroll_setup_reauth(p_organization_id,p_decision_id,d.mode_version,p_review_id,p_reauth_token)
    then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,true,true) is distinct from s then raise check_violation; end if;
  insert into private.attendance_v2_ordinary_payroll_setup_reviews(decision_id,reviewer_id,review_id,confirmed_at)
    values(d.decision_id,auth.uid(),p_review_id,pg_catalog.clock_timestamp());
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(d.organization_id,auth.uid(),'attendance_v2.ordinary-payroll-setup.review','attendance_v2_ordinary_payroll',
      d.decision_id::text,auth.jwt()->>'session_id',p_review_id::text,'success','{"verificationOnly":true}'::jsonb);
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,true,true);
  if s is distinct from pg_catalog.jsonb_build_object('status','confirmed','reviewId',p_review_id) or pg_catalog.clock_timestamp()>=d.expires_at
    then raise check_violation; end if;
  return s;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.register_attendance_v2_ordinary_payroll_setup(
  p_organization_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s jsonb; d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; g jsonb; issuer jsonb; t timestamptz; day date;
  payroll_pin bigint; bind_pin bigint; rate_pin bigint; grant_pin bigint; grant_pins bigint[]:='{}'::bigint[];
  target_person uuid; native_id uuid; grant_id uuid;
begin
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true);
  if s->>'status' is distinct from 'ready' then return s; end if;
  if (s->'review'->>'reviewId')::uuid is distinct from p_review_id or
    (s->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return '{"status":"held"}'::jsonb; end if;
  select * into strict d from private.attendance_v2_ordinary_payroll_setup_cases q
    where (q.organization_id,q.decision_id,q.operator_id,q.operator_ref)=(p_organization_id,p_decision_id,auth.uid(),p_review_id);
  if not private.consume_attendance_v2_ordinary_payroll_setup_reauth(p_organization_id,p_decision_id,d.mode_version,p_review_id,p_reauth_token)
    then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true) is distinct from s then raise check_violation; end if;
  t:=pg_catalog.clock_timestamp(); day:=(t at time zone 'Asia/Tokyo')::date;
  issuer:=d.participants->'operator'; target_person:=(d.participants->'subject'->>'personId')::uuid;
  if t>=d.expires_at or day<>d.scope_from then raise check_violation; end if;
  insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,employment_contract_id,state,effective_from,effective_until,
    registered_at,approved_at,approved_by,approval_basis_id)
    values('payroll',pg_catalog.gen_random_uuid(),d.employer_id,d.staff_id,(d.participants->>'employmentContractId')::uuid,
      'approved',d.scope_from,d.contract_valid_until,t,t,(d.participants->'reviewer'->>'personId')::uuid,d.contract_source)
    returning version into payroll_pin;
  insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
    assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
    values(pg_catalog.gen_random_uuid(),d.organization_id,d.employer_id,d.office_id,'worker',d.staff_id,d.assignment_version,
      d.employment_version,payroll_pin,d.grant_source,day,d.grant_valid_until,true) returning version into bind_pin;
  rate_pin:=private.record_attendance_v2_ordinary_payroll_rate(d.organization_id,d.employer_id,d.office_id,d.staff_id,d.assignment_version,
    d.employment_version,payroll_pin,d.scope_from,d.scope_until,d.hourly_yen,d.rate_source,null::bigint);
  if rate_pin is null then raise check_violation; end if;
  for g in select b.value from pg_catalog.jsonb_array_elements(d.participants->'grants') with ordinality b(value,n) order by b.n loop
    native_id:=pg_catalog.gen_random_uuid();grant_id:=pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
      actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,target_actor_id,target_staff_id,
      target_person_id,target_account_version,target_authority_version,target_incident_version,subject_person_id,operation,relation,
      independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
      values(native_id,d.organization_id,d.employer_id,'issue',auth.uid(),(issuer->>'staffId')::uuid,(issuer->>'personId')::uuid,
        (issuer->>'accountVersion')::bigint,(issuer->>'authorityVersion')::bigint,(issuer->>'incidentVersion')::bigint,bind_pin,grant_id,
        (g->>'actorId')::uuid,(g->>'staffId')::uuid,(g->>'personId')::uuid,(g->>'accountVersion')::bigint,
        (g->>'authorityVersion')::bigint,(g->>'incidentVersion')::bigint,target_person,g->>'operation','other',d.grant_source,
        day,d.recorded_at,d.recorded_at,d.expires_at,'Independently reviewed verification payroll permission');
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
      holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,relation,
      binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,mode_version,recorded_at)
      values(grant_id,d.organization_id,d.employer_id,'grant',true,native_id,(g->>'actorId')::uuid,(g->>'personId')::uuid,
        (g->>'staffId')::uuid,(g->>'accountVersion')::bigint,(g->>'authorityVersion')::bigint,(g->>'incidentVersion')::bigint,
        target_person,g->>'operation','other',bind_pin,d.scope_from,d.scope_until,day,d.grant_valid_until,(issuer->>'personId')::uuid,
        d.responsible_version,d.mode_version,t) returning version into grant_pin;
    grant_pins:=pg_catalog.array_append(grant_pins,grant_pin);
  end loop;
  insert into private.attendance_v2_ordinary_payroll_setup_receipts(decision_id,organization_id,payroll_version,binding_version,rate_version,grant_versions,created_at)
    values(d.decision_id,d.organization_id,payroll_pin,bind_pin,rate_pin,grant_pins,t);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(d.organization_id,auth.uid(),'attendance_v2.ordinary-payroll-setup.register','attendance_v2_ordinary_payroll',d.decision_id::text,
      auth.jwt()->>'session_id',p_review_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'payrollContractVersion',payroll_pin,
        'rateRevision',rate_pin,'grantCount',pg_catalog.cardinality(grant_pins)));
  s:=private.attendance_v2_payroll_setup_state(p_organization_id,p_decision_id,false,true);
  if s is distinct from pg_catalog.jsonb_build_object('status','applied','reviewId',p_review_id) or pg_catalog.clock_timestamp()>=d.expires_at
    then raise check_violation; end if;
  return s;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function private.read_attendance_v2_ordinary_payroll_setup_receipt(p_org uuid,p_decision uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select pg_catalog.jsonb_build_object('payrollContractVersion',r.payroll_version,'workerBindingVersion',r.binding_version,
    'rateVersion',r.rate_version,'grantVersions',r.grant_versions)
    from private.attendance_v2_ordinary_payroll_setup_receipts r where (r.organization_id,r.decision_id)=(p_org,p_decision);
$$;

revoke all on function private.attendance_v2_payroll_setup_human(uuid,uuid,uuid,timestamptz),
  private.attendance_v2_payroll_setup_parties(private.attendance_v2_ordinary_payroll_setup_cases,timestamptz,boolean),
  private.record_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,uuid,bigint,bigint,date,date,date,date,integer,bigint,uuid,jsonb,text,uuid,uuid,uuid,text,timestamptz),
  private.attendance_v2_ordinary_payroll_setup_dates(date,date,date,date),
  private.withdraw_attendance_v2_ordinary_payroll_setup_source(uuid,uuid,text,uuid),
  private.attendance_v2_payroll_setup_state(uuid,uuid,boolean,boolean),
  private.read_attendance_v2_ordinary_payroll_setup_receipt(uuid,uuid),
  public.read_attendance_v2_ordinary_payroll_setup(uuid,uuid,text),
  public.confirm_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text),
  public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll_setup(uuid,uuid,text),
  public.confirm_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text),
  public.register_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text) to authenticated;
