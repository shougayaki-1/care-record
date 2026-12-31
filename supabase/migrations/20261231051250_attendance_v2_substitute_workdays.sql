-- #281, #299, #300. #396 intentionally declines a range cutting a pair in
-- half. Use its full authorization, schedule pins and actual-duty checks,
-- then classify only the requested date as in classifyHolidayAtMinute.
create function private.attendance_v2_classify_holiday_day(calendar jsonb,d date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 picked jsonb; original jsonb; replacement jsonb; adjustment jsonb;
 decided timestamptz; duty_end timestamptz; original_midnight timestamptz; replacement_midnight timestamptz;
begin
 if calendar->>'status' is distinct from 'approved' then return null; end if;
 select x into strict picked from jsonb_array_elements(calendar->'days') x where x->'day'=to_jsonb(d);
 if exists(select from jsonb_array_elements(calendar->'adjustments') a
   where picked->>'day' in (a->>'originalDay',a->>'replacementDay')) then
   select a into strict adjustment from jsonb_array_elements(calendar->'adjustments') a
    where picked->>'day' in (a->>'originalDay',a->>'replacementDay');
   select x into strict original from jsonb_array_elements(calendar->'days') x where x->'day'=adjustment->'originalDay';
   select x into strict replacement from jsonb_array_elements(calendar->'days') x where x->'day'=adjustment->'replacementDay';
   original_midnight:=(original->>'day')::timestamp at time zone 'Asia/Tokyo';
   replacement_midnight:=(replacement->>'day')::timestamp at time zone 'Asia/Tokyo';
   decided:=(adjustment->>'decidedAt')::timestamptz;
   if picked->>'version' is null or original->'version' is distinct from replacement->'version'
     or original_midnight=replacement_midnight
     or original->'statutoryHoliday' is distinct from 'true'::jsonb or decided is null or not isfinite(decided)
     or adjustment->'originalVersion' is distinct from picked->'version'
     or adjustment->'replacementVersion' is distinct from picked->'version' then return null; end if;
   if adjustment->>'kind'='predesignated_substitute' then
     if replacement->'statutoryHoliday' is distinct from 'false'::jsonb
       or replacement->'scheduledHoliday' is distinct from 'false'::jsonb
       or decided>=least(original_midnight,replacement_midnight)
       then return null; end if;
     picked:=jsonb_set(picked,'{statutoryHoliday}',to_jsonb(picked->'day'=replacement->'day'));
   elsif adjustment->>'kind'='retroactive_rest' then
     -- A later compensatory rest never moves the statutory holiday.
     duty_end:=(adjustment->>'originalDutyEndedAt')::timestamptz;
     if duty_end is null or duty_end<=original_midnight or duty_end>least(decided,replacement_midnight)
       then return null; end if;
   else return null;
   end if;
 end if;
 return picked||jsonb_build_object('ruleVersion',calendar->'ruleVersion');
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;

create function private.attendance_v2_effective_holiday_day(
 b private.attendance_v2_privilege_bindings,d date,mode_pin bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 person uuid; scope jsonb; heads jsonb; calendar jsonb;
 lo date:=d; hi date:=d+1; next_lo date; next_hi date;
begin
 calendar:=private.resolve_attendance_v2_holiday_calendar(b.organization_id,b.employer_id,b.office_id,b.staff_id,
   b.assignment_version,b.employment_version,d,d+1,mode_pin);
 if calendar is null then
   select s.person_id into strict person from private.attendance_v2_identity_staff s
    where (s.employer_id,s.staff_id)=(b.employer_id,b.staff_id);
   scope:=jsonb_build_object('organization',b.organization_id,'employer',b.employer_id,'office',b.office_id,
    'worker',b.staff_id,'workerPerson',person,'assignmentVersion',b.assignment_version,
    'employmentVersion',b.employment_version,'modeVersion',mode_pin);
   -- If another pair crosses the new boundary, include it too. The range
   -- grows strictly and never exceeds the calendar's existing 366-day cap.
   loop
     heads:=private.attendance_v2_holiday_heads(scope,lo,hi);
     if heads is null then return null; end if;
     select least(lo,min((a->>'originalDay')::date),min((a->>'replacementDay')::date)),
       greatest(hi,max((a->>'originalDay')::date)+1,max((a->>'replacementDay')::date)+1)
       into next_lo,next_hi from jsonb_array_elements(heads) h
       cross join lateral jsonb_array_elements(h->'adjustments') a
       where h->>'day' in (a->>'originalDay',a->>'replacementDay');
     exit when (lo,hi)=(next_lo,next_hi);
     if not private.attendance_v2_holiday_range_valid(next_lo,next_hi) then return null; end if;
     lo:=next_lo; hi:=next_hi;
   end loop;
   if (lo,hi)=(d,d+1) then return null; end if;
   calendar:=private.resolve_attendance_v2_holiday_calendar(b.organization_id,b.employer_id,b.office_id,b.staff_id,
     b.assignment_version,b.employment_version,lo,hi,mode_pin,private.attendance_v2_holiday_head_pin(heads));
 end if;
 return private.attendance_v2_classify_holiday_day(calendar,d);
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;
revoke all on function private.attendance_v2_classify_holiday_day(jsonb,date),
 private.attendance_v2_effective_holiday_day(private.attendance_v2_privilege_bindings,date,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_leave_facts(
 e private.attendance_v2_leave_entitlements,d date,mode_pin bigint,u text,from_min int,to_min int)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings; cal jsonb; sh jsonb; coverage integer;
  lo int:=0; hi int:=86400; charge int; person uuid; staff uuid;
begin
 b:=private.attendance_v2_leave_scope(e,d);
 if b.version is null or not exists(select from private.attendance_v2_office_controls
   where (organization_id,state_version,mode)=(e.organization_id,mode_pin,'formal')) then return null; end if;
 if u='hour' then
   if from_min is null or to_min is null or from_min<0 or to_min>1440 or to_min<=from_min or (to_min-from_min)%60<>0
     or e.hourly_available is null then return null; end if;
   lo:=from_min*60; hi:=to_min*60; charge:=to_min-from_min;
 elsif from_min is not null or to_min is not null then return null;
 elsif u='day' and e.full_day then charge:=e.day_minutes;
 elsif u in ('am','pm') and e.half_boundary is not null then
   if u='am' then hi:=e.half_boundary*60; else lo:=e.half_boundary*60; end if;
   charge:=e.day_minutes/2;
 else return null; end if;
 if private.attendance_v2_leave_conflict(b,d,lo,hi) is not false then return null; end if;
 cal:=private.attendance_v2_effective_holiday_day(b,d,mode_pin);
 if cal->>'scheduledHoliday' is distinct from 'false'
    or cal->>'statutoryHoliday' is distinct from 'false' then return null; end if;
 select s.person_id,a.legacy_staff_id into strict person,staff
   from private.attendance_v2_identity_revisions a join private.attendance_v2_identity_staff s
   on (s.employer_id,s.staff_id)=(a.employer_id,a.staff_id) where a.version=b.assignment_version;
 sh:=private.attendance_v2_complete_schedule_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
   person,b.assignment_version,b.employment_version,staff,d,d+1,mode_pin);
 if sh#>>'{days,0,kind}' is distinct from 'scheduled' then return null; end if;
 select sum(greatest(0,least((x->>'endSecond')::int,hi)-greatest((x->>'startSecond')::int,lo)))
   into coverage from jsonb_array_elements(sh#>'{days,0,intervals}') x;
 if coverage is null or coverage<=0 or (u='hour' and coverage<>hi-lo) then return null; end if;
 return jsonb_build_object('charge',charge,'scheduled',coverage,'paid',case when e.paid then coverage else 0 end,
    'schedule',sh#>'{days,0,version}','calendar',cal->'version');
end $$;

create or replace function private.attendance_v2_measure_work_agreement(r private.attendance_v2_work_agreements,
 today date,skip_plan date default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings;d date; spans int8multirange;
 rules jsonb; calendar jsonb; holiday boolean; elapsed int; worked int:=0; scheduled int:=0;
 regular int; weekly int; ot int:=0; holiday_seconds int:=0; past_ot int:=0; past_holiday int:=0;
 daily_cap int; weekly_cap int; week_start int;
 history boolean; missing_actual int:=0; missing_plan int:=0; complete boolean; target int;
 checked jsonb; actual_checks jsonb; held boolean; control boolean; actual_over boolean;
 previous_end bigint; rest int; run int:=0; longest int:=0; days_off int:=0; issues text[]:='{}'::text[];
begin
 if private.attendance_v2_work_agreement_current(r) is not true then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=r.binding_version;
 history:=r.opening_basis is not null and not exists(
   select from private.attendance_v2_dependency_receipts h where h.organization_id=r.organization_id
    and (h.employer_id=r.employer_id or h.employer_id is null) and (h.worker_id=r.worker_id or h.worker_id is null)
    and h.effect in ('time','mode') and h.captured_at>r.approved_at and h.effective_from<r.period_from
    and h.effective_until>least(r.annual_from,r.period_from-interval '6 months'));
 rules:=private.resolve_attendance_v2_ordinary_rule_version(r.organization_id,r.employer_id,b.office_id,r.worker_id,
   b.assignment_version,b.employment_version,r.period_from,r.period_until,r.mode_version);
 if rules->>'status'='resolved' and rules->>'regime'='ordinary' then
   daily_cap:=(rules->>'dailyLimitSeconds')::int; weekly_cap:=(rules->>'weeklyLimitSeconds')::int;
   week_start:=(rules->>'weekStartsOn')::int;
   if history then weekly:=r.week_regular;end if;
 end if;
 for d in select r.period_from+i from generate_series(0,r.period_until-r.period_from-1) i loop
   spans:=case when d=skip_plan and d>=today then '{}'::int8multirange
     else private.attendance_v2_limit_day(b,r.mode_version,d,today) end;
   if spans is null then
     if d<today then missing_actual:=missing_actual+1;else missing_plan:=missing_plan+1;end if;
     previous_end:=null;run:=0;weekly:=null;ot:=null;holiday_seconds:=null;
   else
     select coalesce(sum(upper(x)-lower(x)),0) into elapsed from unnest(spans) x;
     if d<today then worked:=worked+elapsed;else scheduled:=scheduled+elapsed;end if;
     if elapsed=0 then run:=0; days_off:=days_off+1;
     else
       run:=run+1;longest:=greatest(longest,run);
       if previous_end is not null then rest:=least(rest,lower(spans)-previous_end);end if;
       previous_end:=upper(spans);
     end if;
     if extract(dow from d)::int=week_start then weekly:=0;end if;
     calendar:=private.attendance_v2_effective_holiday_day(b,d,r.mode_version);
     holiday:=case when calendar->'ruleVersion'=rules->'ruleVersion'
       then (calendar->>'statutoryHoliday')::boolean end;
     if elapsed>0 then
       if holiday is null or daily_cap is null then ot:=null; holiday_seconds:=null;
       elsif holiday then holiday_seconds:=holiday_seconds+elapsed;
       elsif weekly is null then ot:=null;
       else
         -- D and U are disjoint. Never count holiday hours in either.
         regular:=least(elapsed,daily_cap);
         ot:=ot+(elapsed-regular)+greatest(0,weekly+regular-weekly_cap);
         weekly:=least(weekly+regular,weekly_cap);
       end if;
     end if;
   end if;
   if d<today then past_ot:=ot;past_holiday:=holiday_seconds;end if;
 end loop;
 complete:=missing_actual+missing_plan=0;
 if complete and r.target_seconds is not null then
   target:=case when (worked+scheduled)*100>=r.target_seconds*r.second_percent then r.second_percent
    when (worked+scheduled)*100>=r.target_seconds*r.first_percent then r.first_percent else 0 end;
 end if;
 checked:=private.attendance_v2_agreement_checks(r,ot,holiday_seconds,history);
 actual_checks:=private.attendance_v2_agreement_checks(r,past_ot,past_holiday,history);
 held:=exists(select from jsonb_each(checked) x where x.value='null');
 control:=exists(select from jsonb_each(checked) x where x.value='true');
 actual_over:=exists(select from jsonb_each(actual_checks) x where x.value='true');
 if rest<r.minimum_rest then issues:=array_append(issues,'rest');end if;
 if longest>r.maximum_run then issues:=array_append(issues,'run');end if;
 if complete and days_off<r.minimum_off then issues:=array_append(issues,'days');end if;
 return jsonb_build_object('from',r.period_from,'until',r.period_until-1,
   'actual',case when missing_actual=0 then worked end,'plan',case when missing_plan=0 then scheduled end,
   'target',r.target_seconds,'reached',target,'missing',missing_actual+missing_plan,
   'overtime',ot,'holiday',holiday_seconds,'checks',checked,'actualExceeded',actual_over,
   'risk',issues,'serious',control or actual_over or cardinality(issues)>0,
   'hold',control and r.hold_excess,'incomplete',held or not complete or checked='{}');
end $$;
