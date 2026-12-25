-- Calendar writer does not publish source rules, schedule or payroll.
-- The independently confirmed rule resolver is supplied by #284; a held
-- or absent rule is never replaced by an assumed holiday regime.
create function private.attendance_v2_holiday_rule(p_scope jsonb,p_from date,p_until date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r jsonb;
begin
  r:=private.resolve_attendance_v2_ordinary_rule_version((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
    (p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,(p_scope->>'assignmentVersion')::bigint,(p_scope->>'employmentVersion')::bigint,
    p_from,p_until,(p_scope->>'modeVersion')::bigint,null);
  if r->>'status' is distinct from 'resolved' or r->>'regime' is distinct from 'ordinary'
    or r->>'ruleVersion' is null or r->>'contextVersion' is null or r->>'sourceBasisId' is null then return null; end if;
  return r;
end $$;

-- Latest per individual/employer/day. Unauthorized other assignment is
-- not interpreted as absent: fail closed before exposing any result.
create function private.attendance_v2_holiday_heads(p_scope jsonb,p_from date,p_until date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare d date; h record; result jsonb:='[]'::jsonb;
begin
  if p_scope is null or not private.attendance_v2_holiday_range_valid(p_from,p_until) then return null; end if;
  for d in select p_from+i from generate_series(0,p_until-p_from-1) i loop
    select x.version,x.evidence,v.confirmed_at,p.proposal_id,p.organization_id,p.office_id,p.worker_person_id,
      p.assignment_version,p.employment_version,p.mode_version,p.registered_at,p.adjustments,p.rule_snapshot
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
        'ruleVersion',h.rule_snapshot->'ruleVersion','contextVersion',h.rule_snapshot->'contextVersion','sourceBasisId',h.rule_snapshot->'sourceBasisId'));
    else
      result:=result||jsonb_build_array(jsonb_build_object('day',to_char(d,'YYYY-MM-DD'),'version',null));
    end if;
  end loop;
  return result;
end $$;

create function private.attendance_v2_holiday_head_pin(p_heads jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_agg(jsonb_build_object('day',x.v->'day','version',x.v->'version') order by x.i)
    from jsonb_array_elements(p_heads) with ordinality x(v,i)
$$;

create function private.attendance_v2_holiday_digest(p_value jsonb)
returns text language sql immutable strict security invoker set search_path='' as $$
  select encode(sha256(convert_to(p_value::text,'UTF8')),'hex')
$$;

-- Preserve sealed adjustment evidence on a subsequent unchanged pair.
-- Both original and replacement are required in any range changing a
-- previously confirmed pair; no silently detached half of a substitution.
create function private.attendance_v2_holiday_adjustment_evidence(
  p_scope jsonb,p_from date,p_until date,p_days jsonb,p_adjustments jsonb,p_heads jsonb,p_registered_at timestamptz,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare row jsonb; prev jsonb; orig jsonb; replacement jsonb; old_orig jsonb; old_repl jsonb; prior jsonb;
  duty jsonb; end_second bigint; result jsonb:='[]'::jsonb; start_at timestamptz; repl_at timestamptz;
begin
  if not private.attendance_v2_holiday_days_valid(p_from,p_until,p_days)
    or not private.attendance_v2_holiday_adjustments_valid(p_days,p_adjustments) or p_heads is null then return null; end if;
  for prev in select distinct y.a from jsonb_array_elements(p_heads) h(v)
    cross join lateral jsonb_array_elements(coalesce(h.v->'adjustments','[]'::jsonb)) y(a)
    where h.v->>'day' in (y.a->>'originalDay',y.a->>'replacementDay') loop
    if (prev->>'originalDay')::date<p_from or (prev->>'originalDay')::date>=p_until
      or (prev->>'replacementDay')::date<p_from or (prev->>'replacementDay')::date>=p_until then return null; end if;
    -- Once either date has begun, do not erase or replace the earlier
    -- designation by a backdated "substitution". Keep the historical pair.
    if p_at>=least((prev->>'originalDay')::date::timestamp at time zone 'Asia/Tokyo',
       (prev->>'replacementDay')::date::timestamp at time zone 'Asia/Tokyo')
      and not exists(select 1 from jsonb_array_elements(p_adjustments) q(v)
        where q.v=prev->'input') then return null; end if;
  end loop;
  for row in select x.v from jsonb_array_elements(p_adjustments) x(v)
    order by x.v->>'originalDay',x.v->>'replacementDay' loop
    start_at:=(row->>'originalDay')::date::timestamp at time zone 'Asia/Tokyo';
    repl_at:=(row->>'replacementDay')::date::timestamp at time zone 'Asia/Tokyo';
    select x.v into orig from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'originalDay';
    select x.v into replacement from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'replacementDay';
    select x.v into old_orig from jsonb_array_elements(p_heads) x(v) where x.v->>'day'=row->>'originalDay';
    select x.v into old_repl from jsonb_array_elements(p_heads) x(v) where x.v->>'day'=row->>'replacementDay';
    select y.v into prior from jsonb_array_elements(coalesce(old_orig->'adjustments','[]'::jsonb)) y(v)
      where y.v->'input'=row and y.v->>'originalDay'=row->>'originalDay' and y.v->>'replacementDay'=row->>'replacementDay';
    if prior is not null and old_orig->'version'=old_repl->'version'
      and old_orig->'row'=orig and old_repl->'row'=replacement then
      if row->>'kind'='predesignated_substitute' then
        result:=result||jsonb_build_array(prior); continue;
      end if;
      duty:=private.read_attendance_v2_approved_manual_day((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
        (p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,(row->>'originalDay')::date,(p_scope->>'modeVersion')::bigint);
      if duty->>'status'='approved' and private.attendance_v2_holiday_digest(duty)=prior->>'actualEvidencePin' then
        result:=result||jsonb_build_array(prior); continue;
      end if;
    end if;
    if row->>'kind'='predesignated_substitute' then
      if p_registered_at>=least(start_at,repl_at) or p_at>=least(start_at,repl_at) then return null; end if;
      result:=result||jsonb_build_array(row||jsonb_build_object('input',row,'decidedAt',p_registered_at));
    else
      -- A compensatory rest after the fact must be grounded in the exact
      -- approved work day; a service record, proposed shift or free-form
      -- timestamp does not prove completed work. No actual detail is returned.
      duty:=private.read_attendance_v2_approved_manual_day((p_scope->>'organization')::uuid,(p_scope->>'employer')::uuid,
        (p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,(row->>'originalDay')::date,(p_scope->>'modeVersion')::bigint);
      if duty->>'status' is distinct from 'approved' or duty->'assignmentVersion' is distinct from p_scope->'assignmentVersion'
        or duty->'employmentVersion' is distinct from p_scope->'employmentVersion' or duty->>'approvalVersion' is null
        or jsonb_typeof(duty->'intervals') is distinct from 'array' then return null; end if;
      select max((x.v->>'endSecond')::bigint) into end_second from jsonb_array_elements(duty->'intervals') x(v)
        where x.v->>'kind'='work';
      if end_second is null or to_timestamp(end_second)<=start_at or to_timestamp(end_second)>least(p_registered_at,repl_at)
        then return null; end if;
      result:=result||jsonb_build_array(row||jsonb_build_object('input',row,'decidedAt',p_registered_at,
        'originalDutyEndedAt',to_timestamp(end_second),'actualEvidencePin',private.attendance_v2_holiday_digest(duty)));
    end if;
  end loop;
  return result;
end $$;

create function private.attendance_v2_holiday_reviewable(p private.attendance_v2_holiday_calendar_proposals,p_scope jsonb,p_at timestamptz)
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
    and p.adjustments=private.attendance_v2_holiday_adjustment_evidence(p_scope,p.period_from,p.period_until,p.days,
      (select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(p.adjustments) x(v)),
      h,p.registered_at,p_at),false);
end $$;

create function public.propose_attendance_v2_holiday_calendar(
  p_organization_id uuid,p_period_from date,p_period_until date,p_grant_version bigint,p_expected_head text,
  p_days jsonb,p_adjustments jsonb,p_reason text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare s jsonb; h jsonb; rules jsonb; adjustment_evidence jsonb; k uuid; t timestamptz:=clock_timestamp(); after_at timestamptz;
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
    proposer_actor_id,proposer_person_id,previous_heads,rule_snapshot,days,adjustments,reason,registered_at,expires_at)
    values(p_organization_id,(s->>'employer')::uuid,(s->>'worker')::uuid,(s->>'workerPerson')::uuid,(s->>'office')::uuid,
      (s->>'employmentVersion')::bigint,(s->>'assignmentVersion')::bigint,(s->>'bindingVersion')::bigint,(s->>'modeVersion')::bigint,
      p_period_from,p_period_until,p_grant_version,auth.uid(),(s->>'person')::uuid,private.attendance_v2_holiday_head_pin(h),
      rules,p_days,adjustment_evidence,p_reason,t,t+interval '30 minutes') returning proposal_id into k;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.holiday_calendar.proposed','attendance_v2_holiday_calendar',k::text,auth.jwt()->>'session_id','success');
  after_at:=clock_timestamp();
  if not private.attendance_v2_holiday_current(s,p_period_from,p_period_until,'attendance-holiday-calendar-propose')
    or h is distinct from private.attendance_v2_holiday_heads(s,p_period_from,p_period_until)
    or rules is distinct from private.attendance_v2_holiday_rule(s,p_period_from,p_period_until)
    or adjustment_evidence is distinct from private.attendance_v2_holiday_adjustment_evidence(
      s,p_period_from,p_period_until,p_days,p_adjustments,h,t,after_at) then raise check_violation; end if;
  return 'proposed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

create function public.confirm_attendance_v2_holiday_calendar(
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
    or p.adjustments is distinct from private.attendance_v2_holiday_adjustment_evidence(s,p.period_from,p.period_until,p.days,
      (select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(p.adjustments) x(v)),old_h,p.registered_at,t)
    or h is null or exists(select 1 from jsonb_array_elements(h) x(a) where (x.a->>'version')::bigint is distinct from v)
    then raise check_violation; end if;
  return 'confirmed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

revoke all on function private.attendance_v2_holiday_rule(jsonb,date,date),
  private.attendance_v2_holiday_heads(jsonb,date,date),private.attendance_v2_holiday_head_pin(jsonb),private.attendance_v2_holiday_digest(jsonb),
  private.attendance_v2_holiday_adjustment_evidence(jsonb,date,date,jsonb,jsonb,jsonb,timestamptz,timestamptz),
  private.attendance_v2_holiday_reviewable(private.attendance_v2_holiday_calendar_proposals,jsonb,timestamptz),
  public.propose_attendance_v2_holiday_calendar(uuid,date,date,bigint,text,jsonb,jsonb,text),
  public.confirm_attendance_v2_holiday_calendar(uuid,uuid,uuid,bigint,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.propose_attendance_v2_holiday_calendar(uuid,date,date,bigint,text,jsonb,jsonb,text),
  public.confirm_attendance_v2_holiday_calendar(uuid,uuid,uuid,bigint,text) to authenticated;
