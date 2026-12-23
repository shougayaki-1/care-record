-- #292/#288: seal one completed JST month from exact approved actual/non-work
-- days. This connects the existing #203 attendance ledger, not payroll or V1.
create table private.attendance_v2_month_close_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  period_start date not null check(period_start between date '1000-01-01' and date '9999-11-01' and extract(day from period_start)=1),
  binding_version bigint not null check(binding_version between 1 and 9007199254740991),
  read_grant bigint not null check(read_grant between 1 and 9007199254740991),
  finalize_grant bigint not null check(finalize_grant between 1 and 9007199254740991 and finalize_grant<>read_grant),
  operator_id uuid not null, mode_version bigint not null check(mode_version between 1 and 9007199254740991),
  office_label text not null check(office_label=pg_catalog.btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  recorded_at timestamptz not null, expires_at timestamptz not null
    check(expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
  recorded_by_role name not null
);
create table private.attendance_v2_month_close_artifacts (
  result_version bigint primary key check(result_version between 1 and 9007199254740991),
  case_id uuid not null unique references private.attendance_v2_month_close_cases(case_id),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  period_start date not null, period_end_exclusive date not null check(period_end_exclusive=(period_start+interval '1 month')::date),
  mode_version bigint not null check(mode_version between 1 and 9007199254740991),
  head_version bigint not null check(head_version between 1 and 9007199254740991),
  days jsonb not null check(pg_catalog.jsonb_typeof(days)='array'
    and pg_catalog.jsonb_array_length(days)=period_end_exclusive-period_start),
  sealed_at timestamptz not null
);
alter table private.attendance_v2_month_close_cases enable row level security;
alter table private.attendance_v2_month_close_cases force row level security;
alter table private.attendance_v2_month_close_artifacts enable row level security;
alter table private.attendance_v2_month_close_artifacts force row level security;
revoke all on private.attendance_v2_month_close_cases,private.attendance_v2_month_close_artifacts
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_month_close_cases_immutable before update or delete or truncate
  on private.attendance_v2_month_close_cases for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_month_close_artifacts_immutable before update or delete or truncate
  on private.attendance_v2_month_close_artifacts for each statement execute function private.attendance_v2_privilege_immutable();

-- Scoped auth only, not a new grant path. Read and finalize both go through
-- the native exact #201 authorizer, against the same worker binding and mode.
create function private.attendance_v2_month_close_grants(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb; b jsonb; clock_at timestamptz; today date; month_end date; scope private.attendance_v2_privilege_bindings%rowtype;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is distinct from c.operator_id
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=c.organization_id and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)
    =(c.organization_id,c.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  -- Bind only this browser's selected organization. The two dedicated
  -- native grants below still determine whether this person can close.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=c.organization_id
    and p.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id=c.operator_id for share;
  if not found then return null; end if;
  perform 1 from public.organization_members g where (g.organization_id,g.user_id)=(c.organization_id,c.operator_id) for share;
  if not found then return null; end if;
  clock_at:=pg_catalog.clock_timestamp();
  today:=(clock_at at time zone 'Asia/Tokyo')::date;
  month_end:=(c.period_start+interval '1 month')::date;
  if month_end>today or not exists(select 1 from auth.users u where u.id=c.operator_id and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=clock_at)) then return null; end if;
  select * into scope from private.attendance_v2_privilege_bindings s where
    (s.version,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_kind)
      =(c.binding_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker');
  if not found or not private.attendance_v2_privilege_binding_is_current(c.binding_version,clock_at) then return null; end if;
  a:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,c.read_grant,c.binding_version,
    'attendance-view-detail','other',c.period_start,month_end,c.mode_version,today);
  b:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,c.finalize_grant,c.binding_version,
    'attendance-finalize','other',c.period_start,month_end,c.mode_version,today);
  if a is null or b is null or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
    or a->'designationVersion' is distinct from b->'designationVersion' then return null; end if;
  return pg_catalog.jsonb_build_object('read',a,'finalize',b);
end $$;

