-- #281 / #293. An unresolved date can contain two ordinary allowances:
-- the remainder of a duty from the preceding date and a new duty. Bound
-- them separately when deciding whether a later payroll period can close.
-- Retain the existing private invoker signature and ACL.
create or replace function private.attendance_period_facts(p_org uuid,p_staff uuid,p_start date,p_end date,p_collect boolean,
 p_local boolean default false)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 rule jsonb:=private.attendance_rule_at(p_org,p_start,p_staff);
 subject jsonb:=private.attendance_staff_scope(p_org,p_staff,p_start);
 week_start int:=(rule->>'weekStart')::int; month_start int:=(rule->>'premiumStart')::int;
 week_limit int:=(rule->>'weeklyHours')::int*3600;
 since_day date; month_day date; d date; x jsonb; day_rules jsonb; evidence jsonb:='[]'::jsonb;
 days jsonb:='[]'::jsonb; preceding jsonb:='[]'::jsonb; issue text; trouble date; missing_week date; missing_month date;
 week_used int:=0; month_used int:=0; week_max int:=0; month_max int:=0;
 -- The start-week candidate excludes a duty carried in from the old
 -- week. Keep its old bucket for the continuing intervals, including
 -- disjoint spans on either side of a confirmed rest.
 started_used int:=0; started_max int:=0; old_used int; old_max int; old_limit int;
 started_month int:=0; started_month_max int:=0;
 boundary date; old_missing date; started_missing date; premium_boundary date; premium_from date;
 crossed boolean; started_extra int; started_extra_max int; started_ot int; started_ot_max int;
 day_used int; previous_used int; prior_ok boolean:=false; duration int; eligible int;
 unresolved boolean; reserved int:=0; missing_day date;
 carry_max int; fresh_max int; possible int4multirange; fresh int4multirange; month_room int;
 span record; t int; u int; carry int4multirange; spans int4multirange;
 extra int; max_extra int; ot int; ot_max int; night_time int; holiday boolean;
 night int; daily int; weekly int; excess int; on_holiday int; night_ot int; night_holiday int;
 total_work int:=0; total_night int:=0; total_daily int:=0; total_week int:=0;
 total_excess int:=0; total_holiday int:=0; total_paid int:=0; totals jsonb; dependency_from date; week_origin date;
