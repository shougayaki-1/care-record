-- #291/#455: revision of a native 214/216 manual day. Do not promote a
-- generic 202 ticket or a V1 service record to this authoritative source.
create table private.attendance_v2_manual_revision_events (
  version bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
  action_reference uuid not null unique default pg_catalog.gen_random_uuid(),
  initial_revision bigint not null references private.attendance_v2_manual_initial_submissions(revision),
  initial_review_version bigint not null references private.attendance_v2_manual_initial_reviews(version),
  previous_version bigint references private.attendance_v2_manual_revision_events(version),
  organization_id uuid not null, actor_id uuid not null, request_id uuid not null,
  action text not null check (action in ('submit','withdraw','approve','remand')),
  reason text check (reason=pg_catalog.btrim(reason) and char_length(reason) between 1 and 500
    and octet_length(reason)<=2000 and reason !~ '[[:cntrl:]]'),
  intervals jsonb, worked_seconds integer check (worked_seconds between 1 and 86400),
  mode_version bigint not null, policy_version bigint not null,
  actor_scope jsonb not null, recorded_at timestamptz not null,
  check ((action='submit')=(intervals is not null) and (action='submit')=(worked_seconds is not null)),
  check ((action in ('submit','remand','withdraw'))=(reason is not null)),
  unique(organization_id,actor_id,request_id)
);
create unique index attendance_v2_manual_revision_first on private.attendance_v2_manual_revision_events(initial_revision)
  where previous_version is null;
create unique index attendance_v2_manual_revision_next on private.attendance_v2_manual_revision_events(previous_version)
  where previous_version is not null;
create index attendance_v2_manual_revision_history on private.attendance_v2_manual_revision_events(initial_revision,version desc);
alter table private.attendance_v2_manual_revision_events enable row level security;
alter table private.attendance_v2_manual_revision_events force row level security;
revoke all on table private.attendance_v2_manual_revision_events from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_manual_revision_events_immutable before update or delete or truncate
  on private.attendance_v2_manual_revision_events for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_manual_revision_browser(p_org uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    or not private.attendance_v2_privilege_lock_session() then return false; end if;
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
  return found and private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp());
end $$;

-- Exact canonical grant, never inferred from original submit or V1.
create function private.attendance_v2_manual_revision_own(
  s private.attendance_v2_manual_initial_submissions
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare proof jsonb; pins jsonb; grant_pin bigint; n bigint; today date;
begin
  if s.actor_id is distinct from auth.uid() then return null; end if;
  pins:=private.attendance_v2_manual_initial_live_scope(s.organization_id,s.work_date);
  if pins->>'status' is distinct from 'ready' or
    (pins->>'employerId',pins->>'officeId',pins->>'workerId',pins->>'legacyStaffId',pins->>'modeVersion',
      pins->>'bindingVersion',pins->>'selectionRevision',pins->>'selectionHeadVersion')
    is distinct from (s.employer_id::text,s.office_id::text,s.worker_id::text,s.legacy_staff_id::text,s.mode_version::text,
      s.binding_version::text,s.selection_revision::text,s.selection_head_version::text) then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  select count(*),min(g.version) into n,grant_pin from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.holder_actor_id,g.binding_version,g.operation,g.relation,g.kind)
      =(s.organization_id,s.employer_id,auth.uid(),s.binding_version,'attendance-request-own-correction','own','grant')
      and g.active and s.work_date>=g.scope_from and s.work_date<g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  proof:=private.attendance_v2_privilege_read_candidate(s.organization_id,s.employer_id,grant_pin,s.binding_version,
    'attendance-request-own-correction','own',s.work_date,s.work_date+1,s.mode_version,today);
  if proof is null then return null; end if;
  return pg_catalog.jsonb_build_object('grantVersion',grant_pin,'bindingVersion',s.binding_version);
end $$;