create function private.record_attendance_v2_month_close_case(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_period_start date,
  p_read_grant bigint,p_finalize_grant bigint,p_office_label text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_privilege_events%rowtype; f private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype; m bigint; t timestamptz; fin date; cid uuid;
begin
  if p_org is null or p_employer is null or p_office is null or p_worker is null
    or p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 or p_office_label is null then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select state_version into m from private.attendance_v2_office_controls x where (x.organization_id,x.mode)=(p_org,'formal') for share;
  if m is null then return null; end if;
  t:=pg_catalog.clock_timestamp(); fin:=(p_period_start+interval '1 month')::date;
  if fin>(t at time zone 'Asia/Tokyo')::date or p_expires is null or not pg_catalog.isfinite(p_expires)
    or p_expires<=t or p_expires>t+interval '30 minutes' then return null; end if;
  r:=private.attendance_v2_privilege_current_event(p_read_grant,t);
  f:=private.attendance_v2_privilege_current_event(p_finalize_grant,t);
  if r.version is null or f.version is null or (r.organization_id,r.employer_id,r.kind,r.operation,r.relation)
    is distinct from (p_org,p_employer,'grant','attendance-view-detail','other')
    or (f.organization_id,f.employer_id,f.kind,f.operation,f.relation,f.binding_version,f.holder_actor_id)
    is distinct from (p_org,p_employer,'grant','attendance-finalize','other',r.binding_version,r.holder_actor_id)
    or p_period_start<r.scope_from or p_period_start<f.scope_from or fin>r.scope_until or fin>f.scope_until then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings s where
    (s.version,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_kind)
      =(r.binding_version,p_org,p_employer,p_office,p_worker,'worker');
  if not found or not private.attendance_v2_privilege_binding_is_current(r.binding_version,t) then return null; end if;
  insert into private.attendance_v2_month_close_cases(organization_id,employer_id,office_id,worker_id,period_start,binding_version,
    read_grant,finalize_grant,operator_id,mode_version,office_label,recorded_at,expires_at,recorded_by_role)
    values(p_org,p_employer,p_office,p_worker,p_period_start,b.version,r.version,f.version,r.holder_actor_id,m,
      p_office_label,t,p_expires,session_user) returning case_id into cid;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,outcome)
    values(p_org,'attendance_v2.month_close.intake','attendance_v2_month_close_case',cid::text,'success');
  return cid;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

-- Keep the approval's actual employment lineage. A current close grant on
-- the same person is not proof that it covers a different assignment or
-- employment revision of an earlier approved day.
create function private.attendance_v2_month_close_work_day(
  p_day date,p_actual jsonb,p_expected_assignment bigint,p_expected_employment bigint
) returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare sec bigint;
begin
  if p_actual->>'status' is distinct from 'approved' or p_actual->'workDate' is distinct from pg_catalog.to_jsonb(p_day)
    or p_expected_assignment<=0 or p_expected_employment<=0
    or p_actual->'assignmentVersion' is distinct from pg_catalog.to_jsonb(p_expected_assignment)
    or p_actual->'employmentVersion' is distinct from pg_catalog.to_jsonb(p_expected_employment)
    or pg_catalog.jsonb_typeof(p_actual->'workedSeconds') is distinct from 'number'
    or p_actual->>'workedSeconds' !~ '^[1-9][0-9]{0,4}$'
    or pg_catalog.jsonb_typeof(p_actual->'approvalVersion') is distinct from 'number'
    or pg_catalog.jsonb_typeof(p_actual->'sourceRevision') is distinct from 'number'
    or pg_catalog.jsonb_typeof(p_actual->'selectionRevision') is distinct from 'number'
    or pg_catalog.jsonb_typeof(p_actual->'selectionHeadVersion') is distinct from 'number'
    then return null; end if;
  sec:=(p_actual->>'workedSeconds')::bigint;
  if sec>86400 then return null; end if;
  return pg_catalog.jsonb_build_object('day',p_day,'state','work','approvedRevision',p_actual->'approvalVersion',
    'sourceRevision',p_actual->'sourceRevision','settingRevision',p_actual->'selectionRevision',
    'settingHeadVersion',p_actual->'selectionHeadVersion','assignmentVersion',p_actual->'assignmentVersion',
    'employmentVersion',p_actual->'employmentVersion','confirmedWorkedSeconds',sec);
