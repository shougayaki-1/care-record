-- #288/#290/#291. Explicit monthly read only. The normal #240 month and
-- V1 report entry still do not scan the month's visits. Both the #240
-- month admission and the #391 day-specific own viewing grant are required.
create function private.attendance_v2_own_visit_month_day(
  p_org uuid, p_day date, p_authority jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  v jsonb;
  source jsonb;
  d private.attendance_v2_visit_duty_declarations%rowtype;
  prior private.attendance_v2_visit_duty_declarations%rowtype;
  projection jsonb;
  verified jsonb;
  duty_state text;
  visits int4multirange;
  visit_seconds integer;
  seconds integer;
  previous_seconds integer;
begin
  v:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false);
  if v is null or (v->'employer',v->'worker',v->'office',v->'mode',v->'scope'->'legacyStaff',
      v->'assignment',v->'employment') is distinct from
    (p_authority->'employer',p_authority->'worker',p_authority->'office',p_authority->'modeVersion',
      p_authority->'legacyStaff',p_authority->'person'->'assignment',p_authority->'person'->'employment')
  then return null; end if;
  -- #390 includes the authorized #212 V1 reader and the native completeness
  -- check. Never emit hidden report metadata, intervals, or a revision pin.
  source:=private.attendance_v2_visit_duty_source_snapshot(v,p_day,pg_catalog.clock_timestamp());
  if source is null then return null; end if;
  d:=private.attendance_v2_visit_duty_head(v,p_day);
  if d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,v) then return null; end if;
  projection:=private.attendance_v2_visit_duty_projection(d,source,false);
  if source->>'status' is distinct from 'observed' then
    duty_state:='incomplete';
  else
    -- Count overlapping service records once. An empty set is not evidence
    -- of a non-working day and does not supply a comparison denominator.
    select pg_catalog.range_agg(pg_catalog.int4range((s->>'startSecond')::integer,
      (s->>'endSecond')::integer,'[)')) into visits
      from pg_catalog.jsonb_array_elements(source->'intervals') s;
    select pg_catalog.sum(pg_catalog.upper(r)-pg_catalog.lower(r))::integer
      into visit_seconds from pg_catalog.unnest(visits) r;
    if d.declaration_id is null then
      duty_state:='undeclared';
    elsif projection->>'status' in ('returned','stale') then
      duty_state:=projection->>'status';
    elsif projection->>'status'='pending' and projection->>'eligibleForConfirmation'='true' then
      -- A complete replacement is provisional. It supersedes, never adds to,
      -- a previous approval. Explicit nonwork is not zero until confirmed.
      duty_state:='pending';
      if d.duty_kind='work' then
        select pg_catalog.sum((s->>'endSecond')::integer-(s->>'startSecond')::integer)::integer
          into seconds from pg_catalog.jsonb_array_elements(d.intervals) s where s->>'kind'='work';
      end if;
    elsif projection->>'status'='confirmed' and d.source_pin=source->>'revisionPin' then
      -- Reuse the same current approved day as #412. A past approval alone
      -- cannot cover competing evidence, revoked lineage or a changed source.
      verified:=private.attendance_v2_visit_duty_approved_snapshot(p_org,d.employer_id,d.office_id,
        d.worker_id,d.assignment_version,d.employment_version,p_day,d.mode_version,pg_catalog.clock_timestamp(),v->'scope');
      if verified->>'status'='confirmed' and (verified->>'sourceRevision')::bigint=d.revision
        and (verified->>'workDate')::date=p_day then
        seconds:=(verified->>'workedSeconds')::integer;
        duty_state:=case when verified->>'explicitNonwork'='true' then 'nonwork' else 'confirmed' end;
      else duty_state:='recheck'; end if;
    else duty_state:='incomplete'; end if;
  end if;
  if duty_state in ('pending','confirmed','nonwork','returned') and d.previous_id is not null then
    -- The #391 previous confirmation is a separate historical receipt, not
    -- an alternative current result. Never reuse its value on a held day.
    select x.* into prior from private.attendance_v2_visit_duty_declarations x
      join private.attendance_v2_visit_duty_reviews r on r.declaration_id=x.declaration_id and r.outcome='confirmed'
      where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)
        =(p_org,d.employer_id,d.office_id,d.worker_id,p_day) and x.revision<d.revision
        and private.attendance_v2_visit_duty_matches(x,v) order by x.revision desc limit 1;
    if found then
      if prior.duty_kind='no-work' then previous_seconds:=0;
      else
        select pg_catalog.sum((s->>'endSecond')::integer-(s->>'startSecond')::integer)::integer
          into previous_seconds from pg_catalog.jsonb_array_elements(prior.intervals) s where s->>'kind'='work';
      end if;
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'pins',pg_catalog.jsonb_build_array(v,source,projection,verified->'sourcePin',prior.declaration_id),
    'view',pg_catalog.jsonb_build_object('date',p_day,'state',duty_state,'visitSeconds',visit_seconds,
      'workSeconds',seconds,'previousConfirmedSeconds',previous_seconds));
exception when data_exception then return null;
end $$;

create function public.read_attendance_v2_own_visit_month(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  authority jsonb;
  today date;
  until_date date;
  work_date date;
  first_read jsonb[]:=array[]::jsonb[];
  latest jsonb;
  entry jsonb;
  days jsonb:='[]'::jsonb;
begin
  if p_organization_id is null or p_period_start is null
    or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 or p_mode_version is null or p_grant_version is null
  then return null; end if;
  authority:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
  if authority is null or ((authority->>'modeVersion')::bigint,(authority->>'grantVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version) then return null; end if;
  today:=(authority->'authorization'->>'authorizationDate')::date;
  until_date:=(p_period_start+interval '1 month')::date;
  work_date:=p_period_start;
  while work_date<least(today,until_date) loop
    first_read:=pg_catalog.array_append(first_read,
      private.attendance_v2_own_visit_month_day(p_organization_id,work_date,authority));
    work_date:=work_date+1;
  end loop;
  work_date:=p_period_start;
  while work_date<until_date loop
    entry:=null;
    if work_date>=today then
      entry:=pg_catalog.jsonb_build_object('date',work_date,'state','not-ended');
    else
      latest:=private.attendance_v2_own_visit_month_day(p_organization_id,work_date,authority);
      if latest is not null and latest=first_read[work_date-p_period_start+1] then entry:=latest->'view'; end if;
    end if;
    -- Always one row per calendar day. A missing, unauthorized, changed, or
    -- different-source day yields the same neutral result. No hidden count.
    days:=days||pg_catalog.jsonb_build_array(coalesce(entry,
      pg_catalog.jsonb_build_object('date',work_date,'state','unavailable')));
    work_date:=work_date+1;
  end loop;
  if private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) is distinct from authority
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','month',pg_catalog.to_char(p_period_start,'YYYY-MM'),
    'asOf',today,'days',days);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_own_visit_month_day(uuid,date,jsonb),
  public.read_attendance_v2_own_visit_month(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_month(uuid,date,bigint,bigint) to authenticated;
