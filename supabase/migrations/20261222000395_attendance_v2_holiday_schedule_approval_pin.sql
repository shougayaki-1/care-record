-- #296 / #294 third wave. Keep original human-confirmed calendar history.
-- Shift-designated day evidence requires the native independent roster
-- versions at proposal AND confirmation, not a later current roster guess.
-- Existing rows get NULL, remain immutable, and cannot be promoted to a
-- current shift-designated calculation without a new approved version.
alter table private.attendance_v2_holiday_calendar_proposals
  add column schedule_link jsonb check (schedule_link is null or jsonb_typeof(schedule_link)='object');

create function private.attendance_v2_holiday_needs_schedule(p_days jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
  select exists(select 1 from jsonb_array_elements(p_days) x(v) where x.v->>'basis'='shift_designation')
$$;

-- Only the exact authorized subject and complete roster scope. The caller
-- already has a native holiday-purpose admission; do not return shifts,
-- intervals, clients or other subject records to this browser.
create function private.attendance_v2_holiday_schedule_coverage(p_scope jsonb,p_from date,p_until date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare q jsonb;
begin
  if p_scope is null then return null; end if;
  q:=private.resolve_attendance_v2_confirmed_schedule_range((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
    (p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,(p_scope->>'assignmentVersion')::bigint,(p_scope->>'employmentVersion')::bigint,
    p_from,p_until,(p_scope->>'modeVersion')::bigint,null);
  if q->>'status' is distinct from 'complete' or q->>'scheduleRevision' is null
    or length(q->>'scheduleRevision')<>64 or q->>'scheduleRevision'!~'^[0-9a-f]{64}$'
    or jsonb_typeof(q->'versionPins') is distinct from 'array' then return null; end if;
  if jsonb_array_length(q->'versionPins')<>p_until-p_from then return null; end if;
  return jsonb_build_object('scheduleRevision',q->'scheduleRevision','versionPins',q->'versionPins');
end $$;

-- The whole-period roster receipt binds the actual proposed view. Only
-- day-version dependencies for shift-designated days are retained for
-- later calculation; changing a fixed/rule-only day's roster does not
-- invalidate a confirmed holiday designation by itself.
create function private.attendance_v2_holiday_schedule_link(p_coverage jsonb,p_days jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('scheduleRevision',p_coverage->'scheduleRevision','versionPins',
    (select jsonb_agg(x.v order by x.i) from jsonb_array_elements(p_coverage->'versionPins') with ordinality x(v,i)
      where exists(select 1 from jsonb_array_elements(p_days) d(v) where d.v->>'basis'='shift_designation' and d.v->'day'=x.v->'day')))
  where p_coverage is not null and private.attendance_v2_holiday_needs_schedule(p_days)
$$;

create function private.attendance_v2_holiday_schedule_link_current(p_scope jsonb,p_from date,p_until date,p_days jsonb,p_link jsonb)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare coverage jsonb;
begin
  if not private.attendance_v2_holiday_needs_schedule(p_days) then return p_link is null; end if;
  if p_link is null then return false; end if;
  coverage:=private.attendance_v2_holiday_schedule_coverage(p_scope,p_from,p_until);
  return coverage is not null and private.attendance_v2_holiday_schedule_link(coverage,p_days) is not distinct from p_link;
end $$;

create or replace function private.attendance_v2_holiday_reviewable(p private.attendance_v2_holiday_calendar_proposals,p_scope jsonb,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare owner_scope jsonb; h jsonb;
begin
  if p_scope is null or p.proposal_id is null or p.expires_at<=p_at or p.proposer_actor_id=auth.uid()
    or p.proposer_person_id=(p_scope->>'person')::uuid
    or (p.organization_id,p.employer_id,p.worker_id,p.worker_person_id,p.office_id,p.assignment_version,p.employment_version,
      p.binding_version,p.mode_version) is distinct from ((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
      (p_scope->>'worker')::uuid,(p_scope->>'workerPerson')::uuid,(p_scope->>'office')::uuid,(p_scope->>'assignmentVersion')::bigint,
      (p_scope->>'employmentVersion')::bigint,(p_scope->>'bindingVersion')::bigint,(p_scope->>'modeVersion')::bigint)
    or exists(select 1 from private.attendance_v2_holiday_calendar_versions v where v.proposal_id=p.proposal_id)
  then return false; end if;
  owner_scope:=private.attendance_v2_holiday_scope(p.organization_id,p.proposer_grant_version,p.period_from,p.period_until,
    'attendance-holiday-calendar-propose',p.proposer_actor_id,p_at);
  if owner_scope is null or owner_scope->'person' is distinct from to_jsonb(p.proposer_person_id)
    or (owner_scope->'employer',owner_scope->'worker',owner_scope->'workerPerson',owner_scope->'assignmentVersion',
      owner_scope->'employmentVersion',owner_scope->'bindingVersion',owner_scope->'modeVersion')
      is distinct from (p_scope->'employer',p_scope->'worker',p_scope->'workerPerson',p_scope->'assignmentVersion',
        p_scope->'employmentVersion',p_scope->'bindingVersion',p_scope->'modeVersion') then return false; end if;
  h:=private.attendance_v2_holiday_heads(p_scope,p.period_from,p.period_until);
  return coalesce(h is not null and p.previous_heads=private.attendance_v2_holiday_head_pin(h)
    and p.rule_snapshot=private.attendance_v2_holiday_rule(p_scope,p.period_from,p.period_until)
    and private.attendance_v2_holiday_schedule_link_current(p_scope,p.period_from,p.period_until,p.days,p.schedule_link)
    and p.adjustments=private.attendance_v2_holiday_adjustment_evidence(p_scope,p.period_from,p.period_until,p.days,
      (select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(p.adjustments) x(v)),
      h,p.registered_at,p_at),false);
end $$;

create function private.attendance_v2_holiday_propose_with_schedule(
  p_organization_id uuid,p_period_from date,p_period_until date,p_grant_version bigint,p_expected_head text,
  p_days jsonb,p_adjustments jsonb,p_reason text,p_expected_schedule_pin text
) returns text language plpgsql volatile security invoker set search_path='' as $$
declare s jsonb; h jsonb; rules jsonb; adjustment_evidence jsonb; coverage jsonb; linked jsonb; k uuid; t timestamptz:=clock_timestamp(); after_at timestamptz;
begin
  if not private.attendance_v2_holiday_browser(p_organization_id,t)
    or not private.attendance_v2_holiday_days_valid(p_period_from,p_period_until,p_days)
    or not private.attendance_v2_holiday_adjustments_valid(p_days,p_adjustments)
    or p_reason is null or length(p_reason) not between 1 and 500 or btrim(p_reason)<>p_reason or p_reason~'[[:cntrl:]]'
    or p_expected_head is null or length(p_expected_head)<>64 or p_expected_head!~'^[0-9a-f]{64}$' then return 'held'; end if;
  s:=private.attendance_v2_holiday_scope(p_organization_id,p_grant_version,p_period_from,p_period_until,
    'attendance-holiday-calendar-propose',auth.uid(),t);
  if not private.attendance_v2_holiday_lock(p_organization_id,s,true)
    or not private.attendance_v2_holiday_current(s,p_period_from,p_period_until,'attendance-holiday-calendar-propose') then return 'held'; end if;
  t:=clock_timestamp();
  h:=private.attendance_v2_holiday_heads(s,p_period_from,p_period_until);
  rules:=private.attendance_v2_holiday_rule(s,p_period_from,p_period_until);
  if h is null or rules is null or private.attendance_v2_holiday_digest(jsonb_build_object('heads',private.attendance_v2_holiday_head_pin(h),'rule',rules))
    is distinct from p_expected_head then return 'held'; end if;
  if private.attendance_v2_holiday_needs_schedule(p_days) then
    coverage:=private.attendance_v2_holiday_schedule_coverage(s,p_period_from,p_period_until);
    if coverage is null or p_expected_schedule_pin is distinct from coverage->>'scheduleRevision' then return 'held'; end if;
    linked:=private.attendance_v2_holiday_schedule_link(coverage,p_days);
    if linked is null or linked->'versionPins' is null
      or jsonb_typeof(linked->'versionPins') is distinct from 'array'
      or jsonb_array_length(linked->'versionPins')<>(select count(*) from jsonb_array_elements(p_days) x(v) where x.v->>'basis'='shift_designation')
      then return 'held'; end if;
  elsif p_expected_schedule_pin is not null then return 'held';
  end if;
  adjustment_evidence:=private.attendance_v2_holiday_adjustment_evidence(s,p_period_from,p_period_until,p_days,p_adjustments,h,t,t);
  if adjustment_evidence is null then return 'held'; end if;
  if exists(select 1 from private.attendance_v2_holiday_calendar_proposals p where
    (p.organization_id,p.employer_id,p.worker_id,p.binding_version,p.mode_version,p.period_from,p.period_until)
      =(p_organization_id,(s->>'employer')::uuid,(s->>'worker')::uuid,(s->>'bindingVersion')::bigint,
      (s->>'modeVersion')::bigint,p_period_from,p_period_until)
    and p.previous_heads=private.attendance_v2_holiday_head_pin(h) and p.expires_at>t
    and not exists(select 1 from private.attendance_v2_holiday_calendar_versions v where v.proposal_id=p.proposal_id)
    and private.attendance_v2_holiday_scope(p_organization_id,p.proposer_grant_version,p_period_from,p_period_until,
      'attendance-holiday-calendar-propose',p.proposer_actor_id,t) is not null) then return 'held'; end if;
  insert into private.attendance_v2_holiday_calendar_proposals(organization_id,employer_id,worker_id,worker_person_id,office_id,
    employment_version,assignment_version,binding_version,mode_version,period_from,period_until,proposer_grant_version,
    proposer_actor_id,proposer_person_id,previous_heads,rule_snapshot,days,adjustments,reason,registered_at,expires_at,schedule_link)
    values(p_organization_id,(s->>'employer')::uuid,(s->>'worker')::uuid,(s->>'workerPerson')::uuid,(s->>'office')::uuid,
      (s->>'employmentVersion')::bigint,(s->>'assignmentVersion')::bigint,(s->>'bindingVersion')::bigint,(s->>'modeVersion')::bigint,
      p_period_from,p_period_until,p_grant_version,auth.uid(),(s->>'person')::uuid,private.attendance_v2_holiday_head_pin(h),
      rules,p_days,adjustment_evidence,p_reason,t,t+interval '30 minutes',linked) returning proposal_id into k;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.holiday_calendar.proposed','attendance_v2_holiday_calendar',k::text,auth.jwt()->>'session_id','success');
  after_at:=clock_timestamp();
  if not private.attendance_v2_holiday_current(s,p_period_from,p_period_until,'attendance-holiday-calendar-propose')
    or h is distinct from private.attendance_v2_holiday_heads(s,p_period_from,p_period_until)
    or rules is distinct from private.attendance_v2_holiday_rule(s,p_period_from,p_period_until)
    or not private.attendance_v2_holiday_schedule_link_current(s,p_period_from,p_period_until,p_days,linked)
    or adjustment_evidence is distinct from private.attendance_v2_holiday_adjustment_evidence(
      s,p_period_from,p_period_until,p_days,p_adjustments,h,t,after_at) then raise check_violation; end if;
  return 'proposed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;


-- Existing fixed/rule-designation RPC has unchanged signature, but cannot
-- create an unpinned new shift-designated calendar after this migration.
create or replace function public.propose_attendance_v2_holiday_calendar(
  p_organization_id uuid,p_period_from date,p_period_until date,p_grant_version bigint,p_expected_head text,
  p_days jsonb,p_adjustments jsonb,p_reason text
) returns text language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_holiday_propose_with_schedule(p_organization_id,p_period_from,p_period_until,p_grant_version,
    p_expected_head,p_days,p_adjustments,p_reason,null)
$$;
create function public.propose_attendance_v2_holiday_calendar_with_schedule(
  p_organization_id uuid,p_period_from date,p_period_until date,p_grant_version bigint,p_expected_head text,
  p_days jsonb,p_adjustments jsonb,p_reason text,p_expected_schedule_pin text
) returns text language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_holiday_propose_with_schedule(p_organization_id,p_period_from,p_period_until,p_grant_version,
    p_expected_head,p_days,p_adjustments,p_reason,p_expected_schedule_pin)
$$;
revoke all on function private.attendance_v2_holiday_needs_schedule(jsonb),
  private.attendance_v2_holiday_schedule_coverage(jsonb,date,date),private.attendance_v2_holiday_schedule_link(jsonb,jsonb),
  private.attendance_v2_holiday_schedule_link_current(jsonb,date,date,jsonb,jsonb),
  private.attendance_v2_holiday_propose_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text),
  public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text) to authenticated;

create or replace function public.confirm_attendance_v2_holiday_calendar(
  p_organization_id uuid,p_proposal_id uuid,p_review_id uuid,p_grant_version bigint,p_proof text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare p private.attendance_v2_holiday_calendar_proposals%rowtype; s jsonb; t timestamptz:=clock_timestamp(); v bigint; h jsonb; old_h jsonb;
begin
  if not private.attendance_v2_holiday_browser(p_organization_id,t) then return 'held'; end if;
  select q.* into p from private.attendance_v2_holiday_calendar_proposals q where
    (q.organization_id,q.proposal_id,q.review_id)=(p_organization_id,p_proposal_id,p_review_id);
  if not found then return 'held'; end if;
  s:=private.attendance_v2_holiday_scope(p_organization_id,p_grant_version,p.period_from,p.period_until,
    'attendance-holiday-calendar-confirm',auth.uid(),t);
  if s is null or p.proposer_person_id=(s->>'person')::uuid
    or (p.employer_id,p.worker_id,p.binding_version) is distinct from
      ((s->>'employer')::uuid,(s->>'worker')::uuid,(s->>'bindingVersion')::bigint)
    or not private.attendance_v2_holiday_lock(p_organization_id,s,true,p.proposer_actor_id)
    or not private.attendance_v2_holiday_current(s,p.period_from,p.period_until,'attendance-holiday-calendar-confirm')
    or not private.attendance_v2_holiday_reviewable(p,s,clock_timestamp())
    or not public.current_user_has_password()
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_proposal_id,null,p_review_id,p_proof)
    then return 'held'; end if;
  t:=clock_timestamp();
  if not private.attendance_v2_holiday_current(s,p.period_from,p.period_until,'attendance-holiday-calendar-confirm')
    or not private.attendance_v2_holiday_reviewable(p,s,t) then raise check_violation; end if;
  old_h:=private.attendance_v2_holiday_heads(s,p.period_from,p.period_until);
  insert into private.attendance_v2_holiday_calendar_versions(proposal_id,confirmer_grant_version,confirmer_actor_id,confirmer_person_id,confirmed_at)
    values(p.proposal_id,p_grant_version,auth.uid(),(s->>'person')::uuid,t) returning version into v;
  insert into private.attendance_v2_holiday_calendar_days(employer_id,worker_id,day,version,evidence)
    select p.employer_id,p.worker_id,(x.a->>'day')::date,v,x.a from jsonb_array_elements(p.days) x(a);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.holiday_calendar.confirmed','attendance_v2_holiday_calendar',p.proposal_id::text,
      auth.jwt()->>'session_id',p_review_id::text,'success');
  t:=clock_timestamp();
  h:=private.attendance_v2_holiday_heads(s,p.period_from,p.period_until);
  if t>=p.expires_at or not private.attendance_v2_holiday_current(s,p.period_from,p.period_until,'attendance-holiday-calendar-confirm')
    or private.attendance_v2_holiday_scope(p_organization_id,p.proposer_grant_version,p.period_from,p.period_until,
      'attendance-holiday-calendar-propose',p.proposer_actor_id,t) is null
    or p.rule_snapshot is distinct from private.attendance_v2_holiday_rule(s,p.period_from,p.period_until)
    or not private.attendance_v2_holiday_schedule_link_current(s,p.period_from,p.period_until,p.days,p.schedule_link)
    or p.adjustments is distinct from private.attendance_v2_holiday_adjustment_evidence(s,p.period_from,p.period_until,p.days,
      (select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(p.adjustments) x(v)),old_h,p.registered_at,t)
    or h is null or exists(select 1 from jsonb_array_elements(h) x(a) where (x.a->>'version')::bigint is distinct from v)
    then raise check_violation; end if;
  return 'confirmed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;