end $$;

-- Return missing states without a partial total. Treat a contradictory
-- signed non-work receipt and an approved workday as incomplete, never choose
-- one based on availability. Both inputs use the native producer boundaries.
create function private.attendance_v2_month_close_manifest(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  day date; finish date; actual jsonb; zero_day jsonb; row_payload jsonb; entries jsonb:='[]'::jsonb;
  b private.attendance_v2_privilege_bindings%rowtype; total bigint:=0; missing int:=0;
begin
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  if not found then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings s where
    (s.version,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_kind)
      =(c.binding_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker');
  if not found or not private.attendance_v2_privilege_binding_is_current(c.binding_version,pg_catalog.clock_timestamp())
    then return null; end if;
  finish:=(c.period_start+interval '1 month')::date;
  day:=c.period_start;
  while day<finish loop
    row_payload:=null;
    actual:=private.read_attendance_v2_approved_manual_day(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version);
    if actual->>'status'='approved' then
      if not exists(select 1 from private.attendance_v2_nonwork_cases n
        join private.attendance_v2_nonwork_confirmations f using(case_id)
        where (n.organization_id,n.employer_id,n.office_id,n.worker_id,n.work_date,n.mode_version)
          =(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version)
        and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=n.case_id))
      then
        row_payload:=private.attendance_v2_month_close_work_day(day,actual,b.assignment_version,b.employment_version);
      end if;
    else
      zero_day:=private.read_attendance_v2_confirmed_nonwork_day(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version);
      if (zero_day->>'assignmentVersion',zero_day->>'employmentVersion') is not distinct from
        (b.assignment_version::text,b.employment_version::text) then row_payload:=zero_day; end if;
    end if;
    if row_payload is null then
      missing:=missing+1;
      row_payload:=pg_catalog.jsonb_build_object('day',day,'state','unconfirmed');
    else
      total:=total+(row_payload->>'confirmedWorkedSeconds')::bigint;
    end if;
    entries:=entries||pg_catalog.jsonb_build_array(row_payload);
    day:=day+1;
  end loop;
  return pg_catalog.jsonb_build_object('days',entries,'missingDays',missing,
    'confirmedWorkedSeconds',case when missing=0 then total end);
end $$;

create function private.attendance_v2_month_close_hash(p jsonb)
returns text language sql immutable strict security invoker set search_path='' as $$
  select pg_catalog.encode(extensions.digest(p::text,'sha256'),'hex')
$$;

-- Dedicated downstream reader. The caller needs its own exact permissions in
-- the same transaction; the runtime cannot execute this function directly.
-- Preserve old sealed rows on reopen/withdraw/stop, but never issue them as
-- current or reinterpret them as ordinary wages.
create function private.read_attendance_v2_confirmed_month_artifact(
  p_organization_id uuid,p_employer_id uuid,p_office_id uuid,p_staff_id uuid,p_period_start date,p_expected_result_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s record; a private.attendance_v2_month_close_artifacts%rowtype; c private.attendance_v2_month_close_cases%rowtype; v jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer_id for share;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_organization_id and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls o where (o.organization_id,o.mode)=(p_organization_id,'formal') for share;
  if not found then return null; end if;
  select * into s from private.read_attendance_v2_sealed_attendance_result(p_organization_id,p_staff_id,p_period_start);
  if not found or s.result_version is distinct from p_expected_result_version then return null; end if;
  select * into a from private.attendance_v2_month_close_artifacts x where
    (x.result_version,x.head_version,x.mode_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start)
      =(s.result_version,s.head_version,s.mode_version,p_organization_id,p_employer_id,p_office_id,p_staff_id,p_period_start);
  if not found then return null; end if;
  select * into strict c from private.attendance_v2_month_close_cases q where q.case_id=a.case_id;
  v:=private.attendance_v2_month_close_manifest(c);
  if v->'days' is distinct from a.days or v->>'missingDays' is distinct from '0'
    or (v->>'confirmedWorkedSeconds')::bigint is distinct from s.confirmed_worked_seconds
    or not exists(select 1 from private.read_attendance_v2_sealed_attendance_result(p_organization_id,p_staff_id,p_period_start) x
      where (x.result_version,x.head_version,x.mode_version)=(s.result_version,s.head_version,s.mode_version))
  then return null; end if;
  return pg_catalog.jsonb_build_object('organizationId',a.organization_id,'employerId',a.employer_id,'officeId',a.office_id,
    'staffId',a.worker_id,'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,
    'modeVersion',s.mode_version,'headVersion',s.head_version,'resultVersion',s.result_version,
    'inputRevision',s.input_revision,'ruleRevision',s.rule_revision,'resultRevision',s.result_revision,
    'sourceRevision',s.source_revision,'confirmedWorkedSeconds',s.confirmed_worked_seconds,'days',a.days);
exception when no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_month_close_state(p_org uuid,p_case uuid,p_writing boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; h private.attendance_v2_close_heads%rowtype;
  v jsonb; auth_pin jsonb; finish date; label text; display_days jsonb;
begin
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases q
    where (q.organization_id,q.case_id,q.operator_id)=(p_org,p_case,auth.uid());
  if not found then return null; end if;
  if p_writing then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  auth_pin:=private.attendance_v2_month_close_grants(c);
  if auth_pin is null then return null; end if;
  finish:=(c.period_start+interval '1 month')::date;
  select * into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
      =(p_org,c.worker_id,'attendance',c.period_start,finish);
  -- #203's primary key predates an office/employer column. Never adopt an
  -- unknown prior scope or disclose a result that belongs to another office.
  if h.head_version is not null and
    (h.last_sealed_result_version is null or not exists(select 1 from private.attendance_v2_month_close_artifacts x where
      (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive)
        =(h.last_sealed_result_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,finish)))
  then return '{"status":"held"}'::jsonb; end if;
  if h.state='finalized' then
    if private.read_attendance_v2_confirmed_month_artifact(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,h.active_result_version)
      is null or private.attendance_v2_month_close_grants(c) is distinct from auth_pin then return '{"status":"held"}'::jsonb; end if;
    return '{"status":"finalized"}'::jsonb;
  end if;
  if pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  v:=private.attendance_v2_month_close_manifest(c);
  if v is null then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.btrim(s.name) into label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(c.organization_id,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null;
  if label is null or char_length(label) not between 1 and 100 or label ~ '[[:cntrl:]]'
    or private.attendance_v2_month_close_grants(c) is distinct from auth_pin
    or pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('day',d->'day','state',d->'state',
    'confirmedWorkedSeconds',d->'confirmedWorkedSeconds') order by ord) into display_days
    from pg_catalog.jsonb_array_elements(v->'days') with ordinality days(d,ord);
  return pg_catalog.jsonb_build_object('status',case when v->>'missingDays'='0' then 'ready' else 'incomplete' end,
    'caseId',c.case_id,'reviewId',c.review_id,'periodStart',c.period_start,'periodEndExclusive',finish,
    'workerLabel',label,'officeLabel',c.office_label,'expiresAt',c.expires_at,'days',display_days,
    'missingDays',v->'missingDays','confirmedWorkedSeconds',v->'confirmedWorkedSeconds',
    'candidateRevision',case when v->>'missingDays'='0' then
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,auth_pin,v)) end,
    'canReauthenticateWithPassword',public.current_user_has_password());
exception when serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_month_close_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_month_close_state(p_organization_id,p_case_id,false)
$$;

create function public.confirm_attendance_v2_month_close_case(
  p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_candidate_revision text,p_proof text
) returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; state jsonb; v jsonb; finish date;
  new_result bigint; new_head bigint; old_head bigint; auth_pin jsonb;
  input_pin text; settings_pin text; result_pin text; source_pin text; sec bigint;
begin
  state:=private.attendance_v2_month_close_state(p_organization_id,p_case_id,true);
  if state->>'status' is distinct from 'ready' or state->>'reviewId' is distinct from p_review_id::text
    or state->>'candidateRevision' is distinct from p_candidate_revision
    or state->'canReauthenticateWithPassword' is distinct from 'true'::jsonb then return false; end if;
  select * into strict c from private.attendance_v2_month_close_cases q where
    (q.organization_id,q.case_id,q.review_id,q.operator_id)=(p_organization_id,p_case_id,p_review_id,auth.uid());
  if not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,c.case_id,null,c.review_id,p_proof)
    then return false; end if;
  finish:=(c.period_start+interval '1 month')::date;
  select h.head_version into old_head from private.attendance_v2_close_heads h where
    (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive)
      =(c.organization_id,c.worker_id,'attendance',c.period_start,finish) for update;
  if private.attendance_v2_month_close_state(p_organization_id,p_case_id,true) is distinct from state then raise check_violation; end if;
  auth_pin:=private.attendance_v2_month_close_grants(c);
  v:=private.attendance_v2_month_close_manifest(c);
  if v->>'missingDays' is distinct from '0' or auth_pin is null
    or private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,old_head,auth_pin,v))
      is distinct from p_candidate_revision then raise check_violation; end if;
  sec:=(v->>'confirmedWorkedSeconds')::bigint;
  input_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array('inputs-v1',c.binding_version,v->'days'));
  settings_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array('confirmed-seconds-v1',
    (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x->'settingRevision',x->'settingHeadVersion') order by n)
      from pg_catalog.jsonb_array_elements(v->'days') with ordinality q(x,n))));
  source_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array('sources-v1',v->'days'));
  result_pin:=private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array('attendance-close-v1',c.case_id,old_head,p_candidate_revision,sec));
  insert into private.attendance_v2_sealed_results(organization_id,staff_id,close_kind,period_start,period_end_exclusive,mode_version,
    input_revision,rule_revision,result_revision,source_revision,confirmed_worked_seconds)
    values(c.organization_id,c.worker_id,'attendance',c.period_start,finish,c.mode_version,
      input_pin,settings_pin,result_pin,source_pin,sec) returning result_version into new_result;
  if old_head is null then
    insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,state,active_result_version)
      values(c.organization_id,c.worker_id,'attendance',c.period_start,finish,'finalized',new_result)
      returning head_version into new_head;
  else
    update private.attendance_v2_close_heads h set state='finalized',active_result_version=new_result
      where (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.head_version)
        =(c.organization_id,c.worker_id,'attendance',c.period_start,finish,old_head) and h.state='reopened'
      returning h.head_version into new_head;
  end if;
  if new_head is null then raise check_violation; end if;
  insert into private.attendance_v2_month_close_artifacts(result_version,case_id,organization_id,employer_id,office_id,worker_id,
    period_start,period_end_exclusive,mode_version,head_version,days,sealed_at)
    values(new_result,c.case_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,
      c.period_start,finish,c.mode_version,new_head,v->'days',pg_catalog.clock_timestamp());
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(c.organization_id,auth.uid(),'attendance_v2.month_close.finalized','attendance_v2_month_close_case',c.case_id::text,
      auth.jwt()->>'session_id',p_review_id::text,'success',pg_catalog.jsonb_build_object('resultVersion',new_result,'headVersion',new_head));
  if private.attendance_v2_month_close_grants(c) is distinct from auth_pin
    or private.attendance_v2_month_close_manifest(c) is distinct from v
    or pg_catalog.clock_timestamp()>=c.expires_at then raise check_violation; end if;
  return true;
exception when no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

revoke all on function private.attendance_v2_month_close_grants(private.attendance_v2_month_close_cases),
  private.record_attendance_v2_month_close_case(uuid,uuid,uuid,uuid,date,bigint,bigint,text,timestamptz),
  private.attendance_v2_month_close_work_day(date,jsonb,bigint,bigint),
  private.attendance_v2_month_close_manifest(private.attendance_v2_month_close_cases),
  private.attendance_v2_month_close_hash(jsonb), private.read_attendance_v2_confirmed_month_artifact(uuid,uuid,uuid,uuid,date,bigint),
  private.attendance_v2_month_close_state(uuid,uuid,boolean),
  public.read_attendance_v2_month_close_case(uuid,uuid),public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_month_close_case(uuid,uuid),
  public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text) to authenticated;
