-- #296 read surfaces. The calculation adapter is private; public reads
-- expose only an authorized workbench or an exact own monthly projection.
create function private.attendance_v2_holiday_adjustment_projection(p_adjustments jsonb,p_day text)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select (x.v->'input')||jsonb_build_object('decidedAt',x.v->'decidedAt',
    'role',case when x.v->>'originalDay'=p_day then 'original' else 'replacement' end)
  from jsonb_array_elements(p_adjustments) x(v) where p_day in (x.v->>'originalDay',x.v->>'replacementDay')
$$;

create function private.attendance_v2_holiday_project_heads(p_heads jsonb,p_own boolean)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_agg(jsonb_build_object('day',x.v->'day','version',x.v->'version',
    'recordedAt',x.v->'registeredAt','confirmedAt',x.v->'confirmedAt',
    'row',case when p_own then (x.v->'row')-'evidenceRef'::text else x.v->'row' end,
    'adjustment',case when j.a is null then null
      when p_own or not exists(select 1 from jsonb_array_elements(p_heads) z(v) where z.v->>'day'=j.a->>'originalDay')
        or not exists(select 1 from jsonb_array_elements(p_heads) z(v) where z.v->>'day'=j.a->>'replacementDay')
      then j.a-'evidenceRef'::text-'originalDay'::text-'replacementDay'::text
      else j.a end) order by x.i)
  from jsonb_array_elements(p_heads) with ordinality x(v,i)
  cross join lateral (select private.attendance_v2_holiday_adjustment_projection(x.v->'adjustments',x.v->>'day') a) j
$$;

-- Do not mix two current scope grants to construct a wider range. Admission
-- selects one exact grant-contained month or partial month as its default.
create function private.attendance_v2_holiday_grants(p_org uuid,p_from date,p_until date,p_at timestamptz)
returns table(grant_version bigint,operation text,period_from date,period_until date)
language sql volatile security invoker set search_path='' as $$
  with possible as materialized (
    select g.version,g.operation,g.employer_id,b.staff_id,
      greatest(g.scope_from,b.valid_from) lo,least(g.scope_until,b.valid_until) hi
    from private.attendance_v2_privilege_events g join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    join private.attendance_v2_office_controls c on (c.organization_id,c.mode,c.state_version)=(p_org,'formal',g.mode_version)
    where g.organization_id=p_org and g.holder_actor_id=auth.uid() and g.kind='grant' and g.relation='other' and g.active
      and g.operation in ('attendance-holiday-calendar-propose','attendance-holiday-calendar-confirm')
      and (private.attendance_v2_privilege_current_event(g.version,p_at)).version=g.version
      and greatest(g.scope_from,b.valid_from)<least(g.scope_until,b.valid_until)
      and ((p_from is null and p_until is null) or (p_from>=greatest(g.scope_from,b.valid_from) and p_until<=least(g.scope_until,b.valid_until)))
    order by g.version limit 65
  ), selected as (
    select p.*,coalesce(p_from,greatest(p.lo,date_trunc('month',least(greatest((p_at at time zone 'Asia/Tokyo')::date,p.lo),p.hi-1)::timestamp)::date)) a
      from possible p
  ), ranged as (
    select s.*,coalesce(p_until,least(s.hi,(date_trunc('month',s.a::timestamp)+interval '1 month')::date)) b from selected s
  )
  select r.version,r.operation,r.a,r.b from ranged r where (select count(*) from possible)<=64
    and private.attendance_v2_holiday_scope(p_org,r.version,r.a,r.b,r.operation,auth.uid(),p_at) is not null
$$;

