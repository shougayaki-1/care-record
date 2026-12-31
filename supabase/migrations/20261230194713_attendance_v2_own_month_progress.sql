-- #455. Keep the retained closing record independent from the worker lease.
-- Read only the target for this exact sealed case. Never expose queue metadata.
create function private.attendance_v2_month_recalculation_status(p_case uuid,p_effect text)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare
 t private.attendance_v2_recalc_targets%rowtype;
 e private.attendance_v2_recalc_events%rowtype;
 s jsonb;
begin
 if p_case is null or p_effect is null or p_effect not in ('time','payroll') then return 'unknown';end if;
 select x.* into strict t from private.attendance_v2_recalc_targets x
 join private.attendance_v2_month_close_artifacts a on
   (a.case_id,a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive)
   =(x.case_id,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_until)
 where x.case_id=p_case and x.effect=p_effect and x.period_kind='payroll-period'
 for share of x nowait;
 select * into e from private.attendance_v2_recalc_events where target_id=t.target_id order by revision desc limit 1;
 if not found then return 'unknown';end if;
 s:=private.attendance_v2_recalc_basis(t);
 if s->>'status' is distinct from 'observed' then return 'incomplete';end if;
 if e.basis is distinct from s->>'pin' then return 'changed';end if;
 if e.status='running' and e.retry_at<=clock_timestamp() then return 'retry';end if;
 return case e.status when 'held' then 'incomplete' when 'candidate' then 'candidate'
   when 'queued' then 'queued' when 'running' then 'running' when 'failed' then 'failed' else 'unknown' end;
exception
 when lock_not_available then return 'busy';
 when too_many_rows then return 'conflict';
 when no_data_found then return 'unknown';
end $$;
revoke all on function private.attendance_v2_month_recalculation_status(uuid,text)
 from public,anon,authenticated,service_role,mcp_import;

-- Keep #291's response stable. On this worker channel only the attendance
-- part is visible. No employer/worker ID, payroll state, amounts or counts.
create function public.read_attendance_v2_own_month_progress(
 p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 result jsonb; authority jsonb; exact_case uuid; status text;
begin
 result:=public.read_attendance_v2_own_month_closure_status(p_organization_id,p_period_start,p_mode_version,p_grant_version);
 if result is null or result->>'state' is distinct from 'current' then return result;end if;
 authority:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
 if authority is null or ((authority->>'modeVersion')::bigint,(authority->>'grantVersion')::bigint)
  is distinct from (p_mode_version,p_grant_version) then return null;end if;
 select a.case_id into strict exact_case from private.attendance_v2_month_close_artifacts a
 join private.attendance_v2_close_heads h on
  (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)
  =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized')
 where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
  =(p_organization_id,(authority->>'employer')::uuid,(authority->>'office')::uuid,(authority->>'worker')::uuid,
    p_period_start,(p_period_start+interval '1 month')::date,p_mode_version);
 status:=private.attendance_v2_month_recalculation_status(exact_case,'time');
 if public.read_attendance_v2_own_month_closure_status(p_organization_id,p_period_start,p_mode_version,p_grant_version)
  is distinct from result or private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) is distinct from authority
 then return null;end if;
 return result||jsonb_build_object('recalculation',status);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function public.read_attendance_v2_own_month_progress(uuid,date,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_month_progress(uuid,date,bigint,bigint) to authenticated;
