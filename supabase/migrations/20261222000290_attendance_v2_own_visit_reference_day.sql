-- #289/#288: reference only. Reuse current #240 permission and #212 native
-- save + independent approval checks, not V1 role or a pending record.
-- No attendance, classification, exception, payroll, version, or V1 writes.
create function private.attendance_v2_own_visit_reference_snapshot(
  p_org uuid,p_day date,p_at timestamptz,p_authority jsonb
) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  v_employer uuid:=(p_authority->>'employer')::uuid;
  v_worker uuid:=(p_authority->>'worker')::uuid;
  v_legacy_staff uuid:=(p_authority->>'legacyStaff')::uuid;
  v_office_id uuid:=(p_authority->>'office')::uuid;
  v_mode bigint:=(p_authority->>'modeVersion')::bigint;
  v_person record;
  v_person_pins jsonb;
  v_office jsonb;
  v_selection jsonb;
  v_native jsonb;
  v_intervals jsonb;
  v_first bigint;
  v_end bigint;
  v_status text;
begin
  if p_day>(p_at at time zone 'Asia/Tokyo')::date then
    v_status:='future';
  else
    select * into v_person from private.attendance_v2_actual_source_person_day(
      p_org,v_legacy_staff,auth.uid(),p_day,p_at);
    if not found or (v_person.employer_id,v_person.worker_id) is distinct from (v_employer,v_worker) then
      v_status:='identity-unconfirmed';
    else
      v_person_pins:=v_person.version_pins;
      v_office:=private.attendance_v2_office_source_scope(p_org,v_employer,p_day,p_day+1);
      if (v_office->>'officeId')::uuid=v_office_id then
        v_selection:=private.resolve_attendance_v2_office_source_selection(
          p_org,v_employer,v_office_id,p_day,p_day+1,v_mode);
      end if;
      if v_selection->>'status' is distinct from 'configured' then
        v_status:='source-unconfirmed';
      elsif v_selection->>'sourceSelection' is distinct from 'care_records' then
        v_status:='different-source';
      else
        v_native:=private.attendance_v2_read_v1_service_source_day(p_org,v_legacy_staff,p_day,p_at);
        if v_native is null then
          v_status:='observation-unconfirmed';
        else
          v_status:='observed';
          v_first:=extract(epoch from (p_day::timestamp at time zone 'Asia/Tokyo'))::bigint;
          v_end:=v_first+86400;
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
            greatest((e->>'startSecond')::bigint,v_first)-v_first,
            least((e->>'endSecond')::bigint,v_end)-v_first)
            order by (e->>'startSecond')::bigint,(e->>'endSecond')::bigint),'[]'::jsonb)
          into v_intervals from pg_catalog.jsonb_array_elements(v_native->'visits') e;
        end if;
      end if;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    -- Exact native report/approval pins remain private even on direct RPC
    -- access. These are independently resolved again, not echoed from input.
    'pins',pg_catalog.jsonb_build_array(
      v_person_pins,v_office,v_selection,v_native),
    'view',pg_catalog.jsonb_build_object('workDate',pg_catalog.to_char(p_day,'YYYY-MM-DD'),'status',v_status)
      ||case when v_status='observed' then pg_catalog.jsonb_build_object(
        'intervals',v_intervals,'incomplete',v_native->'holdsVisitEvidence') else '{}'::jsonb end);
end $$;

create function public.read_attendance_v2_own_visit_reference_day(
  p_organization_id uuid,p_work_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  v_month date;
  v_today date;
  v_at timestamptz;
  v_authority jsonb;
  v_first jsonb;
  v_latest jsonb;
begin
  if p_work_date is null or p_work_date not between date '1000-01-01' and date '9999-11-30'
    or p_mode_version is null or p_grant_version is null then return null; end if;
  v_month:=pg_catalog.date_trunc('month',p_work_date::timestamp)::date;
  -- Includes browser auth/session/workspace, distinct reviewed own grant for
  -- the whole selected month, #509 staff/binding, formal mode, and locks.
  v_authority:=private.attendance_v2_self_verified_authority(p_organization_id,v_month);
  if v_authority is null or ((v_authority->>'modeVersion')::bigint,(v_authority->>'grantVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version) then return null; end if;
  v_today:=(v_authority->'authorization'->>'authorizationDate')::date;
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today then return null; end if;
  v_first:=private.attendance_v2_own_visit_reference_snapshot(p_organization_id,p_work_date,v_at,v_authority);

  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today then return null; end if;
  v_latest:=private.attendance_v2_own_visit_reference_snapshot(p_organization_id,p_work_date,v_at,v_authority);
  if v_latest is null or v_first is distinct from v_latest
    or private.attendance_v2_self_verified_authority(p_organization_id,v_month) is distinct from v_authority
  then return null; end if;
  return v_latest->'view';
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;

revoke all on function private.attendance_v2_own_visit_reference_snapshot(uuid,date,timestamptz,jsonb),
  public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint) to authenticated;
