-- #455. A private page of due work, not a lease or access grant.
-- The same sweep picks up changed sources and interrupted deliveries. Each
-- worker still claims the current basis and checks the seal again on finish.
create function private.attendance_v2_recalc_dispatch(
  p_org uuid, p_mode bigint, p_after uuid, p_size integer
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  page jsonb; entry record; due jsonb := '[]'::jsonb;
  at_time timestamptz;
  unavailable constant jsonb := '{"status":"unavailable"}'::jsonb;
begin
  if p_org is null or p_mode is null or p_mode < 1 or p_size is null or p_size not between 1 and 20
    or pg_catalog.current_setting('transaction_isolation') <> 'read committed'
    or not exists (select from private.attendance_v2_office_controls
      where (organization_id,mode,state_version)=(p_org,'formal',p_mode))
  then return unavailable; end if;
  page := private.attendance_v2_recalc_sweep(p_org,p_after,p_size);
  if page->>'status' is distinct from 'scanned' then return unavailable; end if;
  at_time := pg_catalog.clock_timestamp();
  if (page->>'pending')::integer + (page->>'failed')::integer > 0 then
    for entry in
      with scanned as (
        select a.case_id,a.result_version
        from private.attendance_v2_month_close_artifacts a
        join private.attendance_v2_close_heads h on
          (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.head_version,h.active_result_version)
          =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,'finalized',a.head_version,a.result_version)
        where a.organization_id=p_org and a.mode_version=p_mode
          and (p_after is null or a.case_id>p_after)
          and (page->>'after' is null or a.case_id<=(page->>'after')::uuid)
        order by a.case_id limit p_size
      )
      select t.target_id,t.case_id,t.effect,a.result_version
      from scanned a
      join private.attendance_v2_recalc_targets t on t.case_id=a.case_id
        and t.organization_id=p_org and t.period_kind='payroll-period'
      cross join lateral (
        select e.status,e.retry_at from private.attendance_v2_recalc_events e
          where e.target_id=t.target_id order by e.revision desc limit 1
      ) latest
      where latest.status='queued'
         or (latest.status in ('failed','running') and latest.retry_at<=at_time)
      order by a.case_id,t.effect desc,t.target_id
    loop
      -- Historical windows survive changes of week/month boundaries. They
      -- must not displace the current ones, even after a lost delivery.
      if private.attendance_v2_recalc_step(entry.target_id,'inspect')->>'status' in ('queued','failed','running') then
        due := due || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'caseId',entry.case_id,'sealVersion',entry.result_version,'targetId',entry.target_id,'effect',entry.effect));
      end if;
    end loop;
  end if;
  if pg_catalog.jsonb_array_length(due) > 2*(page->>'count')::integer
    or not exists (select from private.attendance_v2_office_controls
      where (organization_id,mode,state_version)=(p_org,'formal',p_mode))
  then return unavailable; end if;
  return page || pg_catalog.jsonb_build_object('modeVersion',p_mode,'due',due);
end$$;
revoke all on function private.attendance_v2_recalc_dispatch(uuid,bigint,uuid,integer)
  from public,anon,authenticated,service_role,mcp_import;
