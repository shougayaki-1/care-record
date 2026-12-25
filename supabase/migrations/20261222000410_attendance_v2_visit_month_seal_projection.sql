-- #288/#292/#455: new visit-duty day source, distinct from legacy manual
-- month artifacts. This migration introduces the private decoder and guards
-- the old hourly verification/payroll line; it does NOT enable visit close.
-- The separate manifest/reopen/consumer integration must be reviewed as one
-- wave. All existing manual artifacts and existing grants remain unchanged.

create function private.attendance_v2_visit_month_day_projection(
 p_day date,p_actual jsonb,p_selection jsonb,p_assignment bigint,p_employment bigint
) returns jsonb language plpgsql immutable strict security invoker set search_path='' as $$
declare sec bigint;zero_day boolean; d jsonb; e jsonb; first_second bigint; stop_second bigint;
 a bigint; z bigint; prior_end bigint; proved_seconds bigint:=0; i int:=0; n int; expected_version text;
begin
 if p_actual->>'status' is distinct from 'confirmed'
  or p_actual->'workDate' is distinct from pg_catalog.to_jsonb(p_day)
  or p_actual->>'employerCoverage' is distinct from 'verified-single-office'
  or p_assignment<=0 or p_employment<=0
  or p_actual->'assignmentVersion' is distinct from pg_catalog.to_jsonb(p_assignment)
  or p_actual->'employmentVersion' is distinct from pg_catalog.to_jsonb(p_employment)
  or p_actual->>'sourcePin' is null or p_actual->>'sourcePin' !~ '^[a-f0-9]{64}$'
  or pg_catalog.jsonb_typeof(p_actual->'sourceRevision') is distinct from 'number'
  or pg_catalog.jsonb_typeof(p_actual->'approvalRevision') is distinct from 'number'
  or pg_catalog.jsonb_typeof(p_actual->'workedSeconds') is distinct from 'number'
  or pg_catalog.jsonb_typeof(p_actual->'explicitNonwork') is distinct from 'boolean'
  or pg_catalog.jsonb_typeof(p_actual->'duties') is distinct from 'array'
  or p_selection->>'status' is distinct from 'configured'
  or p_selection->>'sourceSelection' is distinct from 'care_records'
  or pg_catalog.jsonb_typeof(p_selection->'selectionRevision') is distinct from 'number'
  or pg_catalog.jsonb_typeof(p_selection->'headVersion') is distinct from 'number'
  then return null;end if;
 if (p_actual->>'sourceRevision') !~ '^[1-9][0-9]{0,15}$'
  or (p_actual->>'approvalRevision') !~ '^[1-9][0-9]{0,15}$'
  or (p_selection->>'selectionRevision') !~ '^[1-9][0-9]{0,15}$'
  or (p_selection->>'headVersion') !~ '^[1-9][0-9]{0,15}$'
  or (p_actual->>'workedSeconds') !~ '^(0|[1-9][0-9]{0,4})$'
  then return null;end if;
 if (p_actual->>'sourceRevision')::bigint>9007199254740991
  or (p_actual->>'approvalRevision')::bigint>9007199254740991
  or (p_selection->>'selectionRevision')::bigint>9007199254740991
  or (p_selection->>'headVersion')::bigint>9007199254740991 then return null;end if;
 sec:=(p_actual->>'workedSeconds')::bigint;
 zero_day:=(p_actual->>'explicitNonwork')::boolean;
 if zero_day then
  if p_actual->>'sourceKind' is distinct from 'confirmed-nonwork' or sec<>0 or p_actual->'duties' is distinct from '[]'::jsonb
   then return null;end if;
 else
  if p_actual->>'sourceKind' is distinct from 'visit-duty' or sec<1 or sec>86400
   or pg_catalog.jsonb_array_length(p_actual->'duties')<>1 then return null;end if;
  d:=p_actual->'duties'->0;
  expected_version:=(p_actual->>'sourceRevision')||':'||(p_actual->>'approvalRevision');
  if pg_catalog.jsonb_typeof(d) is distinct from 'object'
   or coalesce(d->>'dutyId','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   or d->>'dutyVersion' is distinct from expected_version
   or pg_catalog.jsonb_typeof(d->'span') is distinct from 'object'
   or pg_catalog.jsonb_typeof(d->'evidence') is distinct from 'array' then return null;end if;
  n:=pg_catalog.jsonb_array_length(d->'evidence');
  if n not between 1 and 32 then return null;end if;
  first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
  stop_second:=first_second+86400;
  for e in select v from pg_catalog.jsonb_array_elements(d->'evidence') with ordinality q(v,k) order by k loop
   i:=i+1;
   if pg_catalog.jsonb_typeof(e) is distinct from 'object'
    or pg_catalog.jsonb_typeof(e->'startSecond') is distinct from 'number'
    or pg_catalog.jsonb_typeof(e->'endSecond') is distinct from 'number'
    or (e->>'startSecond') !~ '^-?[0-9]{1,13}$' or (e->>'endSecond') !~ '^-?[0-9]{1,13}$'
    or e->>'reference' is distinct from expected_version||':'||i::text
    or coalesce(e->>'kind','') not in ('confirmed-attendance','confirmed-break')
    then return null;end if;
   a:=(e->>'startSecond')::bigint;z:=(e->>'endSecond')::bigint;
   if a>=z or a<=first_second or z>=stop_second
    or (i>1 and a is distinct from prior_end)
    or (i in(1,n) and e->>'kind' is distinct from 'confirmed-attendance')
    or (i=1 and d->'span'->'startSecond' is distinct from pg_catalog.to_jsonb(a))
    or (i=n and d->'span'->'endSecond' is distinct from pg_catalog.to_jsonb(z))
    then return null;end if;
   if e->>'kind'='confirmed-attendance' then proved_seconds:=proved_seconds+(z-a);end if;
   prior_end:=z;
  end loop;
  if proved_seconds is distinct from sec then return null;end if;
 end if;
 -- Preserve the underlying provider source tag for both kinds, including
 -- the no-work case whose upstream sourceKind is shared with legacy #220.
 -- Source pin covers the exact underlying V1/native approval and revision
 -- lineage. Display projection remains separate and never exposes this pin.
 return pg_catalog.jsonb_build_object('day',p_day,'sourceKind','visit-duty',
  'state',case when zero_day then 'confirmed-nonwork' else 'work' end,
  'sourceRevision',p_actual->'sourceRevision','approvedRevision',p_actual->'approvalRevision',
  'settingRevision',p_selection->'selectionRevision','settingHeadVersion',p_selection->'headVersion',
  'assignmentVersion',p_assignment,'employmentVersion',p_employment,
  'confirmedWorkedSeconds',sec,'sourcePin',p_actual->'sourcePin')
  ||case when zero_day then '{"nonworkKind":"confirmed-visit-duty-no-work"}'::jsonb else '{}'::jsonb end;
exception when data_exception then return null;
end$$;

-- All historical 221 manual/nonwork artifacts lack the new sourceKind key.
-- Fail closed for any newly tagged day (including explicit visit no-work,
-- unknown kinds, and null tags) before the old hourly computation is used.
create function private.attendance_v2_legacy_ordinary_month_sources(p_days jsonb)
returns boolean language sql immutable strict security invoker set search_path='' as $$
 select case when pg_catalog.jsonb_typeof(p_days)='array' then
  pg_catalog.jsonb_array_length(p_days)>0 and not exists(
   select 1 from pg_catalog.jsonb_array_elements(p_days) q(v)
   where pg_catalog.jsonb_typeof(q.v) is distinct from 'object' or q.v ? 'sourceKind')
  else false end
$$;
revoke all on function private.attendance_v2_visit_month_day_projection(date,jsonb,jsonb,bigint,bigint),
 private.attendance_v2_legacy_ordinary_month_sources(jsonb)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_ordinary_payroll_line(p private.attendance_v2_ordinary_payroll_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare line jsonb; rate private.attendance_v2_ordinary_payroll_rates%rowtype;
  t timestamptz; d record; next_day date; seconds integer; total bigint:=0; numerator bigint;
begin
  if p.case_id is not null and not private.attendance_v2_ordinary_payroll_revision_source_current(p) then return null; end if;
  line:=private.read_attendance_v2_confirmed_month_artifact(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.period_start,p.close_result_version);
  if line is null or (line->>'modeVersion')::bigint is distinct from p.mode_version
    or (line->>'periodEndExclusive')::date is distinct from p.period_end
    or line is distinct from p.closure then return null; end if;
  if private.attendance_v2_legacy_ordinary_month_sources(line->'days') is distinct from true then return null;end if;

  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_ordinary_payroll_setup_is_current(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.payroll_version,p.binding_version,p.rate_version,null::bigint,p.mode_version,p.period_start,p.period_end,t) then return null; end if;
  select * into rate from private.attendance_v2_ordinary_payroll_rates r
    where (r.version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.payroll_version)=
      (p.rate_version,p.organization_id,p.employer_id,p.office_id,p.staff_id,p.payroll_version)
      and r.effective_from<=p.period_start and r.effective_until>=p.period_end and not exists(
        select 1 from private.attendance_v2_ordinary_payroll_rates s where s.replaces_version=r.version);
  if not found or not private.attendance_v2_privilege_binding_is_current(p.binding_version,t)
    or not exists (select 1 from private.attendance_v2_privilege_bindings b where b.version=p.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.payroll_version)=
        (p.organization_id,p.employer_id,p.office_id,p.staff_id,rate.assignment_version,rate.employment_version,rate.payroll_version))
    or pg_catalog.jsonb_typeof(line->'days') is distinct from 'array'
    or pg_catalog.jsonb_array_length(line->'days')<>(p.period_end-p.period_start)
    or (p.classification,p.nonwork_pay,p.other_pay) is distinct from ('ordinary-only','none-confirmed','none-confirmed') then return null; end if;

  next_day:=p.period_start;
  for d in select x.value entry from pg_catalog.jsonb_array_elements(line->'days') with ordinality x(value,n) order by x.n loop
    seconds:=(d.entry->>'confirmedWorkedSeconds')::integer;
    if (d.entry->>'day')::date is distinct from next_day or seconds is null or seconds not between 0 and 86400
      or (d.entry->>'assignmentVersion')::bigint is distinct from rate.assignment_version
      or (d.entry->>'employmentVersion')::bigint is distinct from rate.employment_version
      or not coalesce(case d.entry->>'state' when 'work' then seconds>0
        when 'confirmed-nonwork' then seconds=0 and (d.entry->>'nonworkKind') in ('confirmed-holiday','confirmed-no-work')
        else false end,false) then return null; end if;
    total:=total+seconds;
    next_day:=next_day+1;
  end loop;
  if total<=0 or total is distinct from (line->>'confirmedWorkedSeconds')::bigint then return null; end if;
  numerator:=total*rate.hourly_yen::bigint;
  if numerator%3600<>0 then return null; end if;
  return pg_catalog.jsonb_build_object('confirmedWorkedSeconds',total,'hourlyYen',rate.hourly_yen,'grossYen',numerator/3600);
exception when data_exception then return null;
end
$$;
