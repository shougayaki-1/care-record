-- #292: Find months containing actionable single-day reopen/reseal work.
-- Page the same current independently authorized candidate boundary as
-- #265. Return months only, never a worker, count or grant/version proof.
create function private.attendance_v2_month_revision_discovery_page(p_org uuid,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; active_state text; today date;
  cursor_employer uuid; cursor_period date; last_admitted uuid; next_case uuid;
  admitted integer:=0; examined integer:=0; authorized boolean:=false; actionable boolean;
  months jsonb:='[]'::jsonb; month_label text;
  old_days jsonb; manifest jsonb; changed_day jsonb;
  reopening private.attendance_v2_month_reopen_events%rowtype;
begin
  if p_org is null or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  -- Case cursor is a navigation reference, not authority. A cursor that
  -- loses its current head, role or exact workspace may not be continued.
  if p_after_case_id is not null then
    select x.* into c from private.attendance_v2_month_close_cases x
      where (x.organization_id,x.case_id)=(p_org,p_after_case_id);
    if not found then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then return null; end if;
    select h.state into active_state from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start)=(c.case_id,p_org,c.employer_id,c.period_start)
        and h.state in ('finalized','reopened') and a.period_end_exclusive<=today;
    if not found then return null; end if;
    role_name:=case active_state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    if private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
    cursor_employer:=c.employer_id; cursor_period:=c.period_start; authorized:=true;
  end if;

  -- Stable keyset: employer ASC (lock order), period DESC, case ASC.
  -- Prefilter BOTH current grant kinds before the canonical scope check.
  -- At most 20 expensive manifests are evaluated per page. The 21st
  -- independently authorized case proves a continuation exists; never
  -- send its ID or an unauthorized raw candidate as a continuation.
  -- Bound even raw candidates to 200; if too broad to establish a page,
  -- fail closed and let the operator use the existing month-specific list.
  for k in select a.case_id,a.employer_id,a.period_start,h.state,a.result_version
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on
      (registered.case_id,registered.organization_id,registered.employer_id,registered.period_start)
      =(a.case_id,a.organization_id,a.employer_id,a.period_start)
    where a.organization_id=p_org and h.state in ('finalized','reopened')
      and a.period_start between date '1000-01-01' and date '9999-11-01' and a.period_end_exclusive<=today
      and (p_after_case_id is null or a.employer_id>cursor_employer or
        (a.employer_id=cursor_employer and (a.period_start<cursor_period or
          (a.period_start=cursor_period and a.case_id>p_after_case_id))))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
          =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=case h.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end
        and a.period_start>=g.scope_from and a.period_end_exclusive<=g.scope_until
        and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation,g.operation)
          =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other','attendance-view-detail')
        and g.active and a.period_start>=g.scope_from and a.period_end_exclusive<=g.scope_until
        and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.period_start desc,a.case_id limit 201 loop
    examined:=examined+1;
    if examined>200 then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=k.employer_id for share;
    if not found then continue; end if;
    select registered.* into c from private.attendance_v2_month_close_cases registered
      join private.attendance_v2_month_close_artifacts a on a.case_id=registered.case_id
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start,a.result_version,h.state)
        =(k.case_id,p_org,k.employer_id,k.period_start,k.result_version,k.state);
    if not found then continue; end if;
    role_name:=case k.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if scope_pin is null then continue; end if;
    authorized:=true; admitted:=admitted+1;
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;

    if k.state='finalized' then
      -- Same canonical read as the existing confirmation page. Do not
      -- expose its labels, IDs, minutes or approval details here.
      actionable:=private.attendance_v2_month_reopen_state(p_org,c.case_id,false)->>'status'='ready';
    else
      -- Read-only counterpart of #251/#262 prepare_reseal: the currently
      -- reopened single-day lineage must still match the complete manifest.
      select e.* into reopening from private.attendance_v2_month_reopen_events e
        join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
        where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.mode_version,e.prior_result_version)
          =(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,c.mode_version,k.result_version);
      actionable:=false;
      if found then
        select a.days into old_days from private.attendance_v2_month_close_artifacts a
          where (a.case_id,a.result_version)=(c.case_id,k.result_version);
        manifest:=private.attendance_v2_month_close_manifest(c);
        changed_day:=private.attendance_v2_single_reseal_day(old_days,manifest->'days');
        actionable:=manifest->>'missingDays'='0' and changed_day is not null
          and changed_day->'current'->>'day'=reopening.corrected_work_date::text
          and changed_day->'current'->>'approvedRevision'=reopening.approval_version::text;
      end if;
    end if;
    if private.attendance_v2_month_revision_scope(c,role_name) is distinct from scope_pin then return null; end if;
    if actionable then
      month_label:=pg_catalog.to_char(c.period_start,'YYYY-MM');
      if not (months ? month_label) then months:=months||pg_catalog.jsonb_build_array(month_label); end if;
    end if;
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','months',months,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_month_revision_months_page(p_organization_id uuid,p_after_case_id uuid default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_month_revision_discovery_page(p_organization_id,p_after_case_id);
$$;
revoke all on function private.attendance_v2_month_revision_discovery_page(uuid,uuid),
  public.list_attendance_v2_month_revision_months_page(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_month_revision_months_page(uuid,uuid) to authenticated;
