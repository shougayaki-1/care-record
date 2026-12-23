-- #288/#291: independently approved first manual submission. Existing
-- correction, V1 records, monthly seal, payroll and setup are not mutated.
create table private.attendance_v2_manual_initial_reviews (
  version bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
  source_revision bigint not null unique references private.attendance_v2_manual_initial_submissions(revision),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  worker_id uuid not null, work_date date not null, mode_version bigint not null, policy_version bigint not null,
  view_grant_version bigint not null, approve_grant_version bigint not null,
  actor_id uuid not null, request_id uuid not null, actor_person_id uuid not null,
  selection_revision bigint not null, selection_head_version bigint not null,
  state text not null check(state in ('approved','remanded')),
  reason text, decided_at timestamptz not null,
  check(view_grant_version<>approve_grant_version),
  check((state='approved' and reason is null) or (state='remanded' and reason is not null
    and reason=btrim(reason) and char_length(reason) between 1 and 500 and reason !~ '[[:cntrl:]]')),
  unique(organization_id,actor_id,request_id)
);
alter table private.attendance_v2_manual_initial_reviews enable row level security;
alter table private.attendance_v2_manual_initial_reviews force row level security;
revoke all on private.attendance_v2_manual_initial_reviews from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_manual_initial_reviews_immutable before update or delete or truncate
  on private.attendance_v2_manual_initial_reviews for each statement execute function private.attendance_v2_privilege_immutable();

-- Both independent actions must be present on the same explicit worker
-- binding. Existing V1 roles, a finalize grant, or submit-own do not qualify.
create function private.attendance_v2_manual_review_grants(p_org uuid,p_employer uuid,p_binding bigint,p_day date,p_mode bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; today date; view_pin bigint; approve_pin bigint; n bigint; a_pin jsonb; v_pin jsonb;
begin
  if p_day is null or p_day not between date '0001-01-01' and date '9999-12-30'
    or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c
    where (c.organization_id,c.state_version,c.mode)=(p_org,p_mode,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from auth.users u where u.id=auth.uid() for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where (m.organization_id,m.user_id)=(p_org,auth.uid()) and o.deleted_at is null for share of m,o;
  now_at:=pg_catalog.clock_timestamp(); today:=(now_at at time zone 'Asia/Tokyo')::date;
  if p_day>today or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),now_at) then return null; end if;
  select count(*),min(g.version) filter(where g.operation='attendance-view-detail'),
    min(g.version) filter(where g.operation='attendance-approve') into n,view_pin,approve_pin
  from private.attendance_v2_privilege_events g
  join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id and c.action='issue'
  join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
  where (g.organization_id,g.employer_id,g.holder_actor_id,g.binding_version,g.relation,g.kind)=(p_org,p_employer,auth.uid(),p_binding,'other','grant')
    and g.operation in ('attendance-view-detail','attendance-approve') and g.scope_from<=p_day and g.scope_until>p_day
    and (private.attendance_v2_privilege_current_event(g.version,now_at)).version=g.version;
  if n<>2 or view_pin is null or approve_pin is null then return null; end if;
  v_pin:=private.attendance_v2_privilege_read_candidate(p_org,p_employer,view_pin,p_binding,'attendance-view-detail','other',p_day,p_day+1,p_mode,today);
  a_pin:=private.attendance_v2_privilege_read_candidate(p_org,p_employer,approve_pin,p_binding,'attendance-approve','other',p_day,p_day+1,p_mode,today);
  if v_pin is null or a_pin is null or (v_pin->'actorAccountVersion',v_pin->'actorAuthorityVersion') is distinct from
    (a_pin->'actorAccountVersion',a_pin->'actorAuthorityVersion') then return null; end if;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at) or (now_at at time zone 'Asia/Tokyo')::date is distinct from today
    or (private.attendance_v2_privilege_current_event(view_pin,now_at)).version is distinct from view_pin
    or (private.attendance_v2_privilege_current_event(approve_pin,now_at)).version is distinct from approve_pin then return null; end if;
  return pg_catalog.jsonb_build_object('viewGrantVersion',view_pin,'approveGrantVersion',approve_pin);
end $$;

-- Existing correction history may never be treated as the first manual
-- submission. Do not create correction rows or reinterpret V1.
create function private.attendance_v2_manual_review_competing(p_org uuid,p_staff uuid,p_worker uuid,p_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_correction_cases c
    where c.organization_id=p_org and c.staff_id in(p_staff,p_worker) and c.work_date=p_day);
