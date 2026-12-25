-- #292: page the verified duty queue. A raw historical grant is not admission.
-- Cursor identities come exclusively from an independently authorized candidate;
-- the old first-page RPC keeps its shape for existing callers.
create function private.attendance_v2_month_revision_queue_page(p_org uuid,p_period_start date,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; opts jsonb:='[]'::jsonb;
  admitted integer:=0; authorized boolean:=false; finish date; today date; worker_label text;
  cursor_employer uuid; cursor_state text; last_admitted uuid; next_case uuid;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01' or extract(day from p_period_start)<>1
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  finish:=(p_period_start+interval '1 month')::date;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  if finish>today then return null; end if;

  -- A cursor is valid only for a currently authorized case in this exact
  -- workspace/month. Never accept arbitrary org/employer ordering markers.
  if p_after_case_id is not null then
    select x.* into c from private.attendance_v2_month_close_cases x
      where (x.organization_id,x.period_start,x.case_id)=(p_org,p_period_start,p_after_case_id);
    if not found then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then return null; end if;
    select h.state into cursor_state from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start)=(c.case_id,p_org,c.employer_id,p_period_start)
        and h.state in ('finalized','reopened');
    if not found then return null; end if;
    role_name:=case cursor_state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    if private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
    cursor_employer:=c.employer_id;
    authorized:=true;
  end if;

  -- The sorted candidate cursor is internal. Acquire employer locks in
  -- increasing order and check current exact detail AND action authority
  -- before counting a candidate. Stale or out-of-scope candidates do not
  -- contribute to a page, continuation, result or count.
  for k in select a.case_id,a.employer_id,h.state,a.result_version from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on registered.case_id=a.case_id
    where a.organization_id=p_org and a.period_start=p_period_start and h.state in ('finalized','reopened')
      and (p_after_case_id is null or (a.employer_id,a.case_id)>(cursor_employer,p_after_case_id))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
        =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=case h.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end
        and p_period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.case_id loop

    select * into strict c from private.attendance_v2_month_close_cases x where x.case_id=k.case_id;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then continue; end if;
    -- The ordered candidate SELECT may predate this employer lock. Verify
    -- its exact active lineage and role again before counting or paging it.
    perform 1 from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start,a.result_version,h.state)
        =(k.case_id,p_org,c.employer_id,p_period_start,k.result_version,k.state);
    if not found then continue; end if;
    role_name:=case k.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if scope_pin is null then continue; end if;
    authorized:=true;
    admitted:=admitted+1;
    -- Only verified candidates consume the 20-case page budget; at most 20
    -- expensive day-manifest checks per page. The returned continuation is
    -- the last verified candidate, not the raw lookahead or an unauthorized ID.
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;
    if k.state='finalized' then
      if private.attendance_v2_month_reopen_state(p_org,c.case_id,false)->>'status' is distinct from 'ready' then continue; end if;
    elsif not exists(select 1 from private.attendance_v2_month_reopen_events e
      join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
      where e.prior_result_version=k.result_version) then continue; end if;
    select pg_catalog.btrim(st.name) into worker_label from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
      join public.staffs st on (st.organization_id,st.id)=(p_org,ar.legacy_staff_id)
      where b.version=c.binding_version and st.deleted_at is null and st.archived_at is null for share of st;
    if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]'
      or private.attendance_v2_month_revision_scope(c,role_name) is distinct from scope_pin then return null; end if;
    opts:=opts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',c.case_id,'workerLabel',worker_label,'officeLabel',c.office_label,
      'operation',case k.state when 'finalized' then 'reopen' else 'reclose' end));
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',opts,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;

create function public.list_attendance_v2_month_revisions_page(p_organization_id uuid,p_period_start date,p_after_case_id uuid default null)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_month_revision_queue_page(p_organization_id,p_period_start,p_after_case_id);
$$;

create or replace function public.list_attendance_v2_month_revisions(p_organization_id uuid,p_period_start date)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_month_revision_queue_page(p_organization_id,p_period_start,null)-'nextCaseId';
$$;

revoke all on function private.attendance_v2_month_revision_queue_page(uuid,date,uuid),
  public.list_attendance_v2_month_revisions_page(uuid,date,uuid),
  public.list_attendance_v2_month_revisions(uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_month_revisions_page(uuid,date,uuid),
  public.list_attendance_v2_month_revisions(uuid,date) to authenticated;
