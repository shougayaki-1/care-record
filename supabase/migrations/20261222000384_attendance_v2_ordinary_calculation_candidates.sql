-- #283 / #281 §11 Q38. Read-only ordinary calculation candidates for a real,
-- current sealed month. Required second-wave providers: 379 purpose grant,
-- 380 authoritative approved days, 381–383 complete schedule source; first
-- wave 334 resolved rules, 340 external declarations and 353 approved days.
-- No new seal, formal payroll, result ledger, output, or writer.
create function private.attendance_v2_ordinary_calculation_grant(
 a private.attendance_v2_month_close_artifacts,p_operation text,p_from date,p_until date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare original private.attendance_v2_privilege_bindings%rowtype; g private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype; i private.attendance_v2_privilege_events%rowtype;
 t timestamptz; today date; pin jsonb; n bigint; principal_count bigint; subject_actor uuid;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or p_operation not in ('attendance-ordinary-calculation-read','attendance-external-work-view-confirmed')
   or p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until) or p_from>=p_until
 then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=a.employer_id for share;
 if not found then return null;end if;
 perform 1 from public.organizations o where o.id=a.organization_id and o.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls m
  where (m.organization_id,m.state_version,m.mode)=(a.organization_id,a.mode_version,'formal') for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=a.organization_id
  and p.deleted_at is null for share;
 if not found then return null;end if;
 select x.* into strict original from private.attendance_v2_month_close_cases c
  join private.attendance_v2_privilege_bindings x on x.version=c.binding_version
  where c.case_id=a.case_id and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind)=
   (a.organization_id,a.employer_id,a.office_id,a.worker_id,'worker');
 t:=pg_catalog.clock_timestamp();today:=(t at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_privilege_session_at(t) then return null;end if;
 -- The old closer's grant and binding are not the viewer's authority.
 -- Match their exact canonical assignment/employment, using a new live
 -- independent purpose grant; competing current grants are held.
 select x.* into strict g from private.attendance_v2_privilege_events x
 join private.attendance_v2_privilege_bindings y on y.version=x.binding_version
 where (x.organization_id,x.employer_id,x.holder_actor_id,x.kind,x.relation,x.operation,x.mode_version)=
   (a.organization_id,a.employer_id,auth.uid(),'grant','other',p_operation,a.mode_version)
  and (y.organization_id,y.employer_id,y.office_id,y.staff_id,y.binding_kind,y.assignment_version,y.employment_version)=
   (a.organization_id,a.employer_id,a.office_id,a.worker_id,'worker',original.assignment_version,original.employment_version)
  and y.payroll_version is null and x.scope_from<=p_from and x.scope_until>=p_until
  and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version;
 select y.* into strict b from private.attendance_v2_privilege_bindings y where y.version=g.binding_version;
 i:=private.attendance_v2_privilege_current_event(g.basis_version,t);
 if b.version is null or i.version is null or i.kind<>'responsible' then return null;end if;
 -- Pin the independent binding's actual account as well as the holder
 -- and direct responsible issuer. Current subject membership cannot change
 -- between the canonical proof and the source read.
 select q.worker_actor_id into strict subject_actor from private.attendance_v2_worker_binding_case_applications x
  join private.attendance_v2_worker_binding_cases q on q.case_id=x.case_id
  where x.binding_version=b.version and q.action='issue' and
   (q.organization_id,q.employer_id,q.office_id,q.worker_id,q.assignment_version,q.employment_version)=
   (a.organization_id,a.employer_id,a.office_id,a.worker_id,b.assignment_version,b.employment_version);
 if subject_actor is null or g.holder_actor_id=subject_actor then return null;end if;
 select count(distinct x.id) into principal_count from unnest(array[g.holder_actor_id,i.holder_actor_id,subject_actor]) x(id);
 perform 1 from auth.users u where u.id in(g.holder_actor_id,i.holder_actor_id,subject_actor) order by u.id for share;
 get diagnostics n=row_count;
 if n<>principal_count then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=a.organization_id
  and m.user_id in(g.holder_actor_id,i.holder_actor_id,subject_actor) order by m.user_id for share;
 get diagnostics n=row_count;
 if n<>principal_count then return null;end if;
 perform 1 from private.attendance_v2_identity_revisions r join public.staffs s on
  (s.organization_id,s.id,s.user_id)=(a.organization_id,r.legacy_staff_id,subject_actor)
  where r.version=b.assignment_version and s.deleted_at is null and s.archived_at is null for share of s;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date is distinct from today
  or not private.attendance_v2_privilege_session_at(t)
  or not private.attendance_v2_ordinary_grant_provenance(g.version,t) then return null;end if;
 pin:=private.attendance_v2_privilege_read_candidate(a.organization_id,a.employer_id,g.version,b.version,
  p_operation,'other',p_from,p_until,a.mode_version,today);
 if pin is null or not private.attendance_v2_ordinary_grant_provenance(g.version,pg_catalog.clock_timestamp())
  or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today then return null;end if;
 return pin||pg_catalog.jsonb_build_object('assignmentVersion',b.assignment_version,'employmentVersion',b.employment_version,
  'expiresAt',least(g.valid_until,b.valid_until)::timestamp at time zone 'Asia/Tokyo');
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;

-- Only an actual latest finalized case, including after a genuine reseal.
create function private.attendance_v2_ordinary_calculation_sealed_case(p_org uuid,p_case uuid)
returns private.attendance_v2_month_close_artifacts language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype;
begin
 if p_org is null or p_case is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
  or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
 then return null;end if;
 -- Coarse admission before taking an employer lock. Guessed or known case
 -- keys cannot lock another employer or office. This prefilter is never
 -- authority: grant/provenance/locked workspace are re-proved below.
 select x.* into strict a from private.attendance_v2_month_close_artifacts x
  join private.attendance_v2_month_close_cases c on c.case_id=x.case_id
  join private.attendance_v2_privilege_bindings original on original.version=c.binding_version
  where (x.organization_id,x.case_id)=(p_org,p_case)
   and (original.organization_id,original.employer_id,original.office_id,original.staff_id,original.binding_kind)=
    (x.organization_id,x.employer_id,x.office_id,x.worker_id,'worker')
   and exists(select 1 from private.attendance_v2_privilege_events g
    join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    where (g.organization_id,g.employer_id,g.holder_actor_id,g.kind,g.relation,g.operation,g.mode_version)=
      (x.organization_id,x.employer_id,auth.uid(),'grant','other','attendance-ordinary-calculation-read',x.mode_version)
     and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind,b.assignment_version,b.employment_version)=
       (x.organization_id,x.employer_id,x.office_id,x.worker_id,'worker',original.assignment_version,original.employment_version)
     and b.payroll_version is null and g.scope_from<=x.period_start and g.scope_until>=x.period_end_exclusive
     and b.valid_from<=x.period_start and b.valid_until>=x.period_end_exclusive
     and exists(select 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)=(x.organization_id,x.mode_version,'formal'))
     and (private.attendance_v2_privilege_current_event(g.version,pg_catalog.clock_timestamp())).version=g.version
     and private.attendance_v2_privilege_binding_is_current(b.version,pg_catalog.clock_timestamp())
     and private.attendance_v2_ordinary_grant_provenance(g.version,pg_catalog.clock_timestamp()));
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=a.employer_id for share;
 if not found then return null;end if;
 select x.* into strict a from private.attendance_v2_month_close_artifacts x
 join private.attendance_v2_close_heads h on
  (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version)=
  (x.organization_id,x.worker_id,'attendance',x.period_start,x.period_end_exclusive,x.result_version,x.head_version)
 where (x.organization_id,x.case_id,h.state)=(p_org,p_case,'finalized');
 return a;
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;

