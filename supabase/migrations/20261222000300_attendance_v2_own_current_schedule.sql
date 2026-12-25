-- #294: the current V1 calendar is a separate, read-only source, not a
-- confirmed schedule, time worked, a payroll input, or an absence ledger.
-- Resolve the exact, current #240 own grant and map its #509 legacy staff
-- inside the same transaction. This private bridge never accepts a staff ID.
create function private.attendance_v2_own_schedule_staff(
  p_org uuid,p_period_start date,p_mode bigint,p_grant bigint
) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare proof jsonb;
begin
  if p_org is null or p_period_start is null or not isfinite(p_period_start)
    or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 or coalesce(p_mode,0)<=0 or coalesce(p_grant,0)<=0 then return null; end if;
  proof:=private.attendance_v2_self_verified_authority(p_org,p_period_start);
  if proof is null or ((proof->>'modeVersion')::bigint,(proof->>'grantVersion')::bigint)
    is distinct from (p_mode,p_grant) then return null; end if;
  return (proof->>'legacyStaff')::uuid;
end $$;

-- SECURITY INVOKER: existing shift, segment and staff link table RLS is
-- evaluated in the real web caller's session. The serializer never emits
-- source/organization/staff/client IDs, names, cancellation reasons or any
-- segment outside the selected month's scope.
create function public.read_attendance_v2_own_current_schedule(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  selected_staff uuid; from_at timestamptz; until_at timestamptz;
  view_scope text; projection jsonb; incomplete boolean;
begin
  selected_staff:=private.attendance_v2_own_schedule_staff(
    p_organization_id,p_period_start,p_mode_version,p_grant_version);
  if selected_staff is null then return null; end if;
  view_scope:=private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view');
  if not coalesce(view_scope in ('all','assigned'),false) then
    return jsonb_build_object('status','source-unavailable','month',to_char(p_period_start,'YYYY-MM'));
  end if;
  from_at:=p_period_start::timestamp at time zone 'Asia/Tokyo';
  until_at:=(p_period_start+interval '1 month') at time zone 'Asia/Tokyo';

  with eligible as materialized (
    select s.id,s.start_at,s.end_at,s.status,
      exists(select 1 from public.shift_staffs a where a.shift_id=s.id and a.staff_id=selected_staff) as linked
    from public.shifts s
    where s.organization_id=p_organization_id and s.deleted_at is null
      and s.status in ('published','cancelled') and s.start_at<until_at and s.end_at>from_at
      and (exists(select 1 from public.shift_staffs a where a.shift_id=s.id and a.staff_id=selected_staff)
        or exists(select 1 from public.shift_segments g
          join public.shift_segment_staffs a on a.segment_id=g.id
          where g.shift_id=s.id and a.staff_id=selected_staff))
    order by s.start_at,s.id limit 401
  ), own as materialized (
    select h.id,h.status,h.start_at,h.end_at,h.linked,x.id as segment_id,x.begin_at,x.stop_at
    from eligible h left join lateral (
      select g.id,g.start_at as begin_at,g.end_at as stop_at from public.shift_segments g
      where g.shift_id=h.id and exists(select 1 from public.shift_segment_staffs a
        where a.segment_id=g.id and a.staff_id=selected_staff)
      order by g.start_at,g.end_at,g.id limit 41
    ) x on true
  ), checked as materialized (
    select v.*,count(v.segment_id) over(partition by v.id) as segments,
      lag(v.stop_at) over(partition by v.id order by v.begin_at,v.stop_at,v.segment_id) as previous_stop
    from own v
  ), visible as materialized (
    select r.* from checked r
    where r.begin_at<until_at and from_at<r.stop_at
    order by r.begin_at,r.stop_at,r.id,r.segment_id limit 1201
  )
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'status',case when s.status='published' then 'current-plan' else 'cancelled' end,
      'startAt',to_char(greatest(s.begin_at,from_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'endAt',to_char(least(s.stop_at,until_at) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    ) order by s.begin_at,s.stop_at,s.id,s.segment_id) from visible s
  ),'[]'::jsonb),
    (select count(*)>400 from eligible)
    or (select count(*)>1200 from visible)
    or exists(select 1 from checked s where not s.linked or s.segments not between 1 and 40
      or not isfinite(s.start_at) or not isfinite(s.end_at)
      or not isfinite(s.begin_at) or not isfinite(s.stop_at) or s.begin_at<s.start_at
      or s.stop_at>s.end_at or s.begin_at>=s.stop_at or s.previous_stop>s.begin_at)
  into projection,incomplete;

  if private.attendance_v2_own_schedule_staff(p_organization_id,p_period_start,p_mode_version,p_grant_version)
      is distinct from selected_staff
    or private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view') is distinct from view_scope
  then return null; end if;
  if incomplete then
    return jsonb_build_object('status','source-unavailable','month',to_char(p_period_start,'YYYY-MM'));
  end if;
  return jsonb_build_object('status','visible-current-plan','month',to_char(p_period_start,'YYYY-MM'),'segments',projection);
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;

revoke all on function private.attendance_v2_own_schedule_staff(uuid,date,bigint,bigint),
  public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
-- The private schema is not exposed to the Data API. The only fact available
-- to this invoker bridge is its currently admitted own legacy ID.
grant execute on function private.attendance_v2_own_schedule_staff(uuid,date,bigint,bigint),
  public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint) to authenticated;
