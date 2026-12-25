-- #296: expose only scoped version references needed for human review.
-- Older unpinned shift-designated evidence stays history and held.
create or replace function private.attendance_v2_holiday_heads(p_scope jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare d date; h record; result jsonb:='[]'::jsonb;
begin
  if p_scope is null or not private.attendance_v2_holiday_range_valid(p_from,p_until) then return null; end if;
  for d in select p_from+i from generate_series(0,p_until-p_from-1) i loop
    select x.version,x.evidence,v.confirmed_at,p.proposal_id,p.organization_id,p.office_id,p.worker_person_id,
      p.assignment_version,p.employment_version,p.mode_version,p.registered_at,p.adjustments,p.rule_snapshot,p.schedule_link
      into h from private.attendance_v2_holiday_calendar_days x
      join private.attendance_v2_holiday_calendar_versions v using(version)
      join private.attendance_v2_holiday_calendar_proposals p using(proposal_id)
      where (x.employer_id,x.worker_id,x.day)=((p_scope->>'employer')::uuid,(p_scope->>'worker')::uuid,d)
      order by x.version desc limit 1;
    if found then
      if (h.organization_id,h.office_id,h.worker_person_id,h.assignment_version,h.employment_version)
        is distinct from ((p_scope->>'organization')::uuid,(p_scope->>'office')::uuid,(p_scope->>'workerPerson')::uuid,
          (p_scope->>'assignmentVersion')::bigint,(p_scope->>'employmentVersion')::bigint) then return null; end if;
      result:=result||jsonb_build_array(jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),'version',h.version,'row',h.evidence,
        'proposalId',h.proposal_id,'modeVersion',h.mode_version,'registeredAt',h.registered_at,'confirmedAt',h.confirmed_at,'adjustments',h.adjustments,
        'scheduleLink',h.schedule_link,'ruleVersion',h.rule_snapshot->'ruleVersion','contextVersion',h.rule_snapshot->'contextVersion','sourceBasisId',h.rule_snapshot->'sourceBasisId'));
    else
      result:=result||jsonb_build_array(jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),'version',null));
    end if;
  end loop;
  return result;
end $$;

create or replace function private.attendance_v2_holiday_workbench(p_org uuid,p_from date,p_until date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); g record; gids bigint[]; s jsonb; h jsonb; rules jsonb; pending private.attendance_v2_holiday_calendar_proposals%rowtype;
  card jsonb; cards jsonb:='[]'::jsonb; readiness text; coverage jsonb;