$$;

create function private.attendance_v2_manual_review_state(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype; d private.attendance_v2_manual_initial_reviews%rowtype;
  grants jsonb; candidate jsonb; mode_pin bigint; policy_pin bigint; worker_name text; actor_person uuid;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
  then return denied; end if;
  select * into s from private.attendance_v2_manual_initial_submissions x where (x.organization_id,x.receipt_id)=(p_org,p_case);
  if not found then return denied; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for share;
  if not found then return denied; end if;
  select state_version into mode_pin from private.attendance_v2_office_controls where organization_id=p_org and mode='formal' for share;
  if mode_pin is null then return denied; end if;
  grants:=private.attendance_v2_manual_review_grants(p_org,s.employer_id,s.binding_version,s.work_date,mode_pin);
  if grants is null or s.actor_id=auth.uid() then return denied; end if;
  select g.holder_person_id into actor_person from private.attendance_v2_privilege_events g where g.version=(grants->>'approveGrantVersion')::bigint;
  if actor_person is null or exists(select 1 from private.attendance_v2_identity_staff x
    where (x.employer_id,x.staff_id,x.person_id)=(s.employer_id,s.worker_id,actor_person))
  then return denied; end if;
  select x.* into d from private.attendance_v2_manual_initial_reviews x where x.source_revision=s.revision;
  -- Historical decisions are compared against the policy authorization
  -- window at their own approval instant, never today's authority.
  policy_pin:=private.attendance_v2_ordinary_approval_policy(p_org,s.employer_id,s.office_id,s.work_date,mode_pin,d.decided_at);
  if policy_pin is null or s.mode_version<>mode_pin or
    private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,s.worker_id,s.work_date) then return held; end if;
  candidate:=private.read_attendance_v2_manual_pending_candidate(p_org,s.employer_id,s.worker_id,s.work_date,s.revision);
  if candidate is null or private.attendance_v2_manual_initial_interval_seconds(s.work_date,s.intervals)
    is distinct from s.provisional_worked_seconds then return held; end if;
  select btrim(x.name) into worker_name from public.staffs x where (x.id,x.organization_id,x.user_id)=(s.legacy_staff_id,p_org,s.actor_id)
    and x.deleted_at is null and x.archived_at is null for share;
  if worker_name is null or char_length(worker_name) not between 1 and 120 or worker_name ~ '[[:cntrl:]]' then return held; end if;
  if d.version is not null and (d.policy_version,d.mode_version,d.selection_revision,d.selection_head_version) is distinct from
    (policy_pin,s.mode_version,s.selection_revision,s.selection_head_version) then return held; end if;
  if private.attendance_v2_manual_review_grants(p_org,s.employer_id,s.binding_version,s.work_date,mode_pin) is distinct from grants
    or private.read_attendance_v2_manual_pending_candidate(p_org,s.employer_id,s.worker_id,s.work_date,s.revision) is distinct from candidate
    or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,s.worker_id,s.work_date)
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return denied; end if;
  return pg_catalog.jsonb_build_object('status','ready','caseId',p_case,'workDate',s.work_date,'workerLabel',worker_name,
    'sourceRevision',s.revision,'modeVersion',mode_pin,'policyVersion',policy_pin,'decisionVersion',d.version,
    'approvalVersion',case when d.state='approved' then d.version end,'decisionState',coalesce(d.state,'pending'),
    'reason',d.reason,'workedSeconds',s.provisional_worked_seconds,'intervals',s.intervals)||grants;
end $$;