begin
 if not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 62,false) then
   return jsonb_build_object('status','held','reason','range','days','[]'::jsonb);
 end if;
 if rule is null then
    issue:='rules'; trouble:=p_start; since_day:=p_start;
 else
    month_day:=private.attendance_premium_month(p_start,rule);
    since_day:=private.attendance_preceding_from(p_start,rule);
    -- Do not invalidate a seal for a change in the older week if no
    -- carried interval there can influence this premium month.
    premium_from:=month_day-((extract(dow from month_day)::int-week_start+7)%7)-1;
 end if;
 for i in 0..(p_end-since_day-1) loop
   d:=since_day+i;
   if extract(day from d)::int=month_start then
     month_used:=0; month_max:=0; missing_month:=null;
     started_month:=0; started_month_max:=0; premium_boundary:=null;
   end if;
   if p_local then
     x:=private.attendance_day_input(p_org,p_staff,d,false);
   elsif d<p_start and subject->>'assignmentVersion' is not null then
     x:=private.attendance_preceding_day((subject->>'employerId')::uuid,(subject->>'workerId')::uuid,d);
   else
     x:=private.attendance_employer_day(p_org,p_staff,d);
     if x->>'status'='ready' and (subject->>'assignmentVersion' is not null or x#>>'{scope,assignmentVersion}' is not null)
       and (x#>>'{scope,employerId}',x#>>'{scope,workerId}') is distinct from (subject->>'employerId',subject->>'workerId') then
       x:=x||'{"status":"held","reason":"employer_conflict"}'::jsonb;
     end if;
   end if;
   if p_collect and d>=p_start then
     -- Use precisely the local fact from which this aggregate was built.
     -- In particular, a later remand cannot enter an already computed seal.
     evidence:=evidence||jsonb_build_array(coalesce(x->'localEvidence',x));
   end if;
   day_rules:=x->'rule';
   holiday:=(day_rules->>'statutory')::boolean;
   if extract(dow from d)::int=week_start then
     if boundary is null then
       boundary:=d; old_limit:=week_limit; old_used:=started_used; old_max:=started_max; old_missing:=missing_week;
     end if;
     started_used:=0; started_max:=0;
     week_used:=0; week_max:=0; missing_week:=null; reserved:=0;
     -- A new ordinary cap can take effect at a clear week boundary,
     -- including a nonworking first day. Never reinterpret a partial week.
     if (day_rules->>'weekStart')::int=week_start and (day_rules->>'premiumStart')::int=month_start then
       week_limit:=(day_rules->>'weeklyHours')::int*3600;
     end if;
   end if;
   if d<p_start then
     preceding:=preceding||jsonb_build_array(jsonb_build_array(d,x->>'pin'));
     if x->>'status'='excluded' then
       prior_ok:=false; previous_used:=null; boundary:=null; reserved:=0; missing_day:=d; continue;
     end if;
   end if;
   unresolved:=x->>'status' is distinct from 'ready' or
       ((x->>'workedSeconds')::int>0 and (holiday is null
          or (day_rules->>'weeklyHours')::int*3600 is distinct from week_limit
          or (day_rules->>'weekStart')::int is distinct from week_start
          or (day_rules->>'premiumStart')::int is distinct from month_start));
   carry:=coalesce((x->>'carried')::int4multirange,'{}'::int4multirange);
   spans:=coalesce((x->>'worked')::int4multirange,'{}'::int4multirange);
   if d<p_start and (unresolved or (not prior_ok and not isempty(carry))) then
     if unresolved then missing_day:=d; end if;
     if holiday is not true then
       -- Do not charge a duty twice. Its daily allowance can have been
       -- spent, or already reserved in this week's upper bound.
       carry_max:=greatest(0,28800-coalesce(previous_used,reserved));
       fresh:=spans-carry;
       fresh_max:=case when unresolved then 28800 else least(28800,private.attendance_duration(fresh)) end;
       if carry_max>0 and (not unresolved or
          (x->'sources' is not null and x->>'reason' is distinct from 'employer_conflict')) then
         -- Pending overnight originals and explicit continuation requests
         -- can extend a known duty. A private cross-office projection may
         -- omit local details: retain the remaining allowance in that case.
         possible:=carry;
         if unresolved then
           if x->'sources'<>'[]'::jsonb then
             select possible+coalesce(range_agg(slice) filter(where continued),'{}'::int4multirange),
               fresh+coalesce(range_agg(slice) filter(where not continued),'{}'::int4multirange)
             into possible,fresh from (
               select (r->>'continued')::boolean continued,case when (r->>'ends')::int>(r->>'starts')::int
                 then int4range((r->>'starts')::int,(r->>'ends')::int,'[)') else int4range(0,86400,'[)') end slice
               from jsonb_array_elements(x->'sources') r where r->>'state' in ('pending','conflict')
             ) pending;
           end if;
           if x->'events'<>'[]'::jsonb then
             select possible+coalesce(range_agg(credited) filter(where continued),'{}'::int4multirange),
               fresh+coalesce(range_agg(credited) filter(where not continued),'{}'::int4multirange)
             into possible,fresh from (
               select e.credited,e.continuity_pin is not null or e.cross_midnight continued
               from private.attendance_live_events(p_org,p_staff,d) e where e.kind='work' and e.state='pending'
             ) pending;
           end if;
         end if;
         carry_max:=least(carry_max,private.attendance_duration(possible));
         if unresolved and x->>'reason'='pending' then
           -- Preserve the ordinary bound for an open date, but a small
           -- pending addition need not reserve a second full allowance.
           fresh_max:=greatest(28800-carry_max,least(28800,private.attendance_duration(fresh-carry)));
         end if;
       end if;
       week_max:=week_max+fresh_max+carry_max;
       -- At the week boundary only the calendar candidate gets the
       -- incoming balance. Its start-week counterpart belongs to last week.
       started_max:=started_max+fresh_max+case when boundary is null then carry_max else 0 end;
       month_room:=case when unresolved then 86400 else private.attendance_duration(spans) end;
       month_max:=month_max+month_room; started_month_max:=started_month_max+month_room;
       missing_week:=coalesce(missing_week,missing_day,d-1);
       missing_month:=coalesce(missing_month,missing_day,d-1);
     end if;
     -- A separate, confirmed start on this date gives the next duty a
     -- known balance even when the incoming one is still unresolved.
     prior_ok:=not unresolved and spans<>carry;
     previous_used:=case when prior_ok then case when holiday then 0 else fresh_max end end;
     reserved:=case when holiday is true or prior_ok then 0 when unresolved then fresh_max
        else reserved+carry_max end;
     if unresolved or spans<>carry then boundary:=null; end if;
     continue;
   end if;
   if unresolved then
     if issue is null then issue:=coalesce(x->>'reason','rules'); trouble:=d; end if;
     days:=days||jsonb_build_array(jsonb_build_object('workDate',d,'pin',x->>'pin','workedSeconds',null));
     continue;
   end if;
   night:=0; daily:=0; weekly:=0; excess:=0; on_holiday:=0; night_ot:=0; night_holiday:=0;
   day_used:=0; reserved:=0;
   if not isempty(carry) and not prior_ok and issue is null then issue:='continuation'; trouble:=d-1; end if;
   for span in
      select s,true from_previous from unnest(carry) s
      union all select s,false from unnest(spans-carry) s order by 1
   loop
      t:=lower(span.s); u:=upper(span.s); duration:=u-t;
      night_time:=greatest(0,least(u,18000)-t)+greatest(0,u-greatest(t,79200));
      night:=night+night_time;
      if holiday then
        on_holiday:=on_holiday+duration; night_holiday:=night_holiday+night_time;
      else
        eligible:=least(duration,greatest(0,28800-case when span.from_previous then previous_used else day_used end));
        extra:=greatest(0,eligible-greatest(0,week_limit-week_used));
        max_extra:=greatest(0,eligible-greatest(0,week_limit-week_max));
        ot:=duration-eligible+extra; ot_max:=duration-eligible+max_extra;
        -- Both candidates use the same daily tail. Comparing each
        -- eligible span's weekly tail therefore compares the exact
        -- intervals, even when the totals would happen to match.
        crossed:=span.from_previous and boundary is not null;
        if crossed then
          started_extra:=greatest(0,eligible-greatest(0,old_limit-old_used));
          started_extra_max:=greatest(0,eligible-greatest(0,old_limit-old_max));
          started_missing:=old_missing;
          old_used:=old_used+eligible; old_max:=old_max+eligible;
          if eligible>0 and d>=p_start then
            dependency_from:=least(dependency_from,boundary-7);
          elsif eligible>0 and d>=month_day then
            premium_from:=least(premium_from,boundary-7);
          end if;
        else
          started_extra:=greatest(0,eligible-greatest(0,week_limit-started_used));
          started_extra_max:=greatest(0,eligible-greatest(0,week_limit-started_max));
          started_missing:=missing_week;
          started_used:=started_used+eligible; started_max:=started_max+eligible;
        end if;
        started_ot:=duration-eligible+started_extra;
        started_ot_max:=duration-eligible+started_extra_max;
        if d>=p_start and issue is null then
          if max_extra<>extra or started_extra_max<>started_extra then
            issue:='prior_week'; trouble:=case when max_extra<>extra then missing_week else started_missing end;
          elsif started_extra<>extra then
            issue:='week_boundary'; trouble:=d;
          elsif greatest(0,ot-greatest(0,216000-month_used))<>greatest(0,ot_max-greatest(0,216000-month_max))
             or greatest(0,started_ot-greatest(0,216000-started_month))<>
                greatest(0,started_ot_max-greatest(0,216000-started_month_max)) then
            issue:='prior_month'; trouble:=coalesce(missing_month,missing_week,started_missing);
          elsif greatest(0,ot-greatest(0,216000-month_used))<>greatest(0,started_ot-greatest(0,216000-started_month)) then
            issue:='week_boundary'; trouble:=coalesce(premium_boundary,d);
          end if;
        end if;
        if d<p_start then
          if max_extra<>extra or started_extra_max<>started_extra then
            missing_month:=coalesce(missing_month,case when max_extra<>extra then missing_week else started_missing end);
          end if;
          if started_extra<>extra then premium_boundary:=coalesce(premium_boundary,d); end if;
        end if;
        started_month:=started_month+started_ot; started_month_max:=started_month_max+started_ot_max;
        daily:=daily+duration-eligible; weekly:=weekly+extra;
        excess:=excess+greatest(0,ot-greatest(0,216000-month_used));
        night_ot:=night_ot+greatest(0,least(u,18000)-(u-ot))+greatest(0,u-greatest(79200,u-ot));
        week_used:=week_used+eligible; week_max:=week_max+eligible;
        month_used:=month_used+ot; month_max:=month_max+ot_max;
        -- Statutory holiday work is timed and paid separately. Like
        -- the existing duty kernel, exclude it from the ordinary daily
        -- allowance too, even when the duty continues into a workday.
        if span.from_previous then previous_used:=previous_used+duration;
        else day_used:=day_used+duration; end if;
      end if;
   end loop;
   if isempty(carry) or spans<>carry then
     previous_used:=day_used; boundary:=null;
   end if;
   prior_ok:=true;
   if d>=p_start then
      -- Capture only predecessors that can affect this period. A first
      -- partial week does not by itself depend on the whole premium month.
      week_origin:=d-((extract(dow from d)::int-week_start+7)%7);
      if d=p_start and not isempty(carry) then dependency_from:=least(dependency_from,d-1); end if;
      if not holiday and not isempty(spans) and week_origin<p_start then
         dependency_from:=least(dependency_from,week_origin);
      end if;
      if daily+weekly>0 and month_day<p_start and d<(month_day+interval '1 month')::date then
         dependency_from:=least(dependency_from,premium_from);
      end if;
      total_work:=total_work+(x->>'workedSeconds')::integer;
      total_night:=total_night+night; total_daily:=total_daily+daily;
      total_week:=total_week+weekly; total_excess:=total_excess+excess;
      total_holiday:=total_holiday+on_holiday; total_paid:=total_paid+(x->>'paidLeaveSeconds')::integer;
      days:=days||jsonb_build_array(jsonb_build_object('workDate',d,'pin',x->>'pin',
        'workedSeconds',x->'workedSeconds','visitCount',x->'visitCount','dutyStartDay',not isempty(spans-carry),
        'visitSeconds',x->'visitSeconds','internalSeconds',x->'internalSeconds',
        'supplementSeconds',x->'supplementSeconds','paidLeaveSeconds',x->'paidLeaveSeconds',
        'plannedSeconds',x->'plannedSeconds','overtimeSeconds',daily+weekly-excess,'over60Seconds',excess,
        'additionalWeeklySeconds',weekly,'dailySeconds',daily,'nightSeconds',night,
        'holidaySeconds',on_holiday,'overtimeNightSeconds',night_ot,'holidayNightSeconds',night_holiday));
   end if;
 end loop;
 if issue is null and p_end>(statement_timestamp() at time zone 'Asia/Tokyo')::date then
    issue:='future'; trouble:=p_end-1;
 end if;
 totals:=jsonb_build_object('status',case when issue is null then 'ready' else 'held' end,
   'reason',issue,'checkDate',trouble,'days',days,'workedSeconds',case when issue is null then total_work end,
   'overtimeSeconds',total_daily+total_week-total_excess,'over60Seconds',total_excess,
   'additionalWeeklySeconds',total_week,'dailySeconds',total_daily,'nightSeconds',total_night,
   'holidaySeconds',total_holiday,'paidLeaveSeconds',total_paid);
 if issue='week_boundary' then
   totals:=totals||'{"overtimeSeconds":null,"additionalWeeklySeconds":null,"over60Seconds":null}'::jsonb;
 end if;
 return totals||case when p_collect then jsonb_build_object('evidence',evidence) else '{}'::jsonb end
   ||jsonb_build_object('pin',private.attendance_v2_month_close_hash(
    jsonb_build_array(p_org,p_staff,p_start,p_end,totals,
      (select jsonb_agg(slot order by slot->>0) from jsonb_array_elements(preceding) slot
        where (slot->>0)::date>=dependency_from))));
end $$;