begin
  if not private.attendance_v2_holiday_range_valid(p_from,p_until) or not private.attendance_v2_holiday_browser(p_org,t) then return null; end if;
  -- Bound returned classified days even across multiple worker grants.
  select array_agg(q.grant_version order by q.grant_version) into gids from private.attendance_v2_holiday_grants(p_org,p_from,p_until,t) q;
  if gids is null or cardinality(gids)*(p_until-p_from)>4000 then return null; end if;
  for g in select x.version,x.operation from private.attendance_v2_privilege_events x where x.version=any(gids) order by x.version loop
    s:=private.attendance_v2_holiday_scope(p_org,g.version,p_from,p_until,g.operation,auth.uid(),clock_timestamp());
    if not private.attendance_v2_holiday_lock(p_org,s,false)
      or not private.attendance_v2_holiday_current(s,p_from,p_until,g.operation) then return null; end if;
    h:=private.attendance_v2_holiday_heads(s,p_from,p_until);
    if h is null then continue; end if;
    rules:=private.attendance_v2_holiday_rule(s,p_from,p_until);
    readiness:='held';
    if rules is not null and not exists(select 1 from jsonb_array_elements(h) x(v) where x.v->>'version' is null)
      and private.resolve_attendance_v2_holiday_calendar(p_org,(s->>'employer')::uuid,(s->>'office')::uuid,
        (s->>'worker')::uuid,(s->>'assignmentVersion')::bigint,(s->>'employmentVersion')::bigint,
        p_from,p_until,(s->>'modeVersion')::bigint,private.attendance_v2_holiday_head_pin(h)) is not null then
      readiness:='current';
    end if;
    coverage:=case when rules is not null then private.attendance_v2_holiday_schedule_coverage(s,p_from,p_until) end;
    card:=jsonb_build_object('calendarStatus',readiness,'scheduleStatus',case when coverage is null then 'held' else 'current' end,
      'scheduleVersions',coalesce(coverage->'versionPins','[]'::jsonb),'grantVersion',g.version,'workerLabel',s->'workerLabel','officeLabel',s->'officeLabel',
      'current',private.attendance_v2_holiday_project_heads(h,false),'ruleStatus',case when rules is null then 'held' else 'resolved' end,
      'ruleVersion',rules->'ruleVersion');
    -- Only pending proposals with still-current same subject/role lineage.
    -- Older arbitrary ranges are accessed by choosing their same range.
    select p.* into pending from private.attendance_v2_holiday_calendar_proposals p where
      (p.organization_id,p.employer_id,p.worker_id,p.binding_version,p.mode_version,p.period_from,p.period_until)
        =(p_org,(s->>'employer')::uuid,(s->>'worker')::uuid,(s->>'bindingVersion')::bigint,(s->>'modeVersion')::bigint,p_from,p_until)
      and p.previous_heads=private.attendance_v2_holiday_head_pin(h) and p.expires_at>clock_timestamp()
      and not exists(select 1 from private.attendance_v2_holiday_calendar_versions v where v.proposal_id=p.proposal_id)
      and private.attendance_v2_holiday_scope(p_org,p.proposer_grant_version,p_from,p_until,
        'attendance-holiday-calendar-propose',p.proposer_actor_id,clock_timestamp()) is not null
      order by p.registered_at desc,p.proposal_id limit 1;
    if rules is not null and g.operation='attendance-holiday-calendar-propose' and pending.proposal_id is null
      and not exists(select 1 from jsonb_array_elements(h) x(v)
        cross join lateral jsonb_array_elements(coalesce(x.v->'adjustments','[]'::jsonb)) z(v)
        where x.v->>'day' in (z.v->>'originalDay',z.v->>'replacementDay')
          and ((z.v->>'originalDay')::date<p_from or (z.v->>'originalDay')::date>=p_until
            or (z.v->>'replacementDay')::date<p_from or (z.v->>'replacementDay')::date>=p_until)) then
      card:=card||jsonb_build_object('action','propose','schedulePin',coverage->'scheduleRevision',
        'headPin',private.attendance_v2_holiday_digest(jsonb_build_object('heads',private.attendance_v2_holiday_head_pin(h),'rule',rules)));
    elsif rules is not null and g.operation='attendance-holiday-calendar-confirm'
      and private.attendance_v2_holiday_reviewable(pending,s,clock_timestamp()) then
      card:=card||jsonb_build_object('action','confirm','proposalId',pending.proposal_id,'reviewId',pending.review_id,
        'proposedAt',pending.registered_at,'expiresAt',pending.expires_at,'reason',pending.reason,'days',pending.days,
        'adjustments',(select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(pending.adjustments) x(v)),
        'approvedSchedulePins',coalesce(pending.schedule_link->'versionPins','[]'::jsonb),
        'canReauthenticateWithPassword',public.current_user_has_password());
    else
      card:=card||jsonb_build_object('action','none');
    end if;
    if not private.attendance_v2_holiday_current(s,p_from,p_until,g.operation) then return null; end if;
    cards:=cards||jsonb_build_array(card);
  end loop;
  if not private.attendance_v2_holiday_browser(p_org,clock_timestamp())
    or gids is distinct from (select array_agg(q.grant_version order by q.grant_version)
      from private.attendance_v2_holiday_grants(p_org,p_from,p_until,clock_timestamp()) q) then return null; end if;
  return jsonb_build_object('from',to_char(p_from,'YYYY-MM-DD'),'until',to_char(p_until,'YYYY-MM-DD'),'cards',cards);
end $$;