create function public.read_attendance_v2_manual_review_day(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_manual_review_state(p_organization_id,p_case_id);
$$;

create function public.list_attendance_v2_manual_review_queue(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare scope_row record; c uuid; mode_pin bigint; state jsonb; scopes jsonb; output jsonb:='[]'::jsonb; permission_found boolean:=false;
  checked integer:=0; authorization_day date:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date; d constant jsonb:='{"status":"denied"}'::jsonb; h constant jsonb:='{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active()
    or p_work_date is null or p_work_date not between date '0001-01-01' and least(date '9999-12-30',authorization_day)
    then return d; end if;
  -- Freeze the candidate set and lock its employers before mode/session.
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(g) order by g.employer_id,g.binding_version),'[]'::jsonb) into scopes
    from (select distinct e.employer_id,e.binding_version from private.attendance_v2_privilege_events e
      where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid()
        and e.operation='attendance-view-detail' and e.relation='other' and e.active
        and p_work_date>=e.scope_from and p_work_date<e.scope_until
        and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version
      order by e.employer_id,e.binding_version limit 22) g;
  for scope_row in select distinct x.employer_id from pg_catalog.jsonb_to_recordset(scopes) as x(employer_id uuid,binding_version bigint)
    order by x.employer_id loop
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=scope_row.employer_id for share;
  end loop;
  select state_version into mode_pin from private.attendance_v2_office_controls where organization_id=p_organization_id and mode='formal' for share;
  if mode_pin is null then return d; end if;
  for scope_row in select * from pg_catalog.jsonb_to_recordset(scopes) as x(employer_id uuid,binding_version bigint) loop
    checked:=checked+1;
    if checked>21 then return case when permission_found then h else d end; end if;
    if private.attendance_v2_manual_review_grants(p_organization_id,scope_row.employer_id,scope_row.binding_version,p_work_date,mode_pin) is null
      then continue; end if;
    permission_found:=true;
    select s.receipt_id into c from private.attendance_v2_manual_initial_submissions s where
      (s.organization_id,s.employer_id,s.binding_version,s.work_date)=(p_organization_id,scope_row.employer_id,scope_row.binding_version,p_work_date);
    if c is null then continue; end if;
    state:=private.attendance_v2_manual_review_state(p_organization_id,c);
    if state->>'status' is distinct from 'ready' then return h; end if;
    if pg_catalog.jsonb_array_length(output)=20 then return h; end if;
    output:=output||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'caseId',state->'caseId','workDate',state->'workDate','workerLabel',state->'workerLabel'));
  end loop;
  if not permission_found or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    or authorization_day is distinct from (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date then return d; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',output);
exception when serialization_failure or deadlock_detected then return h;
end $$;

create function public.write_attendance_v2_manual_review_day(
  p_organization_id uuid,p_case_id uuid,p_source_revision bigint,p_view_grant_version bigint,p_approve_grant_version bigint,
  p_mode_version bigint,p_policy_version bigint,p_request_id uuid,p_operation text,
  p_expected_decision_version bigint default null,p_reason text default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype; d private.attendance_v2_manual_initial_reviews%rowtype;
  prior private.attendance_v2_manual_initial_reviews%rowtype; state jsonb; finish jsonb; actor_person uuid; decision_state text; decision_at timestamptz;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb; changed constant jsonb:='{"status":"changed"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.is_session_active() then return denied; end if;
  select * into s from private.attendance_v2_manual_initial_submissions a where (a.organization_id,a.receipt_id)=(p_organization_id,p_case_id);
  if not found then return denied; end if;
  -- Same exclusive employer boundary as downstream sealing and policy/grant publication.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=s.employer_id for no key update;
  if not found then return denied; end if;
  state:=private.attendance_v2_manual_review_state(p_organization_id,p_case_id);
  if state->>'status'='denied' then return denied; end if;
  if state->>'status' is distinct from 'ready' or p_request_id is null or p_operation is null or p_operation not in ('approve','remand')
    or (p_operation='approve' and p_reason is not null)
    or (p_operation='remand' and (p_reason is null or p_reason<>btrim(p_reason) or char_length(p_reason) not between 1 and 500 or p_reason ~ '[[:cntrl:]]'))
    then return held; end if;
  if ((state->>'sourceRevision')::bigint,(state->>'viewGrantVersion')::bigint,(state->>'approveGrantVersion')::bigint,
      (state->>'modeVersion')::bigint,(state->>'policyVersion')::bigint)
    is distinct from (p_source_revision,p_view_grant_version,p_approve_grant_version,p_mode_version,p_policy_version) then return changed; end if;
  decision_state:=case when p_operation='approve' then 'approved' else 'remanded' end;
  select * into prior from private.attendance_v2_manual_initial_reviews x
    where (x.organization_id,x.actor_id,x.request_id)=(p_organization_id,auth.uid(),p_request_id);
  if found then
    if (prior.source_revision,prior.mode_version,prior.policy_version,prior.view_grant_version,prior.approve_grant_version,prior.state,prior.reason,
        prior.version,p_expected_decision_version) is distinct from
      (p_source_revision,p_mode_version,p_policy_version,p_view_grant_version,p_approve_grant_version,decision_state,p_reason,
        (state->>'decisionVersion')::bigint,null::bigint) then return changed; end if;
    return pg_catalog.jsonb_build_object('status','confirmed','decisionState',prior.state,'decisionVersion',prior.version);
  end if;
  if (state->>'decisionVersion')::bigint is distinct from p_expected_decision_version then return changed; end if;
  -- Initial disposition is irreversible here. An amendment goes through
  -- existing #202 review and never overwrites this historical event.
  if p_expected_decision_version is not null or exists(select 1 from private.attendance_v2_close_heads h
    where h.organization_id=p_organization_id and h.staff_id in(s.worker_id,s.legacy_staff_id)
      and h.close_kind='attendance' and h.period_start<=s.work_date and h.period_end_exclusive>s.work_date
      and h.last_sealed_result_version is not null) then return held; end if;
  decision_at:=pg_catalog.clock_timestamp();
  if private.attendance_v2_ordinary_approval_policy(p_organization_id,s.employer_id,s.office_id,s.work_date,p_mode_version,decision_at)
    is distinct from p_policy_version then return held; end if;
  select g.holder_person_id into strict actor_person from private.attendance_v2_privilege_events g where g.version=p_approve_grant_version;
  insert into private.attendance_v2_manual_initial_reviews(source_revision,organization_id,employer_id,office_id,worker_id,work_date,
    mode_version,policy_version,view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,
    selection_revision,selection_head_version,state,reason,decided_at)
  values(s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,p_mode_version,p_policy_version,
    p_view_grant_version,p_approve_grant_version,auth.uid(),p_request_id,actor_person,s.selection_revision,s.selection_head_version,
    decision_state,p_reason,decision_at) returning * into d;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.manual_initial.'||p_operation,'attendance_v2_initial_candidate',p_case_id::text,
    auth.jwt()->>'session_id',p_request_id::text,'success',pg_catalog.jsonb_build_object('decisionVersion',d.version));
  finish:=private.attendance_v2_manual_review_state(p_organization_id,p_case_id);
  if (finish->>'decisionVersion')::bigint is distinct from d.version or
    (finish-array['decisionVersion','approvalVersion','decisionState','reason']) is distinct from (state-array['decisionVersion','approvalVersion','decisionState','reason'])
    then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','confirmed','decisionState',d.state,'decisionVersion',d.version);
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

-- Private consumer: caller must first authorize its own monthly/day operation.
-- Strict epoch, explicit source and positive seconds only; incomplete never 0.
create function private.read_attendance_v2_approved_manual_day(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_expected_mode_version bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype; d private.attendance_v2_manual_initial_reviews%rowtype;
  candidate jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return held; end if;
  perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
  if not found then return held; end if;
  select * into s from private.attendance_v2_manual_initial_submissions x where
    (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)=(p_org,p_employer,p_office,p_worker,p_day,p_expected_mode_version);
  if not found then return held; end if;
  select * into d from private.attendance_v2_manual_initial_reviews x where x.source_revision=s.revision and x.state='approved';
  if not found or d.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(p_org,p_employer,p_office,p_day,p_expected_mode_version,d.decided_at)
    or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,p_worker,p_day) then return held; end if;
  candidate:=private.read_attendance_v2_manual_pending_candidate(p_org,p_employer,p_worker,p_day,s.revision);
  if candidate is null or private.attendance_v2_manual_initial_interval_seconds(p_day,s.intervals) is distinct from s.provisional_worked_seconds
    or pg_catalog.jsonb_typeof(s.person_pins->'assignment') is distinct from 'number'
    or pg_catalog.jsonb_typeof(s.person_pins->'employment') is distinct from 'number'
    or coalesce((s.person_pins->>'assignment')::numeric not between 1 and 9007199254740991,true)
    or coalesce((s.person_pins->>'employment')::numeric not between 1 and 9007199254740991,true)
    or private.attendance_v2_manual_review_competing(p_org,s.legacy_staff_id,p_worker,p_day) then return held; end if;
  return pg_catalog.jsonb_build_object('status','approved','workDate',p_day,'approvalVersion',d.version,'sourceRevision',s.revision,
    'selectionRevision',s.selection_revision,'selectionHeadVersion',s.selection_head_version,
    'assignmentVersion',s.person_pins->'assignment','employmentVersion',s.person_pins->'employment',
    'workedSeconds',s.provisional_worked_seconds,'intervals',s.intervals);
end $$;

create function private.has_attendance_v2_manual_day_evidence(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_expected_mode_version bigint)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare scope_pin jsonb; source_pin jsonb; legacy uuid; worker_actor uuid; count_worker bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_day is null or p_day not between date '0001-01-01' and date '9999-12-30' then return true; end if;
  perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
  if not found then return true; end if;
  scope_pin:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
  source_pin:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,p_office,p_day,p_day+1,p_expected_mode_version);
  if scope_pin->>'officeId' is distinct from p_office::text or source_pin->>'sourceSelection' is distinct from 'manual' then return true; end if;
  select count(*),(array_agg(a.legacy_staff_id))[1] into count_worker,legacy from
    private.attendance_v2_identity_live_revisions(p_employer,p_worker,pg_catalog.clock_timestamp()) a
    where a.kind='assignment' and a.organization_id=p_org and a.effective_from<=p_day and (a.effective_until is null or a.effective_until>p_day);
  if count_worker<>1 or legacy is null or private.attendance_v2_manual_review_competing(p_org,legacy,p_worker,p_day)
    then return true; end if;
  select s.user_id into worker_actor from public.staffs s where (s.id,s.organization_id)=(legacy,p_org)
    and s.archived_at is null and s.deleted_at is null;
  if worker_actor is null or not exists(
    select 1 from private.attendance_v2_actual_source_person_day(p_org,legacy,worker_actor,p_day,pg_catalog.clock_timestamp()) pin
    where (pin.employer_id,pin.worker_id)=(p_employer,p_worker)
  ) then return true; end if;
  return exists(select 1 from private.attendance_v2_manual_initial_submissions s
    where (s.organization_id,s.employer_id,s.worker_id,s.work_date)=(p_org,p_employer,p_worker,p_day));
