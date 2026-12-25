-- Reconstructed verification-only normal hourly payroll. The source is
-- a current sealed attendance month, never an inferred schedule or V1 row.
create table private.attendance_v2_ordinary_payroll_rates (
  version bigint primary key check (version between 1 and 9007199254740991),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
  assignment_version bigint not null, employment_version bigint not null, payroll_version bigint not null,
  effective_from date not null, effective_until date not null check (effective_until>effective_from),
  hourly_yen integer not null check (hourly_yen between 1 and 1000000),
  source_id uuid not null unique, replaces_version bigint unique references private.attendance_v2_ordinary_payroll_rates(version),
  recorded_at timestamptz not null
);

create table private.attendance_v2_ordinary_payroll_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
  binding_version bigint not null, payroll_version bigint not null,
  period_start date not null, period_end date not null check (period_end>period_start),
  mode_version bigint not null, close_result_version bigint not null,
  rate_version bigint not null references private.attendance_v2_ordinary_payroll_rates(version),
  closure jsonb not null check (jsonb_typeof(closure)='object'),
  classification text not null check (classification='ordinary-only'),
  nonwork_pay text not null check (nonwork_pay='none-confirmed'),
  other_pay text not null check (other_pay='none-confirmed'),
  source_id uuid not null unique, source_fingerprint text not null unique check (source_fingerprint~'^[a-f0-9]{64}$'),
  review_actor uuid not null, final_actor uuid not null, release_actor uuid not null,
  review_person uuid not null, final_person uuid not null, release_person uuid not null,
  review_action_id uuid not null unique default pg_catalog.gen_random_uuid(),
  release_action_id uuid not null unique default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  final_id uuid not null unique default pg_catalog.gen_random_uuid(),
  release_id uuid not null unique default pg_catalog.gen_random_uuid(),
  recorded_at timestamptz not null, expires_at timestamptz not null check (expires_at>recorded_at),
  check (review_actor<>final_actor and final_actor<>release_actor and review_actor<>release_actor),
  check (review_person<>final_person and final_person<>release_person and review_person<>release_person),
  unique(organization_id,employer_id,office_id,staff_id,period_start,close_result_version,rate_version)
);