create function public.read_attendance_v2_holiday_calendar_admission(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp(); g record; s jsonb;
begin
  if not private.attendance_v2_holiday_browser(p_organization_id,t) then return null; end if;
  select * into g from private.attendance_v2_holiday_grants(p_organization_id,null,null,t)
    order by abs(period_from-(t at time zone 'Asia/Tokyo')::date),period_from,grant_version limit 1;
  if not found then return null; end if;
  s:=private.attendance_v2_holiday_scope(p_organization_id,g.grant_version,g.period_from,g.period_until,g.operation,auth.uid(),t);
  if not private.attendance_v2_holiday_lock(p_organization_id,s,false)
    or not private.attendance_v2_holiday_current(s,g.period_from,g.period_until,g.operation) then return null; end if;
  return jsonb_build_object('from',to_char(g.period_from,'YYYY-MM-DD'),'until',to_char(g.period_until,'YYYY-MM-DD'));
exception when serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_holiday_workbench(p_org uuid,p_from date,p_until date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); g record; gids bigint[]; s jsonb; h jsonb; rules jsonb; pending private.attendance_v2_holiday_calendar_proposals%rowtype;
  card jsonb; cards jsonb:='[]'::jsonb; readiness text;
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
    card:=jsonb_build_object('calendarStatus',readiness,'grantVersion',g.version,'workerLabel',s->'workerLabel','officeLabel',s->'officeLabel',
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
      card:=card||jsonb_build_object('action','propose',
        'headPin',private.attendance_v2_holiday_digest(jsonb_build_object('heads',private.attendance_v2_holiday_head_pin(h),'rule',rules)));
    elsif rules is not null and g.operation='attendance-holiday-calendar-confirm'
      and private.attendance_v2_holiday_reviewable(pending,s,clock_timestamp()) then
      card:=card||jsonb_build_object('action','confirm','proposalId',pending.proposal_id,'reviewId',pending.review_id,
        'proposedAt',pending.registered_at,'expiresAt',pending.expires_at,'reason',pending.reason,'days',pending.days,
        'adjustments',(select coalesce(jsonb_agg(x.v->'input'),'[]'::jsonb) from jsonb_array_elements(pending.adjustments) x(v)),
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

create function public.read_attendance_v2_holiday_calendar(p_organization_id uuid,p_period_from date,p_period_until date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb;
begin
  a:=private.attendance_v2_holiday_workbench(p_organization_id,p_period_from,p_period_until);
  if a is null or a is distinct from private.attendance_v2_holiday_workbench(p_organization_id,p_period_from,p_period_until) then return null; end if;
  return a;
exception when serialization_failure or deadlock_detected then return null;
end $$;

-- Formal evaluator's internal provider. Caller must separately prove the
-- purpose-specific permission, complete employer coverage, period and
-- browser session. It cannot read a partial, stale or unknown calendar.
-- Returned raw day tags plus adjustment evidence match existing #296 kernel;
-- schedule coverage is independent and must be verified by its own provider.
create function private.resolve_attendance_v2_holiday_calendar(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_from date,p_until date,
  p_mode_version bigint,p_expected_versions jsonb default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare person uuid; s jsonb; h jsonb; rules jsonb; pins jsonb; change jsonb; a jsonb; b jsonb; adjustments jsonb:='[]'::jsonb;
  duty jsonb; rows jsonb;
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
    or rules is distinct from private.attendance_v2_holiday_rule(s,p_from,p_until) then return null; end if;
  return jsonb_build_object('status','approved','calendarVersionPin',private.attendance_v2_holiday_digest(
    jsonb_build_object('scope',s,'rule',rules,'pins',pins)),
    'ruleVersion',rules->'ruleVersion','versionPins',pins,'days',rows,'adjustments',adjustments);
end $$;

create function public.read_attendance_v2_own_holiday_calendar(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare proof jsonb; s jsonb; person uuid; h jsonb; until_day date; readiness text;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 then return null; end if;
  proof:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
  if proof is null or ((proof->>'modeVersion')::bigint,(proof->>'grantVersion')::bigint) is distinct from (p_mode_version,p_grant_version) then return null; end if;
  until_day:=(p_period_start+interval '1 month')::date;
  select p.person_id into person from private.attendance_v2_identity_staff p where
    (p.employer_id,p.staff_id)=((proof->>'employer')::uuid,(proof->>'worker')::uuid);
  if not found then return null; end if;
  s:=jsonb_build_object('organization',p_organization_id,'employer',proof->'employer','office',proof->'office','worker',proof->'worker',
    'workerPerson',person,'assignmentVersion',proof->'person'->'assignment','employmentVersion',proof->'person'->'employment','modeVersion',proof->'modeVersion');
  h:=private.attendance_v2_holiday_heads(s,p_period_start,until_day);
  if h is null or proof is distinct from private.attendance_v2_self_verified_authority(p_organization_id,p_period_start)
    or h is distinct from private.attendance_v2_holiday_heads(s,p_period_start,until_day) then return null; end if;
  readiness:='held';
  if not exists(select 1 from jsonb_array_elements(h) x(v) where x.v->>'version' is null)
    and private.resolve_attendance_v2_holiday_calendar(p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,
      (s->>'worker')::uuid,(s->>'assignmentVersion')::bigint,(s->>'employmentVersion')::bigint,
      p_period_start,until_day,p_mode_version,private.attendance_v2_holiday_head_pin(h)) is not null then readiness:='current'; end if;
  if proof is distinct from private.attendance_v2_self_verified_authority(p_organization_id,p_period_start)
    or h is distinct from private.attendance_v2_holiday_heads(s,p_period_start,until_day) then return null; end if;
  return jsonb_build_object('month',to_char(p_period_start,'YYYY-MM'),'calendarStatus',readiness,'days',private.attendance_v2_holiday_project_heads(h,true));
exception when serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_holiday_adjustment_projection(jsonb,text),private.attendance_v2_holiday_project_heads(jsonb,boolean),
  private.attendance_v2_holiday_grants(uuid,date,date,timestamptz),private.attendance_v2_holiday_workbench(uuid,date,date),
  private.resolve_attendance_v2_holiday_calendar(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,jsonb),
  public.read_attendance_v2_holiday_calendar_admission(uuid),public.read_attendance_v2_holiday_calendar(uuid,date,date),
  public.read_attendance_v2_own_holiday_calendar(uuid,date,bigint,bigint) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_holiday_calendar_admission(uuid),public.read_attendance_v2_holiday_calendar(uuid,date,date),
  public.read_attendance_v2_own_holiday_calendar(uuid,date,bigint,bigint) to authenticated;