end $$;

create or replace function public.read_attendance_v2_manual_initial_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare live jsonb; s private.attendance_v2_manual_initial_submissions%rowtype; r private.attendance_v2_manual_initial_reviews%rowtype;
  disposition text:='unknown'; visible_reason text;
begin
  live:=private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date);
  if live is null then return '{"status":"denied"}'::jsonb; end if;
  if live->>'status' is distinct from 'ready' then return '{"status":"held"}'::jsonb; end if;
  select x.* into s from private.attendance_v2_manual_initial_submissions x where
    (x.organization_id,x.employer_id,x.worker_id,x.work_date)=(p_organization_id,(live->>'employerId')::uuid,(live->>'workerId')::uuid,p_work_date);
  if found then
    if s.actor_id=auth.uid() and s.mode_version=(live->>'modeVersion')::bigint and
      private.read_attendance_v2_manual_pending_candidate(p_organization_id,s.employer_id,s.worker_id,p_work_date,s.revision) is not null
      and not private.attendance_v2_manual_review_competing(p_organization_id,s.legacy_staff_id,s.worker_id,s.work_date) then
      select x.* into r from private.attendance_v2_manual_initial_reviews x where x.source_revision=s.revision;
      if not found then disposition:='pending';
      elsif r.policy_version=private.attendance_v2_ordinary_approval_policy(p_organization_id,s.employer_id,s.office_id,p_work_date,s.mode_version,r.decided_at)
      then disposition:=r.state; visible_reason:=r.reason; end if;
    end if;
    if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
      or private.attendance_v2_manual_initial_live_scope(p_organization_id,p_work_date) is distinct from live then return '{"status":"denied"}'::jsonb; end if;
    return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'decisionState',disposition)
      ||case when disposition='remanded' then pg_catalog.jsonb_build_object('reason',visible_reason) else '{}'::jsonb end;
  end if;
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'modeVersion',live->'modeVersion',
    'grantVersion',live->'grantVersion','bindingVersion',live->'bindingVersion',
    'selectionRevision',live->'selectionRevision','selectionHeadVersion',live->'selectionHeadVersion');
end $$;

revoke all on function private.attendance_v2_manual_review_grants(uuid,uuid,bigint,date,bigint),
  private.attendance_v2_manual_review_competing(uuid,uuid,uuid,date),private.attendance_v2_manual_review_state(uuid,uuid),
  private.read_attendance_v2_approved_manual_day(uuid,uuid,uuid,uuid,date,bigint),
  private.has_attendance_v2_manual_day_evidence(uuid,uuid,uuid,uuid,date,bigint),
  public.list_attendance_v2_manual_review_queue(uuid,date),public.read_attendance_v2_manual_review_day(uuid,uuid),
  public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_manual_review_queue(uuid,date),public.read_attendance_v2_manual_review_day(uuid,uuid),
  public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text) to authenticated;
