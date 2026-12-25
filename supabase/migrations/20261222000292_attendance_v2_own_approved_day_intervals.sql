-- #288/#293: the worker's current approved MANUAL day in JST, not a new
-- classification. Owner-only #240 scope, no old approval or draft intervals.
create function private.attendance_v2_own_approved_interval_projection(p_day date,p_seconds integer,p_intervals jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_start bigint; v_result jsonb;
begin
  if p_seconds is null or p_seconds<=0 or p_seconds>86400
    or private.attendance_v2_manual_initial_interval_seconds(p_day,p_intervals) is distinct from p_seconds
  then return null; end if;
  v_start:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',x.i->'kind',
    'startSecond',(x.i->>'startSecond')::bigint-v_start,'endSecond',(x.i->>'endSecond')::bigint-v_start)
    order by x.n) into v_result
  from pg_catalog.jsonb_array_elements(p_intervals) with ordinality x(i,n);
  return v_result;
end $$;

create function private.attendance_v2_own_approved_intervals_sample(p_org uuid,p_day date,p_at timestamptz,p_authority jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  v_employer uuid:=(p_authority->>'employer')::uuid;
  v_worker uuid:=(p_authority->>'worker')::uuid;
  v_legacy_staff uuid:=(p_authority->>'legacyStaff')::uuid;
  v_office uuid:=(p_authority->>'office')::uuid;
  v_mode bigint:=(p_authority->>'modeVersion')::bigint;
  v_current jsonb; v_state text; v_approved jsonb; v_intervals jsonb; v_seconds integer;
begin
  -- Use the identical daily decision as the My Attendance UI. That includes
  -- own person, settings/office, latest #250 revision, nonwork contradictions,
  -- possibly pending/remanded correction, and unsupported sources. Never
  -- request V1 visits from this path.
  v_current:=private.attendance_v2_self_verified_day(p_org,v_legacy_staff,v_employer,v_worker,v_office,p_day,p_at,v_mode,false);
  v_state:=case v_current->'entry'->>'state'
    when 'verified-work' then 'approved'
    when 'confirmed-nonwork' then 'nonwork'
    when 'pending' then 'not-approved'
    when 'remanded' then 'remanded'
    when 'future' then 'future'
    else case when v_current->'entry'->>'reason'='visit-only' then 'visit-reference' else 'unavailable' end end;

  if v_state='approved' then
    -- A total, previous approval, or prepared/correction row is not a time
    -- range. Independently read the exact current native manual producer.
    v_approved:=private.read_attendance_v2_approved_manual_day(p_org,v_employer,v_office,v_worker,p_day,v_mode);
    if (v_approved->>'status',v_approved->>'workDate',v_approved->'workedSeconds') is distinct from
      ('approved'::text,pg_catalog.to_char(p_day,'YYYY-MM-DD'),v_current->'entry'->'seconds')
      or pg_catalog.jsonb_typeof(v_approved->'approvalVersion') is distinct from 'number'
      or pg_catalog.jsonb_typeof(v_approved->'sourceRevision') is distinct from 'number'
    then v_state:='unavailable';
    else
      v_seconds:=(v_approved->>'workedSeconds')::integer;
      v_intervals:=private.attendance_v2_own_approved_interval_projection(p_day,v_seconds,v_approved->'intervals');
      if v_intervals is null then v_state:='unavailable'; end if;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('receipt',pg_catalog.jsonb_build_array(v_current,v_approved),
    'view',pg_catalog.jsonb_build_object('workDate',pg_catalog.to_char(p_day,'YYYY-MM-DD'),'state',v_state)
      ||case when v_state='approved' then pg_catalog.jsonb_build_object('intervals',v_intervals,'workedSeconds',v_seconds)
        else '{}'::jsonb end);
end $$;

create function public.read_attendance_v2_own_approved_day_intervals(
  p_organization_id uuid,p_work_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_month date; v_today date; v_at timestamptz; v_authority jsonb; v_read jsonb; v_latest jsonb;
begin
  if p_organization_id is null or p_work_date is null or p_work_date not between date '1000-01-01' and date '9999-11-30'
    or p_mode_version is null or p_grant_version is null then return null; end if;
  v_month:=pg_catalog.date_trunc('month',p_work_date::timestamp)::date;
  v_authority:=private.attendance_v2_self_verified_authority(p_organization_id,v_month);
  if v_authority is null or ((v_authority->>'modeVersion')::bigint,(v_authority->>'grantVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version) then return null; end if;
  v_today:=(v_authority->'authorization'->>'authorizationDate')::date;
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today then return null; end if;
  v_read:=private.attendance_v2_own_approved_intervals_sample(p_organization_id,p_work_date,v_at,v_authority);
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today then return null; end if;
  v_latest:=private.attendance_v2_own_approved_intervals_sample(p_organization_id,p_work_date,v_at,v_authority);
  if v_latest is null or v_read is distinct from v_latest
    or private.attendance_v2_self_verified_authority(p_organization_id,v_month) is distinct from v_authority
  then return null; end if;
  return v_latest->'view';
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_own_approved_interval_projection(date,integer,jsonb),
  private.attendance_v2_own_approved_intervals_sample(uuid,date,timestamptz,jsonb),
  public.read_attendance_v2_own_approved_day_intervals(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_approved_day_intervals(uuid,date,bigint,bigint) to authenticated;
