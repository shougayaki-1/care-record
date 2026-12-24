-- #288. Browser-only first-day manual submission. No implicit attendance
-- approval, no record edit, and no existing correction case is fabricated.
create table private.attendance_v2_manual_initial_submissions (
  revision bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
  receipt_id uuid not null unique default pg_catalog.gen_random_uuid(),
  request_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  worker_id uuid not null,
  actor_id uuid not null,
  legacy_staff_id uuid not null,
  work_date date not null,
  mode_version bigint not null,
  grant_version bigint not null,
  binding_version bigint not null,
  office_binding_version bigint not null,
  selection_revision bigint not null,
  selection_head_version bigint not null,
  person_pins jsonb not null,
  intervals jsonb not null check(pg_catalog.jsonb_typeof(intervals)='array'),
  provisional_worked_seconds integer not null check(provisional_worked_seconds between 1 and 86400),
  state text not null default 'pending-initial-review' check(state='pending-initial-review'),
  confirmed_by_subject_at timestamptz not null,
  unique(organization_id,employer_id,worker_id,work_date),
  unique(organization_id,actor_id,request_id)
);
alter table private.attendance_v2_manual_initial_submissions enable row level security;
alter table private.attendance_v2_manual_initial_submissions force row level security;
revoke all on table private.attendance_v2_manual_initial_submissions from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_manual_initial_submissions_immutable before update or delete or truncate
  on private.attendance_v2_manual_initial_submissions for each statement execute function private.attendance_v2_privilege_immutable();

-- Check the live Auth account separately from the browser session ledger:
-- an active canonical employment link cannot override either veto.
create function private.attendance_v2_manual_initial_session_at(p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select private.attendance_v2_privilege_session_at(p_at)
    and exists(select 1 from auth.users u where u.id=auth.uid() and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=p_at));
$$;

