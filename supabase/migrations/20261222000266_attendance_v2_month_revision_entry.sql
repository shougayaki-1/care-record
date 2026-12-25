-- #292: dedicated navigation admission for a reopener or reseal operator.
-- Return only an authorized month, never the cases, worker names, count,
-- or privilege pins. The queue and all actions independently recheck scope.
create function public.read_attendance_v2_month_revision_entry(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare candidate record; selected private.attendance_v2_month_close_cases%rowtype;
  role_name text; today date; scope_pin jsonb;
begin
  if p_organization_id is null
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  -- Lock employers in a stable order before the canonical scope helper.
  -- Do not infer permission from a V1 role or from ownership of the old close.
  for candidate in
    select a.case_id,a.employer_id,a.period_start,h.state
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases c on (c.case_id,c.organization_id,c.employer_id,c.period_start)
      =(a.case_id,a.organization_id,a.employer_id,a.period_start)
    where a.organization_id=p_organization_id and h.state in ('finalized','reopened')
      and a.period_start between date '1000-01-01' and date '9999-11-01'
      and a.period_end_exclusive<=today
      and exists (select 1 from private.attendance_v2_privilege_events g
        where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
          =(a.organization_id,a.employer_id,c.binding_version,auth.uid(),'grant','other')
          and g.operation=case h.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end
          and g.active and a.period_start>=g.scope_from and a.period_end_exclusive<=g.scope_until
          and today>=g.valid_from and today<g.valid_until
          and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.period_start desc,a.case_id
  loop
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=candidate.employer_id for share;
    if not found then continue; end if;
    select c.* into selected from private.attendance_v2_month_close_cases c
      join private.attendance_v2_month_close_artifacts a on a.case_id=c.case_id
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (c.case_id,c.organization_id,c.employer_id,c.period_start,h.state)
      =(candidate.case_id,p_organization_id,candidate.employer_id,candidate.period_start,candidate.state);
    if not found then continue; end if;
    role_name:=case candidate.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    scope_pin:=private.attendance_v2_month_revision_scope(selected,role_name);
    if scope_pin is null then continue; end if;
    if (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
      or not private.attendance_v2_manual_revision_browser(p_organization_id)
      or private.attendance_v2_month_revision_scope(selected,role_name) is distinct from scope_pin then return null; end if;
    return pg_catalog.jsonb_build_object('status','ready','month',pg_catalog.to_char(selected.period_start,'YYYY-MM'));
  end loop;
  return null;
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function public.read_attendance_v2_month_revision_entry(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_month_revision_entry(uuid) to authenticated;
