-- #510. The integer FOR loop owns its index.
create or replace function private.attendance_v2_total_snapshot(
 r private.attendance_v2_total_releases,out people uuid[],out worked bigint)
returns record language plpgsql volatile security invoker set search_path='' as $$
declare ending date:=(r.period_start+interval '1 month')::date; t timestamptz;
 b private.attendance_v2_privilege_bindings%rowtype; who uuid; seconds bigint;
begin
 perform private.attendance_v2_dependency_lock(r.organization_id);
 people:='{}';worked:=0;t:=clock_timestamp();
 for i in 1..cardinality(r.bindings) loop
   select * into strict b from private.attendance_v2_privilege_bindings where version=r.bindings[i]
    and (organization_id,employer_id,office_id,binding_kind)=(r.organization_id,r.employer_id,r.office_id,'worker')
    and valid_from<=r.period_start and valid_until>=ending;
   if private.attendance_v2_privilege_binding_is_current(b.version,t) is not true
    or exists(select from private.attendance_v2_identity_incident_state(r.employer_id,b.staff_id,r.period_start,ending,t) x where x.blocked)
    or exists(select from private.attendance_v2_dependency_receipts d where d.organization_id=r.organization_id
      and d.effect in ('time','mode') and d.captured_at>=r.created_at and d.effective_from<ending and d.effective_until>r.period_start
      and (d.employer_id is null or d.employer_id=r.employer_id)
      and (d.office_id is null or d.office_id=r.office_id) and (d.worker_id is null or d.worker_id=b.staff_id))
    then raise no_data_found;end if;
   select person_id into strict who from private.attendance_v2_identity_staff
     where (employer_id,staff_id)=(r.employer_id,b.staff_id);
   perform 1 from private.attendance_v2_close_heads where
     (organization_id,staff_id,period_start,close_kind)=(r.organization_id,b.staff_id,r.period_start,'attendance') for share;
   select confirmed_worked_seconds into strict seconds
     from private.read_attendance_v2_sealed_attendance_result(r.organization_id,b.staff_id,r.period_start)
     where result_version=r.results[i] and mode_version=r.mode_version;
   people:=array_append(people,who); worked:=worked+seconds;
 end loop;
 if worked is null or worked>9007199254740991 then raise no_data_found;end if;
exception when no_data_found or too_many_rows or numeric_value_out_of_range then
 people:=null;worked:=null;
end$$;
revoke all on function private.attendance_v2_total_snapshot(private.attendance_v2_total_releases)
 from public,anon,authenticated,service_role,mcp_import;
