-- #455/#292. A worker's own read-only closing status. No change to the
-- writer, the seal/reopen rules, the old versions, grants or the payroll head.
create function private.attendance_v2_own_month_closure_state(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_period date,
  p_until date,p_mode bigint,p_binding bigint
) returns text language plpgsql volatile security invoker set search_path='' as $$
declare
  h private.attendance_v2_close_heads%rowtype;
  a private.attendance_v2_month_close_artifacts%rowtype;
  current_artifact jsonb;
begin
  -- This private helper is called only after #240's current full-month
  -- permission and employer locks, and uses their exact own-worker binding.
  select x.* into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
      =(p_org,p_worker,'attendance',p_period,p_until) for share;
  if not found or (h.state='open' and h.last_sealed_result_version is null) then
    return 'not-confirmed';
  end if;
  if h.state not in ('reopened','finalized') then return 'unavailable'; end if;

  -- The generic head alone does not attest to an employer, office or current
  -- grant. Do not distinguish a previous/other scope from a missing receipt.
  select x.* into a from private.attendance_v2_month_close_artifacts x
    join private.attendance_v2_month_close_cases c on
      (c.case_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,c.mode_version,c.binding_version)
      =(x.case_id,p_org,p_employer,p_office,p_worker,p_period,p_mode,p_binding)
    where (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive,x.mode_version)
      =(h.last_sealed_result_version,p_org,p_employer,p_office,p_worker,p_period,p_until,p_mode);
  if not found then return 'unavailable'; end if;

  if h.state='reopened' then
    if not exists(select 1 from private.attendance_v2_month_reopen_events e
      where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive,
        e.mode_version,e.binding_version,e.prior_result_version,e.prior_head_version,e.reopened_head_version)
        =(p_org,p_employer,p_office,p_worker,p_period,p_until,p_mode,p_binding,a.result_version,a.head_version,h.head_version)
      and not exists(select 1 from private.attendance_v2_month_reseal_links l where l.reopen_reference=e.reference_id))
    then return 'unavailable'; end if;
    return 'reopened';
  end if;

  if (h.active_result_version,h.head_version) is distinct from (a.result_version,a.head_version)
    then return 'unavailable'; end if;
  -- The existing #221 reader revalidates the whole approved work/non-work
  -- manifest. A retained seal is not a current seal if inputs are stale,
  -- incomplete or conflicting. Never project any raw input or old amount.
  current_artifact:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_worker,p_period,a.result_version);
  if current_artifact is null or (current_artifact->'headVersion',current_artifact->'resultVersion')
    is distinct from (pg_catalog.to_jsonb(h.head_version),pg_catalog.to_jsonb(a.result_version))
    then return 'retained-unverified'; end if;
  return 'current';
end $$;

create function public.read_attendance_v2_own_month_closure_status(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  authority jsonb;
  today date;
  until_day date;
  result text;
begin
  if p_organization_id is null or p_period_start is null
    or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 or p_mode_version is null or p_grant_version is null
    then return null; end if;
  authority:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
  if authority is null or ((authority->>'modeVersion')::bigint,(authority->>'grantVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version) then return null; end if;
  today:=(authority->'authorization'->>'authorizationDate')::date;
  if today is distinct from (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date then return null; end if;
  until_day:=(p_period_start+interval '1 month')::date;
  if until_day>today then
    result:='period-in-progress';
  else
    result:=private.attendance_v2_own_month_closure_state(p_organization_id,(authority->>'employer')::uuid,
      (authority->>'office')::uuid,(authority->>'worker')::uuid,p_period_start,until_day,p_mode_version,
      (authority->'authorization'->>'bindingVersion')::bigint);
  end if;

  -- This is still an own-workspace response even when the result is unknown.
  if private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) is distinct from authority then return null; end if;
  return pg_catalog.jsonb_build_object('month',pg_catalog.to_char(p_period_start,'YYYY-MM'),'state',result);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_own_month_closure_state(uuid,uuid,uuid,uuid,date,date,bigint,bigint),
  public.read_attendance_v2_own_month_closure_status(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_month_closure_status(uuid,date,bigint,bigint) to authenticated;