-- The public read-only source projection includes only date/time support
-- required by this specifically authorized calculation purpose. Underlying
-- employer/worker/evidence IDs, legal source contents and external intervals
-- never leave this function; opaque hashes are used only for reconciliation.
create function private.attendance_v2_ordinary_calculation_frame(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_month_close_artifacts%rowtype; base_pin jsonb; full_pin jsonb; ext_pin jsonb;
 sealed jsonb; rules jsonb; wide_rules jsonb; calendar jsonb; schedule jsonb;
 cur date; p_from date; p_until date; first_day date; last_day date; week_start integer; month_start integer;
 assignment bigint; employment bigint; rule_version bigint; d jsonb; external jsonb; sealed_day jsonb;
 actuals jsonb:='[]'::jsonb; external_days jsonb:='[]'::jsonb; cal_days jsonb; adjustments jsonb:='[]'::jsonb;
 duty jsonb; duty_rows jsonb; evidence_rows jsonb; c jsonb; oa jsonb; ob jsonb; cal_scope jsonb; raw jsonb; out_frame jsonb;
 decided numeric; ended numeric; hold_reason text; expires timestamptz;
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
  -- First-wave shift-designated holiday approvals contain a protected
  -- documentary source, not the approval-time 383 roster version. A current
  -- roster alone cannot attest that earlier approval. Fixed/rule basis only
  -- until the separate native calendar-to-roster link exists.
  if exists(select 1 from pg_catalog.jsonb_array_elements(calendar->'days') x(v) where x.v->>'basis'='shift_designation')
   then hold_reason:='schedule';exit collect;end if;
  ext_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until);
  if ext_pin is null then hold_reason:='external';exit collect;end if;
  expires:=least(expires,(ext_pin->>'expiresAt')::timestamptz);
  for cur in select p_from+u.i from pg_catalog.generate_series(0,p_until-p_from-1) u(i) loop
   d:=private.read_attendance_v2_approved_actual_day(p_org,a.employer_id,a.office_id,a.worker_id,assignment,employment,cur,a.mode_version);
   if d->>'status' is distinct from 'confirmed' or d->>'employerCoverage' is distinct from 'verified-single-office'
    or d->'workDate' is distinct from to_jsonb(cur) or d->'assignmentVersion' is distinct from to_jsonb(assignment)
    or d->'employmentVersion' is distinct from to_jsonb(employment) then hold_reason:='actual';exit collect;end if;
   if cur>=a.period_start and cur<a.period_end_exclusive then
    select x.v into strict sealed_day from pg_catalog.jsonb_array_elements(sealed->'days') x(v) where x.v->'day'=to_jsonb(cur);
    if sealed_day->'approvedRevision' is distinct from d->'approvalRevision'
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
    'workDate',d->'workDate','sourcePin',d->'sourcePin','sourceKind',d->'sourceKind','workedSeconds',d->'workedSeconds',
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
   'calendar',pg_catalog.jsonb_build_object('scope',cal_scope,'state','approved','days',cal_days,'adjustments',adjustments),
   'actualDays',actuals,'externalDays',external_days);
  out_frame:=raw||pg_catalog.jsonb_build_object('framePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(
    base_pin,full_pin,ext_pin,sealed,rules,calendar,schedule,raw)));
 end collect;
 -- Both successful and held reads must remain in the same actual authorized
 -- case. The source writers serialize on the shared employer row; final
 -- independent reads also detect changes in selected source/version/scope.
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
 if private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',p_from,p_until) is distinct from full_pin
  or private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',p_from,p_until) is distinct from ext_pin
   or pg_catalog.clock_timestamp()>=expires then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',out_frame);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_ordinary_calculation_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
 select coalesce(private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id),'{"status":"denied"}'::jsonb)
