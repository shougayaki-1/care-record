-- #573 / #281 Q38–42. Independent checks for the *verification-only*
-- consumer. No client supplies days, a rate, a subtotal or an amount. Its
-- only input is the current authorized 422 projection. The web side also
-- compares these measures with the existing #283/#302 TypeScript kernels.
--
-- Current 393 adapters produce a single completely observed duty per day,
-- with adjacent work/break evidence in physical order. Do not extend that
-- contract to a cross-midnight duty, a gap, a planned break or a task that
-- interrupts a break without proving the new classification first.
create function private.attendance_v2_verify_payroll_seconds(p_frame jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  rules jsonb:=p_frame->'rule'; cal jsonb:=p_frame->'calendar';
  start_day date:=(p_frame->>'periodStart')::date; end_day date:=(p_frame->>'periodEndExclusive')::date;
  week_start integer:=(rules->>'weekStartsOn')::integer;
  week_limit integer:=(rules->>'weeklyLimitSeconds')::integer;
  month_start integer:=(rules->'monthlyOvertimePeriod'->>'startDay')::integer;
  first_day date; last_day date; work_day date; midnight bigint;
  actual jsonb; other_job jsonb; holiday jsonb; duty jsonb; part jsonb; adjustment jsonb;
  statutory boolean; current_month boolean; from_sec integer; to_sec integer; next_start integer;
  day_used integer; week_used integer:=0; month_used integer:=0;
  duration integer; eligible integer; extra integer; ot integer; at_night integer;
  worked integer:=0; daily integer:=0; additional integer:=0; night integer:=0;
  on_holiday integer:=0; over_sixty integer:=0; ot_night integer:=0; holiday_night integer:=0;
begin
  if not coalesce(start_day is not null and extract(day from start_day)=1
    and end_day=(start_day+interval '1 month')::date
    and rules->>'regime'='ordinary' and rules->'dailyLimitSeconds'='28800'::jsonb
    and week_start between 0 and 6 and week_limit in (144000,158400) and month_start between 1 and 28
    and rules->'nightWindow'='{"startSecond":79200,"endSecond":18000}'::jsonb
    and cal->>'state'='approved' and cal->'scope'->>'ruleRevision'=rules->>'ruleVersion'
    and jsonb_typeof(cal->'adjustments')='array',false) then return null; end if;
  -- Reconstruct the complete accrual window, independent of the display
  -- month. Weekly carry-in precedes the monthly threshold calculation.
  first_day:=case when month_start=1 then start_day else (start_day-interval '1 month')::date+month_start-1 end;
  last_day:=end_day+month_start-1;
  first_day:=first_day-((extract(dow from first_day)::integer-week_start+7)%7);
  last_day:=last_day+((week_start-extract(dow from last_day)::integer+7)%7);
  if not coalesce(last_day-first_day between 28 and 80
    and (p_frame->'window'->>'startSecond')::bigint=extract(epoch from first_day::timestamp at time zone 'Asia/Tokyo')::bigint
    and (p_frame->'window'->>'endSecond')::bigint=extract(epoch from last_day::timestamp at time zone 'Asia/Tokyo')::bigint
    and jsonb_array_length(p_frame->'actualDays')=last_day-first_day
    and jsonb_array_length(p_frame->'externalDays')=last_day-first_day
    and jsonb_array_length(cal->'days')=last_day-first_day,false) then return null; end if;

  for pos in 0..(last_day-first_day-1) loop
    work_day:=first_day+pos;
    midnight:=extract(epoch from work_day::timestamp at time zone 'Asia/Tokyo')::bigint;
    if pos%7=0 then week_used:=0; end if;
    if extract(day from work_day)=month_start then month_used:=0; end if;
    current_month:=work_day>=start_day and work_day<end_day;
    actual:=p_frame->'actualDays'->pos;
    other_job:=p_frame->'externalDays'->pos;
    holiday:=cal->'days'->pos;
    if actual->'workDate' is distinct from to_jsonb(work_day)
      or other_job->'workDate' is distinct from to_jsonb(work_day)
      or other_job->>'kind' is distinct from 'no-external-work'
      or holiday->'dateJst' is distinct from to_jsonb(work_day)
      or jsonb_typeof(holiday->'statutoryHoliday') is distinct from 'boolean'
    then return null; end if;
    statutory:=(holiday->>'statutoryHoliday')::boolean;
    -- The native calendar provider has already checked the original and
    -- replacement versions. A later compensatory rest never moves H.
    select a.v into adjustment from jsonb_array_elements(cal->'adjustments') a(v)
      where work_day::text in (a.v->>'originalDateJst',a.v->>'replacementDateJst');
    if found then
      if (select count(*) from jsonb_array_elements(cal->'adjustments') a(v)
          where work_day::text in (a.v->>'originalDateJst',a.v->>'replacementDateJst'))<>1
        or adjustment->>'verification' is distinct from 'trusted_adapter_verified'
        or adjustment->'scope' is distinct from cal->'scope'
        or not coalesce(adjustment->>'kind' in ('predesignated_substitute','retroactive_rest'),false)
        or not exists(
          select 1 from jsonb_array_elements(cal->'days') a(v), jsonb_array_elements(cal->'days') b(v)
          where a.v->'dateJst'=adjustment->'originalDateJst' and b.v->'dateJst'=adjustment->'replacementDateJst'
            and a.v->'dateJst'<>b.v->'dateJst' and a.v->'evidenceRef'=adjustment->'originalDayRef'
            and b.v->'evidenceRef'=adjustment->'replacementDayRef'
            and case when adjustment->>'kind'='predesignated_substitute' then
              a.v->'statutoryHoliday'='true'::jsonb and b.v->'statutoryHoliday'='false'::jsonb
              and b.v->'scheduledHoliday'='false'::jsonb
              and (adjustment->>'decidedAtEpochMicroseconds')::bigint<midnight*1000000
            else (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint<=(adjustment->>'decidedAtEpochMicroseconds')::bigint
              and case when a.v->'dateJst'=holiday->'dateJst'
                then (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint>midnight*1000000
                else (adjustment->>'originalDutyEndedAtEpochMicroseconds')::bigint<=midnight*1000000 end
            end)
      then return null; end if;
      if adjustment->>'kind'='predesignated_substitute' then statutory:=adjustment->'replacementDateJst'=holiday->'dateJst'; end if;
    end if;
    if actual->'explicitNonwork'='true'::jsonb then
      if not coalesce(actual->>'sourceKind' in ('confirmed-nonwork','visit-duty-nonwork')
        and actual->'duties'='[]'::jsonb and actual->'workedSeconds'='0'::jsonb,false) then return null; end if;
      continue;
    end if;
    if not coalesce(actual->'explicitNonwork'='false'::jsonb and actual->>'sourceKind' in ('manual','visit-duty')
      and jsonb_array_length(actual->'duties')=1,false) then return null; end if;
    duty:=actual->'duties'->0;
    if not coalesce(jsonb_array_length(duty->'evidence') between 1 and 128
      and duty->'evidence'->0->>'kind'='confirmed-attendance',false) then return null; end if;
    day_used:=0;
    next_start:=(duty->'span'->>'startSecond')::bigint-midnight;
    for part in select e.v from jsonb_array_elements(duty->'evidence') with ordinality e(v,i) order by e.i loop
      from_sec:=(part->>'startSecond')::bigint-midnight;
      to_sec:=(part->>'endSecond')::bigint-midnight;
      if not coalesce(from_sec=next_start and from_sec>=0 and to_sec>from_sec and to_sec<=86400
        and part->>'kind' in ('confirmed-attendance','confirmed-break'),false) then return null; end if;
      next_start:=to_sec;
      if part->>'kind'='confirmed-break' then continue; end if;
      duration:=to_sec-from_sec;
      at_night:=greatest(0,least(to_sec,18000)-from_sec)+greatest(0,to_sec-greatest(79200,from_sec));
      if current_month then worked:=worked+duration; night:=night+at_night; end if;
      if statutory then
        if current_month then
          on_holiday:=on_holiday+duration; holiday_night:=holiday_night+at_night;
        end if;
      else
        -- The tail past the day limit is excluded before adding the
        -- weekly tail. Holiday work consumes neither limit nor the 60 h.
        eligible:=least(duration,greatest(0,28800-day_used));
        extra:=greatest(0,eligible-greatest(0,week_limit-week_used));
        ot:=duration-eligible+extra;
        if current_month then
          daily:=daily+duration-eligible; additional:=additional+extra;
          over_sixty:=over_sixty+greatest(0,ot-greatest(0,216000-month_used));
          ot_night:=ot_night+greatest(0,least(to_sec,18000)-(to_sec-ot))+greatest(0,to_sec-greatest(79200,to_sec-ot));
        end if;
        week_used:=week_used+eligible; month_used:=month_used+ot;
      end if;
      day_used:=day_used+duration;
    end loop;
    if day_used<=0 or actual->'workedSeconds' is distinct from to_jsonb(day_used)
      or (duty->'span'->>'endSecond')::bigint is distinct from midnight+next_start then return null; end if;
  end loop;
  -- Zero is possible only after every covered day above passed its
  -- explicit non-work or positive, evidence-backed attendance checks.
  if p_frame->'sealedWorkedSeconds' is distinct from to_jsonb(worked) then return null; end if;
  return jsonb_build_object('workedSeconds',worked,'dailySeconds',daily,'additionalWeeklySeconds',additional,
    'over60Seconds',over_sixty,'holidaySeconds',on_holiday,'nightSeconds',night,
    'overtimeNightSeconds',ot_night,'holidayNightSeconds',holiday_night);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verify_payroll_seconds(jsonb)
  from public,anon,authenticated,service_role,mcp_import;

-- 401 verifies the complete inventory, statutory basis, eligibility,
-- classification and credit references before projecting these fields.
-- Units are 1/(3600*10000) yen. Do not round a category, a day or the
-- final gross. The current non-payment CSV supports integral yen only.
create function private.attendance_v2_verify_payroll_amount(p_frame jsonb,p_money jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  s jsonb; hourly bigint; base bigint; premiums bigint:=0; allowances bigint:=0; expenses bigint:=0;
  unit constant bigint:=36000000; categories constant text[]:=array['ordinary-overtime','over60','holiday','night'];
  legal constant integer[]:=array[2500,5000,3500,2500]; durations integer[];
  credits bigint[]:=array[0,0,0,0]::bigint[]; credit_index integer;
  item jsonb; rate jsonb; applied bigint; required bigint; proposed bigint; gross bigint;
  maximum bigint; chosen boolean; yen bigint; selected jsonb:='[]'::jsonb; breakdown jsonb:='[]'::jsonb;
begin
  if not coalesce(p_money->>'sourceKind'='internal' and p_money->>'roundingMode'='none'
    and p_money->>'sourceFamily' in ('legacy-manual','visit-included')
    and (p_money->>'sourceFamily'='visit-included')=exists(
      select 1 from jsonb_array_elements(p_frame->'actualDays') d(v)
      where d.v->>'workDate'>=p_frame->>'periodStart' and d.v->>'workDate'<p_frame->>'periodEndExclusive'
        and d.v->>'sourceKind' in ('visit-duty','visit-duty-nonwork'))
    and p_money->>'hourlyYen'~'^([1-9][0-9]{0,5}|1000000)$'
    and jsonb_array_length(p_money->'statutory')=4
    and jsonb_array_length(p_money->'allowances')+jsonb_array_length(p_money->'expenses')<=99,false)
  then return null; end if;
  s:=private.attendance_v2_verify_payroll_seconds(p_frame);
  if s is null then return null; end if;
  hourly:=(p_money->>'hourlyYen')::bigint;
  base:=hourly*(s->>'workedSeconds')::bigint*10000;
  durations:=array[(s->>'dailySeconds')::integer+(s->>'additionalWeeklySeconds')::integer-(s->>'over60Seconds')::integer,
    (s->>'over60Seconds')::integer,(s->>'holidaySeconds')::integer,(s->>'nightSeconds')::integer];
  for item in select a.v from jsonb_array_elements(p_money->'allowances') with ordinality a(v,i) order by a.i loop
    if not coalesce(item->>'amountYen'~'^(0|[1-9][0-9]{0,7}|100000000)$'
      and (item->'creditCategory'='null'::jsonb or item->>'creditCategory'=any(categories)),false)
    then return null; end if;
    yen:=(item->>'amountYen')::bigint;
    if item->>'stackingMode'='coexist' and item->'stackingGroup'='null'::jsonb then
      chosen:=true;
    elsif item->>'stackingMode'='max-fixed' and item->>'stackingGroup'~'^[a-f0-9]{64}$' then
      select max((a.v->>'amountYen')::bigint) into maximum from jsonb_array_elements(p_money->'allowances') a(v)
        where a.v->'stackingGroup'=item->'stackingGroup';
      if (select count(*) from jsonb_array_elements(p_money->'allowances') a(v)
          where a.v->'stackingGroup'=item->'stackingGroup' and (a.v->>'amountYen')::bigint=maximum)<>1 then return null; end if;
      chosen:=yen=maximum;
    else return null; end if;
    selected:=selected||to_jsonb(chosen);
    if not chosen then continue; end if;
    allowances:=allowances+yen;
    credit_index:=array_position(categories,item->>'creditCategory');
    if yen>0 and credit_index is not null then
      if credits[credit_index]>0 then return null; end if;
      credits[credit_index]:=yen*unit;
    end if;
  end loop;
  for item in select e.v from jsonb_array_elements(p_money->'expenses') e(v) loop
    if not coalesce(item->>'amountYen'~'^(0|[1-9][0-9]{0,7}|100000000)$',false) then return null; end if;
    expenses:=expenses+(item->>'amountYen')::bigint;
  end loop;
  for k in 1..4 loop
    rate:=p_money->'statutory'->(k-1);
    if not coalesce(rate->>'category'=categories[k] and rate->'requiredBps'=to_jsonb(legal[k])
      and rate->>'proposedBps'~'^(0|[1-9][0-9]{0,4}|100000)$',false) then return null; end if;
    required:=hourly*durations[k]*legal[k];
    proposed:=hourly*durations[k]*(rate->>'proposedBps')::bigint;
    applied:=greatest(0,required-proposed);
    if applied>credits[k] then return null; end if;
    premiums:=premiums+proposed;
    breakdown:=breakdown||jsonb_build_array(jsonb_build_object('requiredUnits',required::text,
      'proposedUnits',proposed::text,'creditedUnits',applied::text));
  end loop;
  gross:=base+premiums+allowances*unit;
  if gross%unit<>0 then return null; end if;
  return s||jsonb_build_object('version','ordinary-second-bps-v1','baseUnits',base::text,'statutory',breakdown,
    'selected',selected,'allowanceYen',allowances,'expenseYen',expenses,'grossYen',gross/unit);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verify_payroll_amount(jsonb,jsonb)
  from public,anon,authenticated,service_role,mcp_import;
