-- #292: re-use the one existing attendance seal producer and authenticated
-- close/reopen workflows. 410 blocks all newly tagged source days from the
-- legacy monetary line; 411 handles the independent visit correction event.
-- This is day/source collection only; formal payroll and account settings
-- remain unchanged. Old manual branch/manifest bytes are preserved.
create or replace function private.attendance_v2_month_close_manifest(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  day date; finish date; actual jsonb; zero_day jsonb; row_payload jsonb; entries jsonb:='[]'::jsonb;
  selected jsonb; visit_scope jsonb; a jsonb; z jsonb; sampled_at timestamptz;
  b private.attendance_v2_privilege_bindings%rowtype; total bigint:=0; missing int:=0;
begin
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  if not found then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings s where
    (s.version,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_kind)
      =(c.binding_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker');
  if not found or not private.attendance_v2_privilege_binding_is_current(c.binding_version,pg_catalog.clock_timestamp())
    then return null; end if;
  finish:=(c.period_start+interval '1 month')::date;
  day:=c.period_start;
  while day<finish loop
    row_payload:=null;
    selected:=private.resolve_attendance_v2_office_source_selection(c.organization_id,c.employer_id,c.office_id,day,day+1,c.mode_version);
    if selected->>'status'='configured' and selected->>'sourceSelection'='care_records' then
      -- Caller already owns a verified close/read authority. Only the
      -- corresponding visit source snapshot (not the polymorphic manual/
      -- nonwork provider) can feed this branch. Re-resolve the exact
      -- enrollment/employee, date, office, current selection twice; no
      -- SQL fallback to legacy nonwork or mutable V1 inference.
      sampled_at:=pg_catalog.clock_timestamp();
      visit_scope:=private.attendance_v2_approved_actual_day_scope(c.organization_id,c.employer_id,c.office_id,c.worker_id,
        b.assignment_version,b.employment_version,day,c.mode_version,sampled_at);
      if visit_scope->'selection' is not distinct from selected then
        a:=private.attendance_v2_visit_duty_approved_snapshot(c.organization_id,c.employer_id,c.office_id,c.worker_id,
          b.assignment_version,b.employment_version,day,c.mode_version,sampled_at,visit_scope);
        sampled_at:=pg_catalog.clock_timestamp();
        z:=private.attendance_v2_visit_duty_approved_snapshot(c.organization_id,c.employer_id,c.office_id,c.worker_id,
          b.assignment_version,b.employment_version,day,c.mode_version,sampled_at,visit_scope);
        if a is not null and a is not distinct from z
         and visit_scope is not distinct from private.attendance_v2_approved_actual_day_scope(c.organization_id,c.employer_id,c.office_id,c.worker_id,
          b.assignment_version,b.employment_version,day,c.mode_version,pg_catalog.clock_timestamp())
        then row_payload:=private.attendance_v2_visit_month_day_projection(day,z,selected,b.assignment_version,b.employment_version);end if;
      end if;
    else
    actual:=private.read_attendance_v2_approved_manual_day(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version);
    if actual->>'status'='approved' then
      if not exists(select 1 from private.attendance_v2_nonwork_cases n
        join private.attendance_v2_nonwork_confirmations f using(case_id)
        where (n.organization_id,n.employer_id,n.office_id,n.worker_id,n.work_date,n.mode_version)
          =(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version)
        and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=n.case_id))
      then
        row_payload:=private.attendance_v2_month_close_work_day(day,actual,b.assignment_version,b.employment_version);
      end if;
    else
      zero_day:=private.read_attendance_v2_confirmed_nonwork_day(c.organization_id,c.employer_id,c.office_id,c.worker_id,day,c.mode_version);
      if (zero_day->>'assignmentVersion',zero_day->>'employmentVersion') is not distinct from
        (b.assignment_version::text,b.employment_version::text) then row_payload:=zero_day; end if;
    end if;
    end if;
    if row_payload is null then
      missing:=missing+1;
      row_payload:=pg_catalog.jsonb_build_object('day',day,'state','unconfirmed');
    else
      total:=total+(row_payload->>'confirmedWorkedSeconds')::bigint;
    end if;
    entries:=entries||pg_catalog.jsonb_build_array(row_payload);
    day:=day+1;
  end loop;
  return pg_catalog.jsonb_build_object('days',entries,'missingDays',missing,
    'confirmedWorkedSeconds',case when missing=0 then total end);
end $$;
