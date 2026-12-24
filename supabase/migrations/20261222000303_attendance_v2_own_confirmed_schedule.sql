-- #294: native own-only read of the last and first independently confirmed
-- planned version. Never falls back to V1, working hours or payroll.
create function public.read_attendance_v2_own_confirmed_schedule(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare proof jsonb; month_until date; result jsonb;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 then return null; end if;
  proof:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
  if proof is null or ((proof->>'modeVersion')::bigint,(proof->>'grantVersion')::bigint)
      is distinct from (p_mode_version,p_grant_version) then return null; end if;
  month_until:=(p_period_start+interval '1 month')::date;
  with eligible as (
    select p.work_date,p.source_snapshot,p.proposed_at,v.confirmed_at,v.version,
      row_number() over(partition by p.work_date order by v.version desc) latest,
      row_number() over(partition by p.work_date order by v.version) first_version
    from private.attendance_v2_schedule_proposals p join private.attendance_v2_schedule_versions v using(proposal_id)
    join private.attendance_v2_identity_staff s
      on (s.employer_id,s.staff_id,s.person_id)=(p.employer_id,p.worker_id,p.worker_person_id)
    where (p.organization_id,p.employer_id,p.office_id,p.worker_id)
      =(p_organization_id,(proof->>'employer')::uuid,(proof->>'office')::uuid,(proof->>'worker')::uuid)
      and p.work_date>=p_period_start and p.work_date<month_until
  ), selected as (
    select e.work_date,e.latest,e.first_version,e.version,jsonb_build_object('version',e.version,
      'plan',private.attendance_v2_schedule_projection(e.source_snapshot),
      'proposedAt',e.proposed_at,'confirmedAt',e.confirmed_at) frozen
    from eligible e where e.latest=1 or e.first_version=1
  )
  select coalesce(jsonb_agg(jsonb_build_object('day',to_char(x.work_date,'YYYY-MM-DD'),
      'latest',x.frozen,'original',case when x.version<>y.version then y.frozen end) order by x.work_date),'[]'::jsonb)
    into result from selected x join selected y on y.work_date=x.work_date and y.first_version=1 where x.latest=1;
  if private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) is distinct from proof then return null; end if;
  return jsonb_build_object('month',to_char(p_period_start,'YYYY-MM'),'dates',result);
exception when serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function public.read_attendance_v2_own_confirmed_schedule(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_confirmed_schedule(uuid,date,bigint,bigint) to authenticated;
