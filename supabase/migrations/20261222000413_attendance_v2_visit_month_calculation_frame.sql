-- #283/#288/#292: native approved actual day and current sealed visit
-- manifest must agree. Reuse the latest exact 397 calculation frame,
-- retaining all rule/calendar/roster/external-work and date-window holds.
-- Explicit visit nonwork remains distinguishable in this internal frame.
-- The V1 care-record writer does not participate in the V2 employer lock.
-- Full calculation-window visit samples, including days outside the sealed
-- month, need an exact second observation before any ready frame leaves.
-- A held/missing sample cannot compare equal, even if both are malformed.
create function private.attendance_v2_visit_calculation_sample_matches(
 p_expected_scope jsonb,p_expected_actual jsonb,p_current_scope jsonb,p_current_actual jsonb
) returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(jsonb_typeof(p_expected_scope)='object'
  and p_expected_scope->'selection'->>'sourceSelection'='care_records'
  and p_expected_actual->>'status'='confirmed'
  and p_expected_actual->>'sourcePin'~'^[a-f0-9]{64}$'
  and p_current_scope=p_expected_scope and p_current_actual=p_expected_actual,false)
$$;
revoke all on function private.attendance_v2_visit_calculation_sample_matches(jsonb,jsonb,jsonb,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_ordinary_calculation_frame(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype; base_pin jsonb; full_pin jsonb; ext_pin jsonb;
 sealed jsonb; rules jsonb; wide_rules jsonb; calendar jsonb; schedule jsonb;
 cur date; p_from date; p_until date; first_day date; last_day date; week_start integer; month_start integer;
 assignment bigint; employment bigint; rule_version bigint; d jsonb; external jsonb; sealed_day jsonb;
 selected jsonb; visit_day jsonb; frame_kind text; visit_scope jsonb; sampled_at timestamptz;
 visit_samples jsonb:='[]'::jsonb; visit_sample jsonb; fresh_actual jsonb;
 actuals jsonb:='[]'::jsonb; external_days jsonb:='[]'::jsonb; cal_days jsonb; adjustments jsonb:='[]'::jsonb;
 duty jsonb; duty_rows jsonb; evidence_rows jsonb; c jsonb; oa jsonb; ob jsonb; cal_scope jsonb; raw jsonb; out_frame jsonb;
 decided numeric; ended numeric; hold_reason text; expires timestamptz; shift_count bigint; shift_pins jsonb;
begin
 a:=private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case);
 if a.case_id is null then return null;end if;
 base_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive);
 if base_pin is null then return null;end if;
 assignment:=(base_pin->>'assignmentVersion')::bigint;employment:=(base_pin->>'employmentVersion')::bigint;
 expires:=(base_pin->>'expiresAt')::timestamptz;
 <<collect>>
 begin
  sealed:=private.read_attendance_v2_confirmed_month_artifact(p_org,a.employer_id,a.office_id,a.worker_id,a.period_start,a.result_version);
  if sealed is null then hold_reason:='versions';exit collect;end if;
  rules:=private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,a.period_start,a.period_end_exclusive,a.mode_version,null);
  if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then hold_reason:='rule';exit collect;end if;
  week_start:=(rules->>'weekStartsOn')::integer;month_start:=(rules->'monthlyOvertimePeriod'->>'startDay')::integer;
  rule_version:=(rules->>'ruleVersion')::bigint;
  if week_start is null or week_start not between 0 and 6 or month_start is null or month_start not between 1 and 28
   or rule_version is null then hold_reason:='rule';exit collect;end if;
  first_day:=case when month_start=1 then a.period_start else (a.period_start-interval '1 month')::date+month_start-1 end;
  last_day:=a.period_end_exclusive+month_start-1;
  p_from:=first_day-((extract(dow from first_day)::integer-week_start+7)%7);
  p_until:=last_day+((week_start-extract(dow from last_day)::integer+7)%7);
  if p_until-p_from not between 1 and 80 or p_until>(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date
   then hold_reason:='period';exit collect;end if;
  full_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until);
  if full_pin is null or full_pin is distinct from base_pin then hold_reason:='coverage';full_pin:=null;exit collect;end if;
  wide_rules:=private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,rule_version);
  if wide_rules is distinct from rules then hold_reason:='rule';exit collect;end if;
  calendar:=private.resolve_attendance_v2_holiday_calendar(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,null);
  if calendar->>'status' is distinct from 'approved' or calendar->'ruleVersion' is distinct from rules->'ruleVersion'
   then hold_reason:='calendar';exit collect;end if;
  schedule:=private.resolve_attendance_v2_confirmed_schedule_range(p_org,a.employer_id,a.office_id,a.worker_id,
   assignment,employment,p_from,p_until,a.mode_version,null);
  if schedule->>'status' is distinct from 'complete' or coalesce(schedule->>'scheduleRevision','') !~ '^[a-f0-9]{64}$'
   then hold_reason:='schedule';exit collect;end if;
  -- Third-wave 396 exposes only actually confirmed approval-time roster
  -- pins for shift-designated dates. Independently compare the exact subset
  -- of the current 383 range. No missing/extra/duplicate day or old
  -- documentary evidence may substitute, and no current pin is backfilled.
  select count(*) into shift_count from pg_catalog.jsonb_array_elements(calendar->'days') x(v) where x.v->>'basis'='shift_designation';
  select coalesce(pg_catalog.jsonb_agg(x.v order by x.v->>'day'),'[]'::jsonb) into shift_pins
   from pg_catalog.jsonb_array_elements(schedule->'versionPins') x(v)
   where exists(select 1 from pg_catalog.jsonb_array_elements(calendar->'days') y(v)
     where y.v->>'basis'='shift_designation' and y.v->'day'=x.v->'day');
  if jsonb_typeof(calendar->'scheduleApprovalPins') is distinct from 'array'
    or pg_catalog.jsonb_array_length(shift_pins)<>shift_count
    or (select count(distinct x.v->>'day') from pg_catalog.jsonb_array_elements(shift_pins) x(v))<>shift_count
    or calendar->'scheduleApprovalPins' is distinct from shift_pins
   then hold_reason:='schedule';exit collect;end if;
  ext_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until);
  if ext_pin is null then hold_reason:='external';exit collect;end if;
  expires:=least(expires,(ext_pin->>'expiresAt')::timestamptz);
  for cur in select p_from+u.i from pg_catalog.generate_series(0,p_until-p_from-1) u(i) loop
   selected:=private.resolve_attendance_v2_office_source_selection(p_org,a.employer_id,a.office_id,cur,cur+1,a.mode_version);
   d:=private.read_attendance_v2_approved_actual_day(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,cur,a.mode_version);
   if d->>'status' is distinct from 'confirmed' or d->>'employerCoverage' is distinct from 'verified-single-office'
    or d->'workDate' is distinct from to_jsonb(cur) or d->'assignmentVersion' is distinct from to_jsonb(assignment)
    or d->'employmentVersion' is distinct from to_jsonb(employment) then hold_reason:='actual';exit collect;end if;
   visit_day:=null;
   if selected->>'status' is distinct from 'configured'
    or selected is distinct from private.resolve_attendance_v2_office_source_selection(p_org,a.employer_id,a.office_id,cur,cur+1,a.mode_version)
    then hold_reason:='actual';exit collect;end if;
   if selected->>'sourceSelection'='care_records' then
    -- The general provider's confirmed-nonwork tag is shared with manual
    -- #220. Prove this exact reply came from the selected visit-specific
    -- scope, not a new source choice combined with an older general reply.
    sampled_at:=pg_catalog.clock_timestamp();
    visit_scope:=private.attendance_v2_approved_actual_day_scope(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,cur,a.mode_version,sampled_at);
    if visit_scope is null or visit_scope->'selection' is distinct from selected
     or d is distinct from private.attendance_v2_visit_duty_approved_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,
      assignment,employment,cur,a.mode_version,sampled_at,visit_scope)
     then hold_reason:='actual';exit collect;end if;
    visit_day:=private.attendance_v2_visit_month_day_projection(cur,d,selected,assignment,employment);
    if visit_day is null then hold_reason:='actual';exit collect;end if;
    frame_kind:=case when d->'explicitNonwork'='true'::jsonb then 'visit-duty-nonwork' else 'visit-duty' end;
    visit_samples:=visit_samples||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'day',cur,'scope',visit_scope,'actual',d));
   elsif selected->>'sourceSelection'='manual' and d->>'sourceKind' in ('manual','confirmed-nonwork') then
    frame_kind:=d->>'sourceKind';
   else hold_reason:='actual';exit collect;end if;
   if cur>=a.period_start and cur<a.period_end_exclusive then
    select x.v into strict sealed_day from pg_catalog.jsonb_array_elements(sealed->'days') x(v) where x.v->'day'=to_jsonb(cur);
    -- Source-kind and the entire native visit day seal (including exact
    -- source and setting pins) must match; latest duty may not be substituted
    -- after a V1 edit. Existing manual seal representation is unchanged.
    if visit_day is not null then
     if sealed_day is distinct from visit_day then hold_reason:='versions';exit collect;end if;
    elsif sealed_day ? 'sourceKind'
     or sealed_day->'approvedRevision' is distinct from d->'approvalRevision'
     or sealed_day->'confirmedWorkedSeconds' is distinct from d->'workedSeconds'
     or (d->>'sourceKind'='manual' and (sealed_day->>'state' is distinct from 'work'
        or sealed_day->'sourceRevision' is distinct from d->'sourceRevision'))
     or (d->>'sourceKind'='confirmed-nonwork' and sealed_day->>'state' is distinct from 'confirmed-nonwork')
    then hold_reason:='versions';exit collect;end if;
   end if;
   duty_rows:='[]'::jsonb;
   for duty in select v from pg_catalog.jsonb_array_elements(d->'duties') x(v) loop
    select pg_catalog.jsonb_agg((x.v-'reference')||pg_catalog.jsonb_build_object('reference',
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(d->'sourcePin',x.v->'reference'))) order by x.i)
     into evidence_rows from pg_catalog.jsonb_array_elements(duty->'evidence') with ordinality x(v,i);
    duty_rows:=duty_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'dutyId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyId',d->'sourcePin')),
     'dutyVersion',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyVersion',d->'sourcePin')),
     'span',duty->'span','evidence',evidence_rows));
   end loop;
   -- The native exact approval/source revisions were verified above, and
   -- retained in the opaque source pin. No raw source or identity IDs cross.
   actuals:=actuals||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'workDate',d->'workDate','sourcePin',d->'sourcePin','sourceKind',frame_kind,'workedSeconds',d->'workedSeconds',
    'explicitNonwork',d->'explicitNonwork','duties',duty_rows));
   external:=private.read_attendance_v2_external_work_confirmed_day(p_org,cur,(ext_pin->>'grantVersion')::bigint,(ext_pin->>'bindingVersion')::bigint);
   if external->>'status' is distinct from 'confirmed-evidence' or external->'workDate' is distinct from to_jsonb(cur)
    or external->>'kind' is distinct from 'no-external-work' or external->'intervals' is distinct from '[]'::jsonb
    then hold_reason:='external';exit collect;end if;
   external_days:=external_days||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'workDate',external->'workDate','kind','no-external-work','sourcePin',private.attendance_v2_month_close_hash(external)));
  end loop;
  cal_scope:=pg_catalog.jsonb_build_object(
    'employerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id)),
    'workerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id,a.worker_id)),
    'calendarRevision',calendar->'calendarVersionPin','ruleRevision',rules->>'ruleVersion',
    'scheduleRevision',schedule->'scheduleRevision');
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dateJst',x.v->'day','basis',x.v->'basis',
    'evidenceRef',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(calendar->'calendarVersionPin',x.v->'day',x.v->'evidenceRef')),
    'statutoryHoliday',x.v->'statutoryHoliday','scheduledHoliday',x.v->'scheduledHoliday','publicHoliday',x.v->'publicHoliday',
    'officeHoliday',x.v->'officeHoliday','specialPremiumDay',x.v->'specialPremiumDay') order by x.i)
   into cal_days from pg_catalog.jsonb_array_elements(calendar->'days') with ordinality x(v,i);
  for c in select v from pg_catalog.jsonb_array_elements(calendar->'adjustments') x(v) loop
   select x.v into strict oa from pg_catalog.jsonb_array_elements(cal_days) x(v) where x.v->'dateJst'=c->'originalDay';
   select x.v into strict ob from pg_catalog.jsonb_array_elements(cal_days) x(v) where x.v->'dateJst'=c->'replacementDay';
   decided:=extract(epoch from (c->>'decidedAt')::timestamptz)*1000000;
   ended:=case when c->>'kind'='retroactive_rest' then extract(epoch from (c->>'originalDutyEndedAt')::timestamptz)*1000000 end;
   -- PostgreSQL timestamp epoch extract is numeric and retains microseconds.
   -- Require exact integers; serialize decimal strings (not JS floating time)
   -- for the backwards-compatible #296 kernel. Never round chronology.
   if decided is null or decided<>trunc(decided) or (c->>'kind'='retroactive_rest' and (ended is null or ended<>trunc(ended)))
    then hold_reason:='calendar';exit collect;end if;
   adjustments:=adjustments||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'verification','trusted_adapter_verified','scope',cal_scope,
    'kind',c->'kind','evidenceRef',private.attendance_v2_month_close_hash(c),
    'originalDateJst',c->'originalDay','replacementDateJst',c->'replacementDay',
    'originalDayRef',oa->'evidenceRef','replacementDayRef',ob->'evidenceRef','decidedAtEpochMicroseconds',decided::bigint::text)
    ||case when c->>'kind'='retroactive_rest' then pg_catalog.jsonb_build_object('originalDutyEndedAtEpochMicroseconds',ended::bigint::text) else '{}'::jsonb end);
  end loop;
  raw:=pg_catalog.jsonb_build_object('caseId',a.case_id,'sealVersion',a.result_version,'periodStart',a.period_start,
   'periodEndExclusive',a.period_end_exclusive,'sealedWorkedSeconds',sealed->'confirmedWorkedSeconds',
   'window',pg_catalog.jsonb_build_object('startSecond',extract(epoch from p_from::timestamp at time zone 'Asia/Tokyo')::bigint,
    'endSecond',extract(epoch from p_until::timestamp at time zone 'Asia/Tokyo')::bigint),
   'rule',pg_catalog.jsonb_build_object('regime',rules->'regime','ruleVersion',rules->'ruleVersion','contextVersion',rules->'contextVersion',
    'weekStartsOn',rules->'weekStartsOn','dailyLimitSeconds',rules->'dailyLimitSeconds','weeklyLimitSeconds',rules->'weeklyLimitSeconds',
    'nightWindow',rules->'nightWindow','monthlyOvertimePeriod',rules->'monthlyOvertimePeriod',
    'crossWeekAllocation',rules->'crossWeekAllocation','payrollBoundaryAllocation',rules->'payrollBoundaryAllocation'),
   'calendar',pg_catalog.jsonb_build_object('scope',cal_scope,'state','approved','days',cal_days,'adjustments',adjustments,
    'scheduleApprovalPins',calendar->'scheduleApprovalPins','scheduleVersionPins',shift_pins),
   'actualDays',actuals,'externalDays',external_days);
  out_frame:=raw||pg_catalog.jsonb_build_object('framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(
    base_pin,full_pin,ext_pin,sealed,rules,calendar,schedule,raw)));
 end collect;
 -- Both successful and held reads must remain in the same actual authorized
 -- case. V2 source writers serialize on the shared employer row; V1 visit
 -- writers need the separate final full-window resampling below.
 if private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case) is distinct from a
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive)
    is distinct from base_pin
  or (full_pin is not null and private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until)
    is distinct from full_pin)
  or (ext_pin is not null and private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until)
    is distinct from ext_pin) or pg_catalog.clock_timestamp()>=expires then return null;end if;
 if hold_reason is not null then return pg_catalog.jsonb_build_object('status','held','caseId',a.case_id,'periodStart',a.period_start,
  'periodEndExclusive',a.period_end_exclusive,'reason',hold_reason,'expiresAt',expires,
  'framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(base_pin,full_pin,ext_pin,a.case_id,a.result_version,hold_reason)));end if;
 if out_frame is null or private.read_attendance_v2_confirmed_month_artifact(p_org,a.employer_id,a.office_id,a.worker_id,a.period_start,a.result_version)
   is distinct from sealed
  or private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,rule_version)
   is distinct from rules
  or private.resolve_attendance_v2_holiday_calendar(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,calendar->'versionPins')
   is distinct from calendar
  or private.resolve_attendance_v2_confirmed_schedule_range(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,p_from,p_until,a.mode_version,schedule->'versionPins')
   is distinct from schedule then return null;end if;
 -- Final exact reread of every sampled visit day, not merely the closed
 -- month. A newly approved/edited/deleted legacy report in a boundary week
 -- (or monthly premium window) invalidates the older calculation frame.
 -- The native snapshot includes the complete current V1 fingerprint and
 -- independent declaration/review versions; no elapsed-time or sum fallback.
 for visit_sample in select x.v from pg_catalog.jsonb_array_elements(visit_samples) x(v) loop
  cur:=(visit_sample->>'day')::date;
  sampled_at:=pg_catalog.clock_timestamp();
  visit_scope:=private.attendance_v2_approved_actual_day_scope(p_org,a.employer_id,a.office_id,a.worker_id,
    assignment,employment,cur,a.mode_version,sampled_at);
  if visit_scope is distinct from visit_sample->'scope' then hold_reason:='actual';exit;end if;
  fresh_actual:=private.attendance_v2_visit_duty_approved_snapshot(p_org,a.employer_id,a.office_id,a.worker_id,
    assignment,employment,cur,a.mode_version,sampled_at,visit_scope);
  if not private.attendance_v2_visit_calculation_sample_matches(visit_sample->'scope',visit_sample->'actual',
    visit_scope,fresh_actual) then hold_reason:='actual';exit;end if;
 end loop;
 -- No result, including a held response, survives changed authority or
 -- expiry after the final V1 observations. Raw samples never cross output.
 if private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case) is distinct from a
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive)
    is distinct from base_pin
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until) is distinct from full_pin
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until) is distinct from ext_pin
   or pg_catalog.clock_timestamp()>=expires then return null;end if;
 if hold_reason is not null then return pg_catalog.jsonb_build_object('status','held','caseId',a.case_id,'periodStart',a.period_start,
  'periodEndExclusive',a.period_end_exclusive,'reason',hold_reason,'expiresAt',expires,
  'framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(base_pin,full_pin,ext_pin,a.case_id,a.result_version,hold_reason)));end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',out_frame);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