-- The public route accepts only the own-workspace and date, not staff/
-- employer/scope identifiers supplied by a browser. A separate #510 grant
-- and its still-valid responsible issuer are required, not the view grant.
create function private.attendance_v2_manual_initial_live_scope(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t timestamptz:=pg_catalog.clock_timestamp();
  today date:=(t at time zone 'Asia/Tokyo')::date;
  grant_count bigint; grant_pin bigint; mode_pin bigint; old_staff uuid;
  e private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  i record; proof jsonb; scope_pin jsonb; selection jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_day is null or p_day not between date '0001-01-01' and least(today,date '9999-12-30')
    or not private.attendance_v2_manual_initial_session_at(t)
  then return null; end if;
  select pg_catalog.count(*),pg_catalog.min(g.version) into grant_count,grant_pin
    from private.attendance_v2_privilege_events g
    join private.attendance_v2_manual_grant_cases event_case on event_case.decision_id=g.decision_id
      and event_case.action_kind='issue'
    where g.organization_id=p_org and g.holder_actor_id=auth.uid() and g.kind='grant' and g.active
      and g.operation='attendance-submit-own-initial' and g.relation='own'
      and p_day>=g.scope_from and p_day<g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events superseded where superseded.replaces_version=g.version);
  if grant_count<>1 then return null; end if;
  select * into strict e from private.attendance_v2_privilege_events g where g.version=grant_pin;
  perform 1 from private.attendance_v2_identity_employers where employer_id=e.employer_id for share;
  if not found then return null; end if;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c
    where c.organization_id=p_org and c.mode='formal' for share;
  if mode_pin is null then return null; end if;
  proof:=private.attendance_v2_privilege_read_candidate(p_org,e.employer_id,e.version,e.binding_version,e.operation,'own',
    p_day,p_day+1,mode_pin,today);
  if proof is null then return null; end if;
  select * into strict b from private.attendance_v2_privilege_bindings g where g.version=e.binding_version and g.binding_kind='worker';
  select a.legacy_staff_id into old_staff from private.attendance_v2_identity_revisions a where a.version=b.assignment_version;
  if old_staff is null then return null; end if;
  perform 1 from auth.users u where u.id=auth.uid() for share;
  if not found then return null; end if;
  perform 1 from public.staffs s join public.organizations o on o.id=s.organization_id and o.deleted_at is null
    join public.organization_members m on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
    where (s.id,s.organization_id,s.user_id)=(old_staff,p_org,auth.uid()) and s.archived_at is null and s.deleted_at is null for share of s,o,m;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(t) then return null; end if;
  select * into i from private.attendance_v2_actual_source_person_day(p_org,old_staff,auth.uid(),p_day,t);
  if not found or (i.employer_id,i.worker_id,(i.version_pins->>'assignment')::bigint,(i.version_pins->>'employment')::bigint)
    is distinct from (e.employer_id,e.holder_staff_id,b.assignment_version,b.employment_version)
    or (t at time zone 'Asia/Tokyo')::date is distinct from today then return null; end if;
  scope_pin:=private.attendance_v2_office_source_scope(p_org,e.employer_id,p_day,p_day+1);
  if scope_pin->>'officeId' is distinct from b.office_id::text then return null; end if;
  selection:=private.resolve_attendance_v2_office_source_selection(p_org,e.employer_id,b.office_id,p_day,p_day+1,mode_pin);
  t:=pg_catalog.clock_timestamp();
  if (t at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(t) then return null; end if;
  if selection->>'sourceSelection' is distinct from 'manual' then
    return '{"status":"held"}'::jsonb;
  end if;
  return pg_catalog.jsonb_build_object('status','ready','modeVersion',mode_pin,'grantVersion',e.version,
    'bindingVersion',e.binding_version,'selectionRevision',selection->'selectionRevision','selectionHeadVersion',selection->'headVersion',
    'employerId',e.employer_id,'workerId',e.holder_staff_id,'officeId',b.office_id,'legacyStaffId',old_staff,
    'officeBindingVersion',scope_pin->'bindingVersion','personPins',i.version_pins);
exception when no_data_found or serialization_failure or deadlock_detected then return null;
end;
$$;

-- The interval list is already an explicit, disjoint sequence. An unmarked
-- gap is not automatically a break. Zero/no-work, overnight beyond 24:00,
-- overlap, fractional seconds, and noncanonical input are deliberately held.
create function private.attendance_v2_manual_initial_interval_seconds(p_day date,p_intervals jsonb)
returns integer language plpgsql stable security invoker set search_path='' as $$
declare
  first_second bigint; next_second bigint; start_second bigint; end_second bigint; prior_end bigint;
  x jsonb; k text; last_kind text; seconds bigint:=0;
begin
  if p_day is null or p_day not between date '0001-01-01' and date '9999-12-30'
    or pg_catalog.jsonb_typeof(p_intervals) is distinct from 'array' then return null; end if;
  if pg_catalog.jsonb_array_length(p_intervals) not between 1 and 32
    or pg_catalog.octet_length(p_intervals::text)>16384 then return null; end if;
  first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
  next_second:=first_second+86400;
  for x in select el from pg_catalog.jsonb_array_elements(p_intervals) el loop
    if pg_catalog.jsonb_typeof(x) is distinct from 'object' then return null; end if;
    if not(x ?& array['kind','startSecond','endSecond'])
      or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(x))<>3
      or pg_catalog.jsonb_typeof(x->'startSecond') is distinct from 'number'
      or pg_catalog.jsonb_typeof(x->'endSecond') is distinct from 'number'
      or x->>'startSecond' !~ '^-?[0-9]{1,12}$' or x->>'endSecond' !~ '^-?[0-9]{1,12}$' then return null; end if;
    k:=x->>'kind';
    start_second:=(x->>'startSecond')::bigint;
    end_second:=(x->>'endSecond')::bigint;
    if k is null or k not in ('work','break') or start_second<first_second or end_second>next_second or end_second<=start_second
      or (prior_end is null and k<>'work') or (prior_end is not null and start_second<>prior_end) then return null; end if;
    if k='work' then seconds:=seconds+end_second-start_second; end if;
    prior_end:=end_second; last_kind:=k;
  end loop;
  if seconds<=0 or seconds>86400 or last_kind is distinct from 'work' then return null; end if;
  return seconds::integer;