create table private.attendance_v2_ordinary_payroll_reviews (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_cases(case_id),
  actor_id uuid not null, person_id uuid not null, review_id uuid not null unique,
  finalize_grant_version bigint not null, view_grant_version bigint not null, recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_payroll_results (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_reviews(case_id),
  record_id uuid not null unique default pg_catalog.gen_random_uuid(),
  actor_id uuid not null, person_id uuid not null, review_id uuid not null unique,
  finalize_grant_version bigint not null, view_grant_version bigint not null,
  close_result_version bigint not null, rate_version bigint not null,
  worked_seconds integer not null check (worked_seconds between 1 and 2678400),
  hourly_yen integer not null check (hourly_yen between 1 and 1000000),
  gross_yen bigint not null check (gross_yen between 1 and 744000000),
  recorded_at timestamptz not null,
  check (worked_seconds::bigint*hourly_yen::bigint=gross_yen*3600)
);
create table private.attendance_v2_ordinary_payroll_releases (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_results(case_id),
  actor_id uuid not null, person_id uuid not null, review_id uuid not null unique,
  export_grant_version bigint not null, view_grant_version bigint not null,
  template_revision text not null check (template_revision='ordinary-payroll-seconds-v1'), recorded_at timestamptz not null
);
create table private.attendance_v2_ordinary_payroll_issuances (
  issuance_id uuid primary key default pg_catalog.gen_random_uuid(),
  case_id uuid not null unique references private.attendance_v2_ordinary_payroll_releases(case_id),
  actor_id uuid not null, person_id uuid not null, request_id uuid not null,
  export_grant_version bigint not null, template_revision text not null check (template_revision='ordinary-payroll-seconds-v1'),
  recorded_at timestamptz not null, unique(actor_id,request_id)
);
create table private.attendance_v2_ordinary_payroll_retrievals (
  issuance_id uuid not null references private.attendance_v2_ordinary_payroll_issuances(issuance_id),
  actor_id uuid not null, person_id uuid not null, request_id uuid not null,
  retrieval_grant_version bigint not null, recorded_at timestamptz not null,
  primary key(issuance_id,actor_id,request_id), unique(actor_id,request_id)
);

do $$
declare t text;
begin
  foreach t in array array['rates','cases','reviews','results','releases','issuances','retrievals'] loop
    t:='attendance_v2_ordinary_payroll_'||t;
    execute pg_catalog.format('alter table private.%I enable row level security',t);
    execute pg_catalog.format('alter table private.%I force row level security',t);
    execute pg_catalog.format('revoke all on table private.%I from public, anon, authenticated, service_role, mcp_import',t);
    execute pg_catalog.format(
      'create trigger attendance_v2_ordinary_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end
$$;

-- Verified maintenance intake called by the separately authenticated 231
-- publisher. It is not a public rate setter and never writes an inferred wage.
-- Replacing an identical range is explicit CAS; other overlaps are rejected.
create function private.record_attendance_v2_ordinary_payroll_rate(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_assignment bigint,p_employment bigint,p_payroll bigint,
  p_from date,p_until date,p_hourly integer,p_source uuid,p_expected_rate bigint default null
) returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz; n bigint; prior bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_from is null or p_until is null
    or p_from>=p_until or p_hourly is null or p_hourly not between 1 and 1000000 or p_source is null then return null; end if;
  perform 1 from private.attendance_v2_identity_employers m
    where m.employer_id=p_employer for no key update;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' for share;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if (select count(*) from private.attendance_v2_identity_live_revisions(p_employer,p_staff,t) x
      where (x.kind,x.version) in (('assignment',p_assignment),('employment',p_employment),('payroll',p_payroll))
        and (x.kind<>'assignment' or x.organization_id=p_org)
        and x.effective_from<=p_from and (x.effective_until is null or x.effective_until>=p_until))<>3
    or not exists (select 1 from private.attendance_v2_privilege_bindings b
      where (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.payroll_version)=
        (p_org,p_employer,p_office,p_staff,p_assignment,p_employment,p_payroll) and b.binding_kind='worker'
        and b.valid_from<=p_from and b.valid_until>=p_until
        and private.attendance_v2_privilege_binding_is_current(b.version,t)) then return null; end if;
  select count(*),min(r.version) into n,prior from private.attendance_v2_ordinary_payroll_rates r
    where (r.organization_id,r.employer_id,r.office_id,r.staff_id)=(p_org,p_employer,p_office,p_staff)
      and r.effective_from<p_until and p_from<r.effective_until and not exists (
        select 1 from private.attendance_v2_ordinary_payroll_rates x where x.replaces_version=r.version);
  if n>1 or prior is distinct from p_expected_rate or (prior is not null and not exists(
    select 1 from private.attendance_v2_ordinary_payroll_rates r where r.version=prior
      and (r.effective_from,r.effective_until)=(p_from,p_until))) then return null; end if;
  insert into private.attendance_v2_ordinary_payroll_rates(version,organization_id,employer_id,office_id,staff_id,
    assignment_version,employment_version,payroll_version,effective_from,effective_until,hourly_yen,source_id,replaces_version,recorded_at)
    values (pg_catalog.nextval('private.attendance_v2_privilege_version'),p_org,p_employer,p_office,p_staff,p_assignment,p_employment,p_payroll,
      p_from,p_until,p_hourly,p_source,prior,t) returning version into n;
  return n;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;
revoke all on function private.record_attendance_v2_ordinary_payroll_rate(uuid,uuid,uuid,uuid,bigint,bigint,bigint,date,date,integer,uuid,bigint)
  from public, anon, authenticated, service_role, mcp_import;
-- No runtime path is usable before the real #231 contract/rate/grant
-- provenance publisher replaces this private hook. No seed or fallback.
create function private.attendance_v2_ordinary_payroll_setup_is_current(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_payroll bigint,p_binding bigint,
  p_rate bigint,p_grant bigint,p_mode bigint,p_from date,p_until date,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select false
$$;
revoke all on function private.attendance_v2_ordinary_payroll_setup_is_current(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,date,date,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- The signed independent classification is pinned to the full current sealed
-- #221 artifact; a source, assignment, rate, close, or mode change holds it.
create function private.attendance_v2_ordinary_payroll_line(p private.attendance_v2_ordinary_payroll_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare line jsonb; rate private.attendance_v2_ordinary_payroll_rates%rowtype;
  t timestamptz; d record; next_day date; seconds integer; total bigint:=0; numerator bigint;
begin
  line:=private.read_attendance_v2_confirmed_month_artifact(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.period_start,p.close_result_version);
  if line is null or (line->>'modeVersion')::bigint is distinct from p.mode_version
    or (line->>'periodEndExclusive')::date is distinct from p.period_end
    or line is distinct from p.closure then return null; end if;

  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_ordinary_payroll_setup_is_current(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.payroll_version,p.binding_version,p.rate_version,null::bigint,p.mode_version,p.period_start,p.period_end,t) then return null; end if;
  select * into rate from private.attendance_v2_ordinary_payroll_rates r
    where (r.version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.payroll_version)=
      (p.rate_version,p.organization_id,p.employer_id,p.office_id,p.staff_id,p.payroll_version)
      and r.effective_from<=p.period_start and r.effective_until>=p.period_end and not exists(
        select 1 from private.attendance_v2_ordinary_payroll_rates s where s.replaces_version=r.version);
  if not found or not private.attendance_v2_privilege_binding_is_current(p.binding_version,t)
    or not exists (select 1 from private.attendance_v2_privilege_bindings b where b.version=p.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.payroll_version)=
        (p.organization_id,p.employer_id,p.office_id,p.staff_id,rate.assignment_version,rate.employment_version,rate.payroll_version))
    or pg_catalog.jsonb_typeof(line->'days') is distinct from 'array'
    or pg_catalog.jsonb_array_length(line->'days')<>(p.period_end-p.period_start)
    or (p.classification,p.nonwork_pay,p.other_pay) is distinct from ('ordinary-only','none-confirmed','none-confirmed') then return null; end if;

  next_day:=p.period_start;
  for d in select x.value entry from pg_catalog.jsonb_array_elements(line->'days') with ordinality x(value,n) order by x.n loop
    seconds:=(d.entry->>'confirmedWorkedSeconds')::integer;
    if (d.entry->>'day')::date is distinct from next_day or seconds is null or seconds not between 0 and 86400
      or (d.entry->>'assignmentVersion')::bigint is distinct from rate.assignment_version
      or (d.entry->>'employmentVersion')::bigint is distinct from rate.employment_version
      or not coalesce(case d.entry->>'state' when 'work' then seconds>0
        when 'confirmed-nonwork' then seconds=0 and (d.entry->>'nonworkKind') in ('confirmed-holiday','confirmed-no-work')
        else false end,false) then return null; end if;
    total:=total+seconds;
    next_day:=next_day+1;
  end loop;
  if total<=0 or total is distinct from (line->>'confirmedWorkedSeconds')::bigint then return null; end if;
  numerator:=total*rate.hourly_yen::bigint;
  if numerator%3600<>0 then return null; end if;
  return pg_catalog.jsonb_build_object('confirmedWorkedSeconds',total,'hourlyYen',rate.hourly_yen,'grossYen',numerator/3600);
exception when data_exception then return null;
end
$$;

-- Narrow 231 direct-grant model: exact canonical grant, binding and active
-- issuer; no role guesses, no self-pay, no delegation/ratification widening.
-- The genuine actor must separately pass #201 in the live public operation.
create function private.attendance_v2_ordinary_payroll_authority(
  p private.attendance_v2_ordinary_payroll_cases,p_actor uuid,p_operation text,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  subject uuid; n integer; grant_pin bigint;
begin
  if p_operation is null or p_operation not in ('payroll-simulate','payroll-view-simulation','payroll-finalize','payroll-export-formal','payroll-retrieve-output')
    then return null; end if;
  select s.person_id into subject from private.attendance_v2_identity_staff s
    where (s.employer_id,s.staff_id)=(p.employer_id,p.staff_id);
  if subject is null then return null; end if;
  select count(*)::integer,min(e.version) into n,grant_pin from private.attendance_v2_privilege_events e
    where (e.organization_id,e.employer_id,e.holder_actor_id,e.binding_version,e.operation,e.relation,e.subject_person_id,e.mode_version)=
      (p.organization_id,p.employer_id,p_actor,p.binding_version,p_operation,'other',subject,p.mode_version)
      and e.kind='grant' and e.holder_person_id<>subject
      and e.scope_from<=p.period_start and e.scope_until>=p.period_end
      and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version;
  if n<>1 or not private.attendance_v2_ordinary_payroll_setup_is_current(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.payroll_version,p.binding_version,p.rate_version,grant_pin,p.mode_version,p.period_start,p.period_end,p_at) then return null; end if;

  g:=private.attendance_v2_privilege_current_event(grant_pin,p_at);
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
  -- The retained responsible can have been initially appointed in setup-only.
  -- Only the new payroll grants/case must match the current formal epoch.
  if g.version is null or issuer.version is null or issuer.kind<>'responsible' or
    (issuer.organization_id,issuer.employer_id) is distinct from (p.organization_id,p.employer_id)
    or issuer.holder_person_id<>g.issued_by_person_id
    or not private.attendance_v2_privilege_binding_is_current(g.binding_version,p_at)
    or not private.attendance_v2_privilege_binding_is_current(issuer.binding_version,p_at)
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=issuer.binding_version and b.office_id=p.office_id)
    or not exists(select 1 from public.organization_members m where (m.organization_id,m.user_id)=(p.organization_id,p_actor))
    or not exists(select 1 from public.organization_members m where (m.organization_id,m.user_id)=(p.organization_id,issuer.holder_actor_id))
    or not exists(select 1 from auth.users u where u.id=p_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
    or not exists(select 1 from auth.users u where u.id=issuer.holder_actor_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at))
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,p_actor,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
    or not private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,issuer.holder_person_id,
      issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,p_at) then return null; end if;
  return pg_catalog.jsonb_build_object('grantVersion',g.version,'personId',g.holder_person_id,
    'responsibleVersion',issuer.version,'responsibleActor',issuer.holder_actor_id);
end
$$;

create function private.attendance_v2_ordinary_payroll_use(p private.attendance_v2_ordinary_payroll_cases,p_operation text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb; t timestamptz; current_confirmation jsonb;
begin
  t:=pg_catalog.clock_timestamp();
  proof:=private.attendance_v2_ordinary_payroll_authority(p,auth.uid(),p_operation,t);
  if proof is null then return null; end if;
  perform 1 from public.organization_members m where m.organization_id=p.organization_id and
    m.user_id in (auth.uid(),(proof->>'responsibleActor')::uuid) order by m.user_id for share;
  perform 1 from auth.users u where u.id in (auth.uid(),(proof->>'responsibleActor')::uuid) order by u.id for share;
  t:=pg_catalog.clock_timestamp();
  if private.attendance_v2_ordinary_payroll_authority(p,auth.uid(),p_operation,t) is distinct from proof then return null; end if;
  current_confirmation:=private.attendance_v2_privilege_read_candidate(p.organization_id,p.employer_id,(proof->>'grantVersion')::bigint,
    p.binding_version,p_operation,'other',p.period_start,p.period_end,p.mode_version,(t at time zone 'Asia/Tokyo')::date);
  if (current_confirmation->>'designationVersion')::bigint is distinct from (proof->>'responsibleVersion')::bigint then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(t)
    or private.attendance_v2_ordinary_payroll_authority(p,auth.uid(),p_operation,t) is distinct from proof then return null; end if;
  return proof;
end
$$;

-- Actual maintenance route: freezes the verified packet only. No permission,
-- approval, result, file publication or legal classification from raw seconds.
create function private.record_attendance_v2_ordinary_payroll_case(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_binding bigint,p_payroll bigint,
  p_period_start date,p_close_version bigint,p_rate_version bigint,
  p_classification text,p_nonwork_pay text,p_other_pay text,p_source_id uuid,p_fingerprint text,
  p_review_actor uuid,p_final_actor uuid,p_release_actor uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; t timestamptz; a jsonb; b jsonb; f jsonb; ready uuid;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_period_start is null or not pg_catalog.isfinite(p_period_start) or extract(day from p_period_start)<>1
    or p_source_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or (p_classification,p_nonwork_pay,p_other_pay) is distinct from ('ordinary-only','none-confirmed','none-confirmed')
    or p_expires is null or not pg_catalog.isfinite(p_expires)
    or p_review_actor is null or p_final_actor is null or p_release_actor is null
    or p_review_actor=p_final_actor or p_final_actor=p_release_actor or p_review_actor=p_release_actor then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select o.state_version into c.mode_version from private.attendance_v2_office_controls o
    where o.organization_id=p_org and o.mode='formal' for share;
  if c.mode_version is null then return null; end if;
  c.organization_id:=p_org;c.employer_id:=p_employer;c.office_id:=p_office;c.staff_id:=p_staff;
  c.binding_version:=p_binding;c.payroll_version:=p_payroll;c.period_start:=p_period_start;
  c.period_end:=(p_period_start+interval '1 month')::date;c.close_result_version:=p_close_version;c.rate_version:=p_rate_version;
  c.classification:=p_classification;c.nonwork_pay:=p_nonwork_pay;c.other_pay:=p_other_pay;
  c.closure:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_staff,p_period_start,p_close_version);
  if c.closure is null or private.attendance_v2_ordinary_payroll_line(c) is null then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if p_expires<=t or p_expires>t+interval '15 minutes' or
    (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date then return null; end if;
  a:=private.attendance_v2_ordinary_payroll_authority(c,p_review_actor,'payroll-finalize',t);
  b:=private.attendance_v2_ordinary_payroll_authority(c,p_final_actor,'payroll-finalize',t);
  f:=private.attendance_v2_ordinary_payroll_authority(c,p_release_actor,'payroll-export-formal',t);
  if a is null or b is null or f is null
    or private.attendance_v2_ordinary_payroll_authority(c,p_review_actor,'payroll-view-simulation',t)->>'personId' is distinct from a->>'personId'
    or private.attendance_v2_ordinary_payroll_authority(c,p_final_actor,'payroll-view-simulation',t)->>'personId' is distinct from b->>'personId'
    or private.attendance_v2_ordinary_payroll_authority(c,p_release_actor,'payroll-view-simulation',t)->>'personId' is distinct from f->>'personId'
    or a->>'personId'=b->>'personId' or b->>'personId'=f->>'personId' or a->>'personId'=f->>'personId' then return null; end if;
  insert into private.attendance_v2_ordinary_payroll_cases(organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,
    period_start,period_end,mode_version,close_result_version,rate_version,closure,classification,nonwork_pay,other_pay,source_id,source_fingerprint,
    review_actor,final_actor,release_actor,review_person,final_person,release_person,recorded_at,expires_at)
    values(p_org,p_employer,p_office,p_staff,p_binding,p_payroll,p_period_start,c.period_end,c.mode_version,p_close_version,p_rate_version,c.closure,
      p_classification,p_nonwork_pay,p_other_pay,p_source_id,p_fingerprint,p_review_actor,p_final_actor,p_release_actor,
      (a->>'personId')::uuid,(b->>'personId')::uuid,(f->>'personId')::uuid,t,p_expires) returning case_id into ready;
  if pg_catalog.clock_timestamp()>=p_expires then raise check_violation; end if;
  return ready;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;

revoke all on function private.attendance_v2_ordinary_payroll_line(private.attendance_v2_ordinary_payroll_cases),
  private.attendance_v2_ordinary_payroll_authority(private.attendance_v2_ordinary_payroll_cases,uuid,text,timestamptz),
  private.attendance_v2_ordinary_payroll_use(private.attendance_v2_ordinary_payroll_cases,text),
  private.record_attendance_v2_ordinary_payroll_case(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz)
  from public, anon, authenticated, service_role, mcp_import;
create function private.attendance_v2_ordinary_payroll_lock(p_org uuid,p_case uuid,p_write boolean)
returns private.attendance_v2_ordinary_payroll_cases language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; t timestamptz;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null then return null; end if;
  select * into c from private.attendance_v2_ordinary_payroll_cases w where (w.organization_id,w.case_id)=(p_org,p_case);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls o
    where (o.organization_id,o.state_version,o.mode)=(p_org,c.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  -- Match the actual browser principal’s current selector inside this
  -- transaction, without deriving any business authority from the profile.
  perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org
    and x.deleted_at is null for share;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(t) then return null; end if;
  return c;
end
$$;

create function private.attendance_v2_ordinary_payroll_release_current(p private.attendance_v2_ordinary_payroll_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare l private.attendance_v2_ordinary_payroll_releases%rowtype; t timestamptz;
begin
  select * into l from private.attendance_v2_ordinary_payroll_releases w where w.case_id=p.case_id;
  if not found or (l.actor_id,l.person_id) is distinct from (p.release_actor,p.release_person) then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=p.organization_id and m.user_id=l.actor_id for share;
  perform 1 from auth.users u where u.id=l.actor_id for share;
  t:=pg_catalog.clock_timestamp();
  return
    (private.attendance_v2_ordinary_payroll_authority(p,l.actor_id,'payroll-export-formal',t)->>'grantVersion')::bigint
      is not distinct from l.export_grant_version and
    (private.attendance_v2_ordinary_payroll_authority(p,l.actor_id,'payroll-view-simulation',t)->>'grantVersion')::bigint
      is not distinct from l.view_grant_version;
end
$$;

create function private.attendance_v2_ordinary_payroll_audit(
  p private.attendance_v2_ordinary_payroll_cases,p_action text,p_request uuid
) returns void language sql volatile security invoker set search_path='' as $$
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p.organization_id,auth.uid(),'attendance_v2.ordinary-payroll.'||p_action,'attendance_v2_ordinary_payroll',
      p.case_id::text,auth.jwt()->>'session_id',p_request::text,'success',
      pg_catalog.jsonb_build_object('verificationOnly',true,'attendanceCloseVersion',p.close_result_version,'rateRevision',p.rate_version));
$$;

create function private.attendance_v2_ordinary_payroll_decision(
  c private.attendance_v2_ordinary_payroll_cases,p_view jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare step text; action_id uuid; step_id uuid; person uuid; capability jsonb;
begin
  if p_view is null or pg_catalog.clock_timestamp()>=c.expires_at then return null; end if;
  if auth.uid()=c.review_actor and not exists(select 1 from private.attendance_v2_ordinary_payroll_reviews r where r.case_id=c.case_id) then
    step:='review'; action_id:=c.review_action_id;step_id:=c.review_id;person:=c.review_person;
  elsif auth.uid()=c.final_actor and exists(select 1 from private.attendance_v2_ordinary_payroll_reviews r where r.case_id=c.case_id)
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id) then
    step:='finalize';action_id:=c.case_id;step_id:=c.final_id;person:=c.final_person;
  elsif auth.uid()=c.release_actor and exists(select 1 from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id)
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_releases r where r.case_id=c.case_id) then
    step:='release';action_id:=c.release_action_id;step_id:=c.release_id;person:=c.release_person;
  else return null; end if;
  capability:=private.attendance_v2_ordinary_payroll_use(c,case when step='release' then 'payroll-export-formal' else 'payroll-finalize' end);
  if capability is null or (capability->>'personId')::uuid is distinct from person
    or (p_view->>'personId')::uuid is distinct from person or pg_catalog.clock_timestamp()>=c.expires_at then return null; end if;
  return pg_catalog.jsonb_build_object('stage',step,'proofActionId',action_id,'reviewId',step_id,
    'expiresAt',c.expires_at,'canReauthenticateWithPassword',public.current_user_has_password());
end
$$;

create function public.read_attendance_v2_ordinary_payroll(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; outcome private.attendance_v2_ordinary_payroll_results%rowtype;
  v jsonb; calc jsonb; issue jsonb; retr jsonb; stage jsonb; amount jsonb; pins jsonb;
  put_ready boolean:=false; id_to_get uuid; live_release boolean;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,false);
  if c.case_id is null then return '{"status":"denied"}'::jsonb; end if;
  v:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
  if v is not null then calc:=private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate'); end if;
  issue:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  retr:=private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output');
  stage:=private.attendance_v2_ordinary_payroll_decision(c,v);
  if v is null and issue is null and retr is null then return '{"status":"denied"}'::jsonb; end if;
  select * into outcome from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id;
  pins:=pg_catalog.jsonb_build_object('periodStart',c.period_start,'attendanceCloseVersion',c.close_result_version,'rateRevision',c.rate_version);
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if amount is null then
    if outcome.case_id is not null and v is not null and
      private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is not distinct from v then
      return pg_catalog.jsonb_build_object('status','historical','confirmedWorkedSeconds',outcome.worked_seconds,
        'hourlyYen',outcome.hourly_yen,'grossYen',outcome.gross_yen)||pins;
    end if;
    return '{"status":"held"}'::jsonb;
  end if;
  if outcome.case_id is null and (v is null or (calc is null and stage is null)) then return '{"status":"held"}'::jsonb; end if;
  if outcome.case_id is not null then
    live_release:=private.attendance_v2_ordinary_payroll_release_current(c);
    if live_release and issue is not null and auth.uid()<>c.release_actor and (issue->>'personId')::uuid<>c.release_person then
      put_ready:=not exists(select 1 from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=c.case_id);
    end if;
    if live_release and retr is not null then
      select i.issuance_id into id_to_get from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=c.case_id
        and i.actor_id<>auth.uid() and i.person_id<>(retr->>'personId')::uuid
        and c.release_actor<>auth.uid() and c.release_person<>(retr->>'personId')::uuid;
    end if;
  end if;
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    or (v is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from v)
    or (calc is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate') is distinct from calc)
    or (put_ready and private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from issue)
    or (id_to_get is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output') is distinct from retr)
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount then return '{"status":"held"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status',case when outcome.case_id is null then 'unfinalized' else 'finalized' end,
    'caseId',c.case_id,'amount',case when v is null then null::jsonb else amount end,
    'decision',stage,'canIssue',put_ready,'downloadableIssuanceId',id_to_get)||pins;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.confirm_attendance_v2_ordinary_payroll(
  p_organization_id uuid,p_case_id uuid,p_stage text,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; v jsonb; capability jsonb; stage jsonb; amount jsonb;
  operation text; recorded timestamptz; proof_case uuid;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or p_stage is null or p_stage not in ('review','finalize','release') then return '{"status":"denied"}'::jsonb; end if;
  v:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
  stage:=private.attendance_v2_ordinary_payroll_decision(c,v);
  if stage is null or stage->>'stage' is distinct from p_stage or (stage->>'reviewId')::uuid is distinct from p_review_id
    or (stage->>'canReauthenticateWithPassword')::boolean is distinct from true then return '{"status":"held"}'::jsonb; end if;
  operation:=case when p_stage='release' then 'payroll-export-formal' else 'payroll-finalize' end;
  capability:=private.attendance_v2_ordinary_payroll_use(c,operation);
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if capability is null or amount is null then return '{"status":"held"}'::jsonb; end if;

  proof_case:=(stage->>'proofActionId')::uuid;
  if p_reauth_token is null or p_reauth_token !~ '^[A-Za-z0-9_-]{43}$' then return '{"status":"held"}'::jsonb; end if;
  -- Lock the single existing proof before sampling freshness and calling the
  -- shared token consumer; any downstream refusal undoes the consumption.
  perform 1 from public.reauth_grants g where g.user_id=auth.uid() and g.auth_session_id=auth.jwt()->>'session_id'
    and g.purpose='attendance_v2_privilege_decision' and g.attendance_v2_organization_id=c.organization_id
    and g.attendance_v2_decision_id=proof_case and g.attendance_v2_review_id=p_review_id
    and g.attendance_v2_mode_version is null and g.used_at is null
    and g.token_hash=pg_catalog.encode(extensions.digest(p_reauth_token,'sha256'),'hex') for update;
  if not found or not private.consume_attendance_v2_bound_reauth(
    'attendance_v2_privilege_decision',c.organization_id,proof_case,null::bigint,p_review_id,p_reauth_token)
    then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from v
    or private.attendance_v2_ordinary_payroll_use(c,operation) is distinct from capability
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount then raise check_violation; end if;
  recorded:=pg_catalog.clock_timestamp();
  if recorded>=c.expires_at then raise check_violation; end if;
  if p_stage='review' then
    insert into private.attendance_v2_ordinary_payroll_reviews(case_id,actor_id,person_id,review_id,finalize_grant_version,view_grant_version,recorded_at)
      values(c.case_id,auth.uid(),c.review_person,p_review_id,(capability->>'grantVersion')::bigint,(v->>'grantVersion')::bigint,recorded);
  elsif p_stage='finalize' then
    insert into private.attendance_v2_ordinary_payroll_results(case_id,actor_id,person_id,review_id,finalize_grant_version,view_grant_version,
      close_result_version,rate_version,worked_seconds,hourly_yen,gross_yen,recorded_at)
      values(c.case_id,auth.uid(),c.final_person,p_review_id,(capability->>'grantVersion')::bigint,(v->>'grantVersion')::bigint,
        c.close_result_version,c.rate_version,(amount->>'confirmedWorkedSeconds')::integer,(amount->>'hourlyYen')::integer,(amount->>'grossYen')::bigint,recorded);
  else
    insert into private.attendance_v2_ordinary_payroll_releases(case_id,actor_id,person_id,review_id,export_grant_version,view_grant_version,
      template_revision,recorded_at)
      values(c.case_id,auth.uid(),c.release_person,p_review_id,(capability->>'grantVersion')::bigint,(v->>'grantVersion')::bigint,
        'ordinary-payroll-seconds-v1',recorded);
  end if;
  perform private.attendance_v2_ordinary_payroll_audit(c,p_stage,p_review_id);
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from v
    or private.attendance_v2_ordinary_payroll_use(c,operation) is distinct from capability
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount or pg_catalog.clock_timestamp()>=c.expires_at
    then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status',case p_stage when 'review' then 'reviewed' when 'finalize' then 'finalized' else 'released' end);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;
create function public.issue_attendance_v2_ordinary_payroll_csv(
  p_organization_id uuid,p_case_id uuid,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; issuance private.attendance_v2_ordinary_payroll_issuances%rowtype; e jsonb; amount jsonb;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or p_request_id is null then return '{"status":"denied"}'::jsonb; end if;
  e:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  if e is null or auth.uid()=c.release_actor or (e->>'personId')::uuid=c.release_person then return '{"status":"denied"}'::jsonb; end if;
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if amount is null or not private.attendance_v2_ordinary_payroll_release_current(c) then return '{"status":"held"}'::jsonb; end if;
  select * into issuance from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=c.case_id;
  if found then
    if (issuance.actor_id,issuance.person_id,issuance.request_id,issuance.export_grant_version) is distinct from
        (auth.uid(),(e->>'personId')::uuid,p_request_id,(e->>'grantVersion')::bigint) then return '{"status":"held"}'::jsonb; end if;
  else
    insert into private.attendance_v2_ordinary_payroll_issuances(case_id,actor_id,person_id,request_id,export_grant_version,template_revision,recorded_at)
      values(c.case_id,auth.uid(),(e->>'personId')::uuid,p_request_id,(e->>'grantVersion')::bigint,
        'ordinary-payroll-seconds-v1',pg_catalog.clock_timestamp());
    perform private.attendance_v2_ordinary_payroll_audit(c,'issue',p_request_id);
  end if;
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from e
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount
    or not private.attendance_v2_ordinary_payroll_release_current(c) then raise check_violation; end if;
  return '{"status":"issued"}'::jsonb;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

create function public.retrieve_attendance_v2_ordinary_payroll_csv(
  p_organization_id uuid,p_case_id uuid,p_issuance_id uuid,p_request_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; issuance private.attendance_v2_ordinary_payroll_issuances%rowtype;
  outcome private.attendance_v2_ordinary_payroll_results%rowtype; prior private.attendance_v2_ordinary_payroll_retrievals%rowtype;
  e jsonb; amount jsonb;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,true);
  if c.case_id is null or p_request_id is null or p_issuance_id is null then return '{"status":"denied"}'::jsonb; end if;
  e:=private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output');
  if e is null or auth.uid()=c.release_actor or (e->>'personId')::uuid=c.release_person then return '{"status":"denied"}'::jsonb; end if;
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if amount is null or not private.attendance_v2_ordinary_payroll_release_current(c) then return '{"status":"held"}'::jsonb; end if;
  select * into issuance from private.attendance_v2_ordinary_payroll_issuances i
    where (i.case_id,i.issuance_id)=(c.case_id,p_issuance_id);
  if not found or issuance.actor_id=auth.uid() or issuance.person_id=(e->>'personId')::uuid then return '{"status":"denied"}'::jsonb; end if;
  select * into outcome from private.attendance_v2_ordinary_payroll_results r
    where (r.case_id,r.close_result_version,r.rate_version)=(c.case_id,c.close_result_version,c.rate_version);
  if not found or (outcome.worked_seconds,outcome.hourly_yen,outcome.gross_yen) is distinct from
    ((amount->>'confirmedWorkedSeconds')::integer,(amount->>'hourlyYen')::integer,(amount->>'grossYen')::bigint)
    then return '{"status":"held"}'::jsonb; end if;
  select * into prior from private.attendance_v2_ordinary_payroll_retrievals a where (a.actor_id,a.request_id)=(auth.uid(),p_request_id);
  if found then
    if (prior.issuance_id,prior.person_id,prior.retrieval_grant_version) is distinct from
      (p_issuance_id,(e->>'personId')::uuid,(e->>'grantVersion')::bigint) then return '{"status":"held"}'::jsonb; end if;
  else
    insert into private.attendance_v2_ordinary_payroll_retrievals(issuance_id,actor_id,person_id,request_id,retrieval_grant_version,recorded_at)
      values(p_issuance_id,auth.uid(),(e->>'personId')::uuid,p_request_id,(e->>'grantVersion')::bigint,pg_catalog.clock_timestamp());
    perform private.attendance_v2_ordinary_payroll_audit(c,'retrieve',p_request_id);
  end if;
  if private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output') is distinct from e
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount
    or not private.attendance_v2_ordinary_payroll_release_current(c) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','retrieved','caseId',c.case_id,'issuanceId',issuance.issuance_id,
    'recordId',outcome.record_id,'confirmedWorkedSeconds',outcome.worked_seconds,'grossYen',outcome.gross_yen,
    'templateRevision',issuance.template_revision);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

-- Protected reconciliation only. No file or monetary value; exact linkage
-- for audit/QA, with forced RLS and no new application or admin receive path.
create function private.attendance_v2_ordinary_payroll_receipt(p_org uuid,p_case uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select pg_catalog.jsonb_build_object('recordId',r.record_id,'issuanceId',i.issuance_id,
    'attendanceCloseVersion',r.close_result_version,'rateRevision',r.rate_version,'templateRevision',i.template_revision)
    from private.attendance_v2_ordinary_payroll_cases c
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=c.case_id
    join private.attendance_v2_ordinary_payroll_issuances i on i.case_id=c.case_id
    where (c.organization_id,c.case_id)=(p_org,p_case);
$$;

revoke all on function private.attendance_v2_ordinary_payroll_lock(uuid,uuid,boolean),
  private.attendance_v2_ordinary_payroll_release_current(private.attendance_v2_ordinary_payroll_cases),
  private.attendance_v2_ordinary_payroll_audit(private.attendance_v2_ordinary_payroll_cases,text,uuid),
  private.attendance_v2_ordinary_payroll_decision(private.attendance_v2_ordinary_payroll_cases,jsonb),
  private.attendance_v2_ordinary_payroll_receipt(uuid,uuid),
  public.read_attendance_v2_ordinary_payroll(uuid,uuid),
  public.confirm_attendance_v2_ordinary_payroll(uuid,uuid,text,uuid,text),
  public.issue_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid),
  public.retrieve_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll(uuid,uuid),
  public.confirm_attendance_v2_ordinary_payroll(uuid,uuid,text,uuid,text),
  public.issue_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid),
  public.retrieve_attendance_v2_ordinary_payroll_csv(uuid,uuid,uuid,uuid) to authenticated;