create or replace function private.resolve_attendance_v2_holiday_calendar(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_from date,p_until date,
  p_mode_version bigint,p_expected_versions jsonb default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare person uuid; s jsonb; h jsonb; rules jsonb; pins jsonb; change jsonb; a jsonb; b jsonb; adjustments jsonb:='[]'::jsonb;
  duty jsonb; rows jsonb; coverage jsonb; schedule_approval_pins jsonb:='[]'::jsonb; shift_day jsonb; approved_pin jsonb; live_pin jsonb;
begin
  if not private.attendance_v2_holiday_range_valid(p_from,p_until) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=p_employer for share;
  if not found then return null; end if;
  select x.person_id into person from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id)=(p_employer,p_worker);
  if not found then return null; end if;
  s:=jsonb_build_object('organization',p_org,'employer',p_employer,'office',p_office,'worker',p_worker,'workerPerson',person,
    'assignmentVersion',p_assignment,'employmentVersion',p_employment,'modeVersion',p_mode_version);
  rules:=private.attendance_v2_holiday_rule(s,p_from,p_until);
  h:=private.attendance_v2_holiday_heads(s,p_from,p_until);
  if rules is null or h is null or exists(select 1 from jsonb_array_elements(h) x(v)
    where x.v->>'version' is null or x.v->'modeVersion' is distinct from to_jsonb(p_mode_version)
      or x.v->'ruleVersion' is distinct from rules->'ruleVersion'
      or x.v->'contextVersion' is distinct from rules->'contextVersion' or x.v->'sourceBasisId' is distinct from rules->'sourceBasisId') then return null; end if;
  pins:=private.attendance_v2_holiday_head_pin(h);
  if p_expected_versions is not null and pins is distinct from p_expected_versions then return null; end if;
  if exists(select 1 from jsonb_array_elements(h) x(v) where x.v->'row'->>'basis'='shift_designation') then
    coverage:=private.attendance_v2_holiday_schedule_coverage(s,p_from,p_until);
    if coverage is null then return null; end if;
    for shift_day in select x.v from jsonb_array_elements(h) with ordinality x(v,i)
      where x.v->'row'->>'basis'='shift_designation' order by x.i loop
      if jsonb_typeof(shift_day->'scheduleLink'->'versionPins') is distinct from 'array'
        or shift_day->'scheduleLink'->>'scheduleRevision' is null then return null; end if;
      -- No retrospective inference from a current version. Require the
      -- exact date/version captured at original human approval.
      select z.v into strict approved_pin from jsonb_array_elements(shift_day->'scheduleLink'->'versionPins') z(v)
        where z.v->'day'=shift_day->'day';
      select z.v into strict live_pin from jsonb_array_elements(coverage->'versionPins') z(v)
        where z.v->'day'=shift_day->'day';
      if approved_pin is distinct from live_pin then return null; end if;
      schedule_approval_pins:=schedule_approval_pins||jsonb_build_array(approved_pin);
    end loop;
  end if;
  for change in select distinct y.a from jsonb_array_elements(h) x(v)
    cross join lateral jsonb_array_elements(x.v->'adjustments') y(a)
    where x.v->>'day' in (y.a->>'originalDay',y.a->>'replacementDay') order by y.a loop
    select x.v into a from jsonb_array_elements(h) x(v) where x.v->>'day'=change->>'originalDay';
    select x.v into b from jsonb_array_elements(h) x(v) where x.v->>'day'=change->>'replacementDay';
    if a is null or b is null or a->'version' is distinct from b->'version'
      or not exists(select 1 from jsonb_array_elements(b->'adjustments') z(v) where z.v=change) then return null; end if;
    if change->>'kind'='retroactive_rest' then
      duty:=private.read_attendance_v2_approved_manual_day(p_org,p_employer,p_office,p_worker,
        (change->>'originalDay')::date,p_mode_version);
      if duty->>'status' is distinct from 'approved' or private.attendance_v2_holiday_digest(duty) is distinct from change->>'actualEvidencePin'
        then return null; end if;
    end if;
    adjustments:=adjustments||jsonb_build_array((change-'input'::text-'actualEvidencePin'::text)||jsonb_build_object(
      'originalVersion',a->'version','replacementVersion',b->'version'));
  end loop;
  select jsonb_agg((x.v->'row')||jsonb_build_object('version',x.v->'version') order by x.i)
    into rows from jsonb_array_elements(h) with ordinality x(v,i);
  if h is distinct from private.attendance_v2_holiday_heads(s,p_from,p_until)
    or rules is distinct from private.attendance_v2_holiday_rule(s,p_from,p_until)
    or (coverage is not null and coverage is distinct from private.attendance_v2_holiday_schedule_coverage(s,p_from,p_until))
    then return null; end if;
  return jsonb_build_object('status','approved','calendarVersionPin',private.attendance_v2_holiday_digest(
    jsonb_build_object('scope',s,'rule',rules,'pins',pins)||case when jsonb_array_length(schedule_approval_pins)>0
      then jsonb_build_object('scheduleApprovalPins',schedule_approval_pins) else '{}'::jsonb end),
    'ruleVersion',rules->'ruleVersion','versionPins',pins,'days',rows,'adjustments',adjustments,
    'scheduleApprovalPins',schedule_approval_pins);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
