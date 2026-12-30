-- Keep the existing invoker rights, ACLs, pins and stored events.
-- Explicit JSONB literals. Date parsing / JSON construction use stable expressions.

create or replace function private.attendance_v2_adjacent_changes(p_old jsonb,p_new jsonb)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  start_day date:=(p_old->>'periodStart')::date; stop_day date:=(p_old->>'periodEndExclusive')::date;
  lo bigint:=(p_old#>>'{window,startSecond}')::bigint; hi bigint:=(p_old#>>'{window,endSecond}')::bigint;
  before_day jsonb; after_day jsonb; changes jsonb:='[]'::jsonb; days jsonb:='[]'::jsonb; d date; i integer:=0;
begin
  if start_day is null or stop_day is null or stop_day<>(start_day+interval '1 month')::date
    or extract(day from start_day)<>1 or lo is null or hi is null or hi-lo not between 86400 and 80*86400
    or (lo+32400)%86400<>0 or (hi+32400)%86400<>0
    or lo>extract(epoch from start_day::timestamp at time zone 'Asia/Tokyo')
    or hi<extract(epoch from stop_day::timestamp at time zone 'Asia/Tokyo')
    or p_old-'actualDays'-'framePin' is distinct from p_new-'actualDays'-'framePin'
    or pg_catalog.jsonb_array_length(p_old->'actualDays') is distinct from (hi-lo)/86400
    or pg_catalog.jsonb_array_length(p_new->'actualDays') is distinct from (hi-lo)/86400
  then return null; end if;
  for before_day in select value from pg_catalog.jsonb_array_elements(p_old->'actualDays') loop
    after_day:=p_new->'actualDays'->i;
    d:=(pg_catalog.to_timestamp(lo+i*86400) at time zone 'Asia/Tokyo')::date;
    if before_day->'workDate' is distinct from pg_catalog.to_jsonb(d)
      or after_day->'workDate' is distinct from pg_catalog.to_jsonb(d)
      or coalesce(before_day->>'sourcePin','')!~'^[a-f0-9]{64}$'
      or coalesce(after_day->>'sourcePin','')!~'^[a-f0-9]{64}$'
    then return null; end if;
    if before_day->'sourcePin' is distinct from after_day->'sourcePin' then
      if d>=start_day and d<stop_day then return null; end if;
      days:=days||pg_catalog.jsonb_build_array(d);
      changes:=changes||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(d,before_day->'sourcePin',after_day->'sourcePin'));
    elsif before_day is distinct from after_day then return null;
    end if;
    i:=i+1;
  end loop;
  if days='[]'::jsonb then return null; end if;
  return pg_catalog.jsonb_build_object('adjacentDays',days,'adjacentPin',private.attendance_v2_month_close_hash(changes));
exception when data_exception then return null;
end$$;

create or replace function private.attendance_v2_adjacent_evidence(
 v private.attendance_v2_payroll_ordinary_value_offers,p_old jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  b private.attendance_v2_privilege_bindings%rowtype; x jsonb; d date; actual jsonb;
  next_days jsonb:='[]'::jsonb;
begin
  select * into strict b from private.attendance_v2_privilege_bindings
    where (version,organization_id,employer_id,office_id,staff_id,binding_kind,payroll_version)
      =(v.binding_version,v.organization_id,v.employer_id,v.office_id,v.staff_id,'worker',v.payroll_version);
  if (p_old->'caseId',p_old->'sealVersion',p_old->'periodStart',p_old->'periodEndExclusive')
     is distinct from (to_jsonb(v.close_case_id),to_jsonb(v.close_result_version),to_jsonb(v.effective_from),to_jsonb(v.effective_until))
    or pg_catalog.jsonb_array_length(p_old->'actualDays') not between 1 and 80
  then return null; end if;
  for x in select value from pg_catalog.jsonb_array_elements(p_old->'actualDays') loop
    d:=(x->>'workDate')::date;
    if d<v.effective_from or d>=v.effective_until then
      actual:=private.attendance_v2_approved_actual_day_snapshot(v.organization_id,v.employer_id,v.office_id,v.staff_id,
        b.assignment_version,b.employment_version,d,v.mode_version,pg_catalog.clock_timestamp());
      if actual->>'status' is distinct from 'confirmed' or actual->>'employerCoverage' is distinct from 'verified-single-office'
        or (actual->'workDate',actual->'assignmentVersion',actual->'employmentVersion')
          is distinct from (to_jsonb(d),to_jsonb(b.assignment_version),to_jsonb(b.employment_version))
        or actual->>'sourcePin' is null then return null; end if;
      x:=pg_catalog.jsonb_set(x,'{sourcePin}',actual->'sourcePin');
    end if;
    next_days:=next_days||pg_catalog.jsonb_build_array(x);
  end loop;
  return private.attendance_v2_adjacent_changes(p_old,pg_catalog.jsonb_set(p_old,'{actualDays}',next_days));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