end;
$$;

create function public.read_attendance_v2_manual_initial_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare live jsonb; was_submitted boolean;
begin
  live:=private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date);
  if live is null then return '{"status":"denied"}'::jsonb; end if;
  if live->>'status' is distinct from 'ready' then return '{"status":"held"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_manual_initial_submissions s
    where (s.organization_id,s.employer_id,s.worker_id,s.work_date)=(p_organization_id,
      (live->>'employerId')::uuid,(live->>'workerId')::uuid,p_work_date)) into was_submitted;
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb; end if;
  if was_submitted then
    return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date);
  end if;
  return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,
    'modeVersion',live->'modeVersion','grantVersion',live->'grantVersion','bindingVersion',live->'bindingVersion',
    'selectionRevision',live->'selectionRevision','selectionHeadVersion',live->'selectionHeadVersion');
end;
$$;

create function public.submit_attendance_v2_manual_initial_day(
  p_organization_id uuid,p_work_date date,p_mode_version bigint,p_grant_version bigint,p_binding_version bigint,
  p_selection_revision bigint,p_selection_head_version bigint,p_request_id uuid,p_intervals jsonb,p_confirm_complete boolean
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  live jsonb; second_read jsonb; seconds integer; employer uuid; worker uuid;
  prior private.attendance_v2_manual_initial_submissions%rowtype;
begin
  live:=private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date);
  if live is null then return '{"status":"denied"}'::jsonb; end if;
  if live->>'status' is distinct from 'ready' or p_confirm_complete is distinct from true or p_request_id is null
    then return '{"status":"held"}'::jsonb; end if;
  if ((live->>'modeVersion')::bigint,(live->>'grantVersion')::bigint,(live->>'bindingVersion')::bigint,
      (live->>'selectionRevision')::bigint,(live->>'selectionHeadVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version,p_binding_version,p_selection_revision,p_selection_head_version)
  then return '{"status":"changed"}'::jsonb; end if;
  seconds:=private.attendance_v2_manual_initial_interval_seconds(p_work_date,p_intervals);
  if seconds is null or (p_intervals->(-1)->>'endSecond')::bigint>extract(epoch from pg_catalog.clock_timestamp())
    then return '{"status":"held"}'::jsonb; end if;
  employer:=(live->>'employerId')::uuid;
  worker:=(live->>'workerId')::uuid;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_organization_id::text||':'||employer::text||':'||worker::text||':'||pg_catalog.to_char(p_work_date,'YYYY-MM-DD'),21401));
  second_read:=private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date);
  if second_read is null then return '{"status":"denied"}'::jsonb; end if;
  if second_read is distinct from live then return '{"status":"changed"}'::jsonb; end if;

  select * into prior from private.attendance_v2_manual_initial_submissions s where
    (s.organization_id,s.actor_id,s.request_id)=(p_organization_id,auth.uid(),p_request_id);
  if found then
    if (prior.employer_id,prior.worker_id,prior.work_date,prior.mode_version,prior.grant_version,prior.binding_version,
        prior.selection_revision,prior.selection_head_version,prior.office_id,prior.office_binding_version,
        prior.legacy_staff_id,prior.person_pins,prior.intervals)
      is distinct from (employer,worker,p_work_date,p_mode_version,p_grant_version,p_binding_version,
        p_selection_revision,p_selection_head_version,(live->>'officeId')::uuid,(live->>'officeBindingVersion')::bigint,
        (live->>'legacyStaffId')::uuid,live->'personPins',p_intervals)
    then return '{"status":"changed"}'::jsonb; end if;
    if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb; end if;
    return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'receiptId',prior.receipt_id);
  end if;
  insert into private.attendance_v2_manual_initial_submissions(request_id,organization_id,employer_id,office_id,worker_id,actor_id,
    legacy_staff_id,work_date,mode_version,grant_version,binding_version,office_binding_version,selection_revision,
    selection_head_version,person_pins,intervals,provisional_worked_seconds,confirmed_by_subject_at)
  values(p_request_id,p_organization_id,employer,(live->>'officeId')::uuid,worker,auth.uid(),(live->>'legacyStaffId')::uuid,
    p_work_date,p_mode_version,p_grant_version,p_binding_version,(live->>'officeBindingVersion')::bigint,p_selection_revision,
    p_selection_head_version,live->'personPins',p_intervals,seconds,pg_catalog.clock_timestamp())
  on conflict do nothing returning * into prior;
  if not found then return '{"status":"changed"}'::jsonb; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.manual_initial.submit','attendance_v2_initial_candidate',
      prior.receipt_id::text,auth.jwt()->>'session_id',p_request_id::text,'success');
  if private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date) is distinct from second_read
    then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'receiptId',prior.receipt_id);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end;