-- Read and write use the same binding, approvals and immutable edge.
-- Workers select a day; reviewers select only a case returned by the native
-- initial review queue. Stage and capabilities are derived server-side.
create function private.attendance_v2_manual_revision_state(p_org uuid,p_day date,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype;
  baseline private.attendance_v2_manual_initial_reviews%rowtype;
  tip private.attendance_v2_manual_revision_events%rowtype;
  draft private.attendance_v2_manual_revision_events%rowtype;
  approved private.attendance_v2_manual_revision_events%rowtype;
  scope_pin jsonb; reviewer jsonb; owner boolean:=p_case is null; policy bigint; state text; today date;
  denied constant jsonb:='{"status":"denied"}'::jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if (p_day is null)=owner or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return denied; end if;
  if owner then
    -- Derive the worker only from the authentic workspace and current #214 source.
    scope_pin:=private.attendance_v2_manual_initial_live_scope(p_org,p_day);
    if scope_pin->>'status' is distinct from 'ready' then return denied; end if;
    select * into s from private.attendance_v2_manual_initial_submissions x where
      (x.organization_id,x.employer_id,x.worker_id,x.work_date,x.actor_id)
      =(p_org,(scope_pin->>'employerId')::uuid,(scope_pin->>'workerId')::uuid,p_day,auth.uid());
  else
    select * into s from private.attendance_v2_manual_initial_submissions x where (x.organization_id,x.receipt_id)=(p_org,p_case);
  end if;
  if not found then return denied; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for share;
  end if;
  if not found or not private.attendance_v2_manual_revision_browser(p_org) then return denied; end if;
  if owner then
    scope_pin:=private.attendance_v2_manual_revision_own(s);
  else
    reviewer:=private.attendance_v2_manual_review_state(p_org,p_case);
    if reviewer->>'status' is distinct from 'ready' then return denied; end if;
    scope_pin:=pg_catalog.jsonb_build_object('viewGrantVersion',reviewer->'viewGrantVersion','approveGrantVersion',reviewer->'approveGrantVersion');
  end if;
  if scope_pin is null then return denied; end if;
  select * into baseline from private.attendance_v2_manual_initial_reviews x where x.source_revision=s.revision;
  if not found or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,s.worker_id,s.work_date)
    or private.read_attendance_v2_manual_pending_candidate(p_org,s.employer_id,s.worker_id,s.work_date,s.revision) is null
    or baseline.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      p_org,s.employer_id,s.office_id,s.work_date,s.mode_version,baseline.decided_at) then return held; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  policy:=private.attendance_v2_ordinary_approval_policy(p_org,s.employer_id,s.office_id,s.work_date,s.mode_version,pg_catalog.clock_timestamp());
  if policy is null then return held; end if;
  select * into tip from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision order by x.version desc limit 1;
  select * into draft from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision
    and x.action='submit' order by x.version desc limit 1;
  select * into approved from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision
    and x.action='approve' order by x.version desc limit 1;
  if not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today
    or (case when owner then private.attendance_v2_manual_revision_own(s) is distinct from scope_pin
      else private.attendance_v2_manual_review_state(p_org,p_case) is distinct from reviewer end) then return denied; end if;
  state:=case tip.action when 'submit' then 'pending' when 'approve' then 'approved' when 'remand' then 'remanded'
    when 'withdraw' then 'withdrawn' else baseline.state end;
  return pg_catalog.jsonb_build_object('status','ready','workDate',s.work_date,'state',state,
    'caseId',s.receipt_id,'sourceRevision',s.revision,'modeVersion',s.mode_version,'policyVersion',policy,
    'version',coalesce(tip.version,baseline.version),'scope',scope_pin,
    'previousApprovedSeconds',case when approved.version is not null then (select k.worked_seconds
      from private.attendance_v2_manual_revision_events k where k.version=approved.previous_version)
      when baseline.state='approved' then s.provisional_worked_seconds end,
    'proposedSeconds',case when tip.action in ('submit','remand') then draft.worked_seconds end,
    'intervals',case when tip.action in ('submit','remand','approve') then draft.intervals
      when approved.version is not null then (select k.intervals from private.attendance_v2_manual_revision_events k where k.version=approved.previous_version)
      else s.intervals end,
    'reason',case when tip.action in ('remand','withdraw') then tip.reason when tip.action='submit' then draft.reason
      when tip.version is null and baseline.state='remanded' then baseline.reason end,
    'canSubmit',owner and state<>'pending','canWithdraw',owner and tip.action is not distinct from 'submit',
    'canReview',not owner and tip.action is not distinct from 'submit',
    'workerLabel',case when not owner then reviewer->>'workerLabel' end);