$$;

-- Bounded, current permission-specific worklist. No broad directory, no
-- source amounts, and no inaccessible task count. Details independently
-- reauthorize and read all relevant source versions.
create function public.list_attendance_v2_ordinary_calculation_cases(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c record; a private.attendance_v2_month_close_artifacts%rowtype; pin jsonb; label text;
 rows jsonb:='[]'::jsonb; saved jsonb:='[]'::jsonb; x jsonb; today date; scanned integer:=0;
begin
 if p_organization_id is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
  or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
 for c in select distinct z.case_id,z.employer_id,z.period_start from private.attendance_v2_month_close_artifacts z
  join private.attendance_v2_close_heads h on (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.active_result_version,h.state)=
   (z.organization_id,z.worker_id,'attendance',z.period_start,z.result_version,'finalized')
  join private.attendance_v2_privilege_bindings b on (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind)=
   (z.organization_id,z.employer_id,z.office_id,z.worker_id,'worker')
  join private.attendance_v2_privilege_events g on (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.operation,g.relation,g.mode_version)=
   (z.organization_id,z.employer_id,b.version,auth.uid(),'grant','attendance-ordinary-calculation-read','other',z.mode_version)
  where z.organization_id=p_organization_id and z.period_end_exclusive<=today and g.scope_from<=z.period_start and g.scope_until>=z.period_end_exclusive
    and (private.attendance_v2_privilege_current_event(g.version,pg_catalog.clock_timestamp())).version=g.version
  order by z.employer_id,z.period_start desc,z.case_id limit 41 loop
   scanned:=scanned+1;if scanned>40 then return '{"status":"held"}'::jsonb;end if;
   a:=private.attendance_v2_ordinary_calculation_sealed_case(p_organization_id,c.case_id);
   if a.case_id is null then continue;end if;
   pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive);
   if pin is null then continue;end if;
   select pg_catalog.btrim(s.name) into strict label from private.attendance_v2_identity_revisions r
    join public.staffs s on (s.organization_id,s.id)=(p_organization_id,r.legacy_staff_id)
    where r.version=(pin->>'assignmentVersion')::bigint and s.deleted_at is null and s.archived_at is null for share of s;
   if label is null or char_length(label) not between 1 and 120 or label ~ '[[:cntrl:]]' then continue;end if;
   rows:=rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',a.case_id,'workerLabel',label,
    'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,'expiresAt',pin->'expiresAt'));
   saved:=saved||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',a.case_id,'sealVersion',a.result_version,'pin',pin));
   if pg_catalog.jsonb_array_length(rows)>20 then return '{"status":"held"}'::jsonb;end if;
 end loop;
 for x in select v from pg_catalog.jsonb_array_elements(saved) q(v) loop
   a:=private.attendance_v2_ordinary_calculation_sealed_case(p_organization_id,(x->>'caseId')::uuid);
   if a.case_id is null or x->'sealVersion' is distinct from to_jsonb(a.result_version)
    or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',a.period_start,a.period_end_exclusive) is distinct from x->'pin'
   then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if rows='[]'::jsonb or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','cases',rows);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;

revoke all on function private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date),
 private.attendance_v2_ordinary_calculation_sealed_case(uuid,uuid),private.attendance_v2_ordinary_calculation_frame(uuid,uuid),
 public.read_attendance_v2_ordinary_calculation_case(uuid,uuid),public.list_attendance_v2_ordinary_calculation_cases(uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_calculation_case(uuid,uuid),
 public.list_attendance_v2_ordinary_calculation_cases(uuid) to authenticated;