$$;

-- Narrow handoff for a *future* authorized #291 reader using the same locks
-- and its own operative grants, not a public write, approval or result.
create function private.read_attendance_v2_manual_pending_candidate(
  p_org uuid,p_employer uuid,p_worker uuid,p_day date,p_revision bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_manual_initial_submissions%rowtype; current_person record; office jsonb; selected jsonb; t timestamptz;
  g private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  select * into r from private.attendance_v2_manual_initial_submissions s where
    (s.organization_id,s.employer_id,s.worker_id,s.work_date,s.revision)=(p_org,p_employer,p_worker,p_day,p_revision);
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' and c.state_version=r.mode_version for share;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  select * into current_person from private.attendance_v2_actual_source_person_day(p_org,r.legacy_staff_id,r.actor_id,p_day,t);
  if not found or (current_person.employer_id,current_person.worker_id,current_person.version_pins-'authorizationDate')
    is distinct from (p_employer,p_worker,r.person_pins-'authorizationDate')
    or not private.attendance_v2_privilege_binding_is_current(r.binding_version,t)
    or not exists(select 1 from public.staffs s join public.organizations o on o.id=s.organization_id and o.deleted_at is null
      join public.organization_members m on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
      where (s.id,s.organization_id,s.user_id)=(r.legacy_staff_id,p_org,r.actor_id) and s.archived_at is null and s.deleted_at is null)
  then return null; end if;
  g:=private.attendance_v2_privilege_current_event(r.grant_version,t);
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,t);
  if g.kind is distinct from 'grant' or g.operation is distinct from 'attendance-submit-own-initial'
    or (g.organization_id,g.employer_id,g.holder_staff_id,g.holder_actor_id,g.binding_version)
      is distinct from (p_org,p_employer,p_worker,r.actor_id,r.binding_version)
    or issuer.kind is distinct from 'responsible'
    or not private.attendance_v2_privilege_actor_is_current(p_employer,issuer.holder_staff_id,issuer.holder_actor_id,issuer.holder_person_id,
      issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,t)
  then return null; end if;
  office:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
  selected:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,r.office_id,p_day,p_day+1,r.mode_version);
  if (office->>'officeId', (office->>'bindingVersion')::bigint, selected->>'sourceSelection',
      (selected->>'selectionRevision')::bigint,(selected->>'headVersion')::bigint)
    is distinct from (r.office_id::text,r.office_binding_version,'manual',r.selection_revision,r.selection_head_version)
  then return null; end if;
  return pg_catalog.jsonb_build_object('kind','manual','state',r.state,'organizationId',p_org,'officeId',r.office_id,
    'employerId',p_employer,'workerId',p_worker,'workDate',p_day,'sourceRevision',r.revision,
    'selectionRevision',r.selection_revision,'intervals',r.intervals,'provisionalWorkedSeconds',r.provisional_worked_seconds);
end;
$$;

revoke all on function private.attendance_v2_manual_initial_session_at(timestamptz),
  private.attendance_v2_manual_initial_live_scope(uuid,date),
  private.attendance_v2_manual_initial_interval_seconds(date,jsonb),
  private.read_attendance_v2_manual_pending_candidate(uuid,uuid,uuid,date,bigint),
  public.read_attendance_v2_manual_initial_day(uuid,date),
  public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_manual_initial_day(uuid,date),
  public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean)
  to authenticated;
