-- #281 Q09 / #300. A work-limit calculation may use employer-wide facts,
-- but a local detail grant alone must not expose the result, its derived
-- warnings or a reminder. Keep the scheduler's calculation independent.
-- Restrict the lookback to opening quantities the agreement can consume.
create function private.attendance_v2_limit_reference_start(r private.attendance_v2_work_agreements)
returns date language plpgsql volatile security invoker set search_path='' as $$
declare
 first_day date:=r.period_from; b private.attendance_v2_privilege_bindings;
 rules jsonb; week_start int;
begin
 if r.opening_basis is null or exists(
   select from private.attendance_v2_dependency_receipts h where h.organization_id=r.organization_id
    and (h.employer_id=r.employer_id or h.employer_id is null) and (h.worker_id=r.worker_id or h.worker_id is null)
    and h.effect in ('time','mode') and h.captured_at>r.approved_at and h.effective_from<r.period_from
    and h.effective_until>least(r.annual_from,r.period_from-interval '6 months'))
 then return first_day;end if;
 if r.week_regular is not null then
   select * into strict b from private.attendance_v2_privilege_bindings where version=r.binding_version;
   rules:=private.resolve_attendance_v2_ordinary_rule_version(r.organization_id,r.employer_id,b.office_id,r.worker_id,
     b.assignment_version,b.employment_version,r.period_from,r.period_until,r.mode_version);
   if rules->>'status'='resolved' and rules->>'regime'='ordinary' then
     week_start:=(rules->>'weekStartsOn')::int;
     first_day:=r.period_from-((extract(dow from r.period_from)::int+7-week_start)%7);
   end if;
 end if;
 if r.annual_from<r.period_from and
   ((r.annual_cap is not null and r.year_overtime is not null)
    or (r.special_cap is not null and r.year_special_count is not null))
 then first_day:=least(first_day,r.annual_from);end if;
 if r.general_limits then
   for i in 1..5 loop
     exit when r.previous_combined[i] is null;
     first_day:=least(first_day,(r.period_from-make_interval(months=>i))::date);
   end loop;
 end if;
 return first_day;
end$$;

alter function private.attendance_v2_limit_audience(private.attendance_v2_work_agreements,uuid,boolean)
 rename to attendance_v2_limit_local_audience;
create function private.attendance_v2_limit_audience(r private.attendance_v2_work_agreements,
 receiver uuid,browser boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 local_access jsonb; t timestamptz:=clock_timestamp(); lo date; hi date;
 required date[]; permitted date[]; locked record; cases uuid[]:='{}'::uuid[]; permits uuid[]:='{}'::uuid[];
 deadline timestamptz; totals jsonb;
begin
 local_access:=private.attendance_v2_limit_local_audience(r,receiver,browser);
 if local_access is null then return null;end if;
 -- #300 reads #288 actuals only before today. Include the same worker's
 -- signed opening week / annual / rolling periods, not unrelated history.
 lo:=private.attendance_v2_limit_reference_start(r);
 hi:=least(r.period_until,(t at time zone 'Asia/Tokyo')::date);
 if lo is null then return null;end if;
 with assignments as materialized (
   select x.effective_from,x.effective_until
   from private.attendance_v2_identity_live_revisions(r.employer_id,r.worker_id,t) x
   where x.kind='assignment' and x.staff_id=r.worker_id and x.effective_from<hi
     and (x.effective_until is null or x.effective_until>lo)
 )
 select array_agg(d order by d) into required from (
   select lo+i as d from generate_series(0,hi-lo-1) i join assignments a
    on a.effective_from<=lo+i and (a.effective_until is null or lo+i<a.effective_until)
   group by i having count(*)>1
 ) days;
 if required is null then return local_access;end if;
 -- Neither service-side reminder delivery nor employee self access is a
 -- combined-total permit. A permitted operator can still receive the
 -- ordinary in-app reminder when reading the authorized list.
 if browser is not true or receiver is distinct from auth.uid()
    or local_access->>'worker' is null then return null;end if;
 for locked in
   select c.case_id,p.decision_id,least(p.expires_at,c.expires_at) expires_at
   from private.attendance_v2_month_close_cases c
   join private.attendance_v2_multi_office_permits p using(case_id)
   join private.attendance_v2_multi_office_days d on d.version=p.result_version
   where (c.organization_id,c.employer_id,c.worker_id,c.operator_id,c.binding_version,c.mode_version,c.read_grant)
     =(r.organization_id,r.employer_id,r.worker_id,receiver,r.binding_version,r.mode_version,(local_access->>'grantPin')::bigint)
     and (d.organization_id,d.employer_id,d.worker_id)=(r.organization_id,r.employer_id,r.worker_id)
     and d.work_date=any(required) and p.expires_at>t and c.expires_at>t
     and not exists(select from private.attendance_v2_multi_office_revocations x where x.decision_id=p.decision_id)
   order by c.case_id,d.work_date,d.version for share of p
 loop
   -- The existing #288 reader rechecks live grants, both designations,
   -- exact result versions, source changes, withdrawals, deadline and audit.
   if not locked.case_id=any(cases) then
     totals:=public.read_attendance_v2_multi_office_totals(r.organization_id,locked.case_id);
     if totals is null then return null;end if;
     select array_agg((n->>'day')::date) into permitted from jsonb_array_elements(totals) n;
     if permitted is null then return null;end if;
     required:=array(select unnest(required) except select unnest(permitted));
     cases:=array_append(cases,locked.case_id);
   end if;
   deadline:=least(deadline,locked.expires_at);
   permits:=array_append(permits,locked.decision_id);
 end loop;
 if cardinality(required)<>0 or deadline is null or deadline<=clock_timestamp()
    or private.attendance_v2_limit_local_audience(r,receiver,browser) is distinct from local_access then return null;end if;
 -- The warning RPC compares the full proof after recalculation and removes
 -- grantPin before returning any data. No case or permit id reaches the UI.
 return jsonb_set(local_access,'{grantPin}',jsonb_build_array(local_access->'grantPin',permits));
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_limit_reference_start(private.attendance_v2_work_agreements),
 private.attendance_v2_limit_local_audience(private.attendance_v2_work_agreements,uuid,boolean),
 private.attendance_v2_limit_audience(private.attendance_v2_work_agreements,uuid,boolean)
 from public,anon,authenticated,service_role,mcp_import;