end $$;

create function public.read_attendance_v2_manual_revision(p_organization_id uuid,p_work_date date default null,p_case_id uuid default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_manual_revision_state(p_organization_id,p_work_date,p_case_id,false)
$$;

create function public.write_attendance_v2_manual_revision(
  p_organization_id uuid,p_expected jsonb,p_request_id uuid,p_action text,
  p_work_date date default null,p_case_id uuid default null,p_reason text default null,
  p_intervals jsonb default null,p_confirm_complete boolean default false
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare state jsonb; finish jsonb; s private.attendance_v2_manual_initial_submissions%rowtype;
  base_version bigint; tip_version bigint; seconds integer; v bigint; prior private.attendance_v2_manual_revision_events%rowtype;
  pin jsonb; live_after jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
  changed constant jsonb:='{"status":"changed"}'::jsonb;
begin
  if p_request_id is null or p_action is null or p_action not in ('submit','withdraw','approve','remand')
    or (p_case_id is null) is distinct from (p_action in ('submit','withdraw'))
    or (p_action='submit') is distinct from (p_intervals is not null)
    or (p_action='submit') is distinct from (p_confirm_complete is true)
    or (p_action='approve') is distinct from (p_reason is null)
    or (p_reason is not null and (p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 500
      or octet_length(p_reason)>2000 or p_reason ~ '[[:cntrl:]]')) then return held; end if;
  -- Lookup by own scope before locking exclusively: a shared-to-exclusive
  -- upgrade would deadlock with a concurrent correction in that employer.
  if p_case_id is null then
    select x.* into s from private.attendance_v2_manual_initial_submissions x where
      (x.organization_id,x.actor_id,x.work_date)=(p_organization_id,auth.uid(),p_work_date)
      and not exists(select 1 from private.attendance_v2_manual_initial_submissions other where
        (other.organization_id,other.actor_id,other.work_date)=(p_organization_id,auth.uid(),p_work_date) and other.revision<>x.revision);
  else
    select x.* into s from private.attendance_v2_manual_initial_submissions x where
      (x.organization_id,x.receipt_id)=(p_organization_id,p_case_id);
  end if;
  if not found or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  state:=private.attendance_v2_manual_revision_state(p_organization_id,p_work_date,p_case_id,false);
  if state->>'status' is distinct from 'ready' then return state; end if;
  pin:=pg_catalog.jsonb_build_object('version',state->'version','sourceRevision',state->'sourceRevision',
    'modeVersion',state->'modeVersion','policyVersion',state->'policyVersion','scope',state->'scope');
  if state->>'sourceRevision' is distinct from s.revision::text then return changed; end if;
  select r.version into strict base_version from private.attendance_v2_manual_initial_reviews r where r.source_revision=s.revision;
  select x.version into tip_version from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision order by x.version desc limit 1;
  select * into prior from private.attendance_v2_manual_revision_events x where
    (x.organization_id,x.actor_id,x.request_id)=(p_organization_id,auth.uid(),p_request_id);
  if found then
    if (prior.version,prior.action,prior.reason,prior.intervals,prior.initial_revision) is distinct from
      (tip_version,p_action,p_reason,p_intervals,s.revision)
      or p_expected is distinct from (pin||pg_catalog.jsonb_build_object('version',coalesce(prior.previous_version,base_version)))
      or prior.actor_scope is distinct from state->'scope'
      or prior.policy_version is distinct from (state->>'policyVersion')::bigint then return changed; end if;
    return pg_catalog.jsonb_build_object('status','confirmed','action',p_action,'version',prior.version);
  end if;
  if pin is distinct from p_expected then return changed; end if;
  if (p_action='submit' and state->'canSubmit' is distinct from 'true'::jsonb)
    or (p_action='withdraw' and state->'canWithdraw' is distinct from 'true'::jsonb)
    or (p_action in ('remand','approve') and state->'canReview' is distinct from 'true'::jsonb) then return changed; end if;
  if p_action='submit' then
    seconds:=private.attendance_v2_manual_initial_interval_seconds(s.work_date,p_intervals);
    if seconds is null or (state->>'state'='approved' and p_intervals is not distinct from state->'intervals') then return held; end if;
  end if;
  insert into private.attendance_v2_manual_revision_events(initial_revision,initial_review_version,previous_version,
    organization_id,actor_id,request_id,action,reason,intervals,worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
  values(s.revision,base_version,tip_version,p_organization_id,auth.uid(),p_request_id,
    p_action,p_reason,p_intervals,seconds,s.mode_version,(state->>'policyVersion')::bigint,state->'scope',pg_catalog.clock_timestamp())
    returning version into v;
  finish:=private.attendance_v2_manual_revision_state(p_organization_id,p_work_date,p_case_id,false);
  live_after:=pg_catalog.jsonb_build_object('version',state->'version','sourceRevision',finish->'sourceRevision',
    'modeVersion',finish->'modeVersion','policyVersion',finish->'policyVersion','scope',finish->'scope');
  if finish->>'status' is distinct from 'ready' or finish->>'version' is distinct from v::text or live_after is distinct from pin
    then raise check_violation; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.manual_revision.'||p_action,'attendance_v2_manual_revision',s.receipt_id::text,
    auth.jwt()->>'session_id',p_request_id::text,'success',pg_catalog.jsonb_build_object('version',v,'priorVersion',coalesce(tip_version,base_version)));
  return pg_catalog.jsonb_build_object('status','confirmed','action',p_action,'version',v);
exception when data_exception or check_violation or unique_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

-- Preserve the initial read unchanged; 221 resolves this exact wrapper by
-- its canonical name. Raw ledger history is never exposed to runtime roles.
alter function private.read_attendance_v2_approved_manual_day(uuid,uuid,uuid,uuid,date,bigint)
  rename to read_attendance_v2_initial_approved_manual_day;

create function private.read_attendance_v2_approved_manual_day(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_expected_mode_version bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype;
  a private.attendance_v2_manual_revision_events%rowtype; candidate private.attendance_v2_manual_revision_events%rowtype;
  tip_action text;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return held; end if;
  perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
  if not found then return held; end if;
  select * into s from private.attendance_v2_manual_initial_submissions x where
    (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)=(p_org,p_employer,p_office,p_worker,p_day,p_expected_mode_version);
  if not found then return held; end if;
  select x.action into tip_action from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision order by x.version desc limit 1;
  if tip_action in ('submit','remand') then return held; end if;
  select * into a from private.attendance_v2_manual_revision_events x where x.initial_revision=s.revision and x.action='approve' order by x.version desc limit 1;
  if not found then return private.read_attendance_v2_initial_approved_manual_day(p_org,p_employer,p_office,p_worker,p_day,p_expected_mode_version); end if;
  select * into candidate from private.attendance_v2_manual_revision_events x where x.version=a.previous_version
    and x.initial_revision=s.revision and x.action='submit';
  if not found or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,p_worker,p_day)
    or private.read_attendance_v2_manual_pending_candidate(p_org,p_employer,p_worker,p_day,s.revision) is null
    or private.attendance_v2_manual_initial_interval_seconds(p_day,candidate.intervals) is distinct from candidate.worked_seconds
    or a.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(p_org,p_employer,p_office,p_day,p_expected_mode_version,a.recorded_at)
    then return held; end if;
  return pg_catalog.jsonb_build_object('status','approved','workDate',p_day,'approvalVersion',a.version,'sourceRevision',candidate.version,
    'selectionRevision',s.selection_revision,'selectionHeadVersion',s.selection_head_version,'assignmentVersion',s.person_pins->'assignment',
    'employmentVersion',s.person_pins->'employment','workedSeconds',candidate.worked_seconds,'intervals',candidate.intervals);
end $$;

revoke all on function private.attendance_v2_manual_revision_browser(uuid),
  private.attendance_v2_manual_revision_own(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_manual_revision_state(uuid,date,uuid,boolean),
  private.read_attendance_v2_approved_manual_day(uuid,uuid,uuid,uuid,date,bigint),
  public.read_attendance_v2_manual_revision(uuid,date,uuid),
  public.write_attendance_v2_manual_revision(uuid,jsonb,uuid,text,date,uuid,text,jsonb,boolean)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_manual_revision(uuid,date,uuid),
  public.write_attendance_v2_manual_revision(uuid,jsonb,uuid,text,date,uuid,text,jsonb,boolean) to authenticated;
