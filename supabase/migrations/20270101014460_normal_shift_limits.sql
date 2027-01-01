-- #281 / #300. The ordinary warning setting stays advisory. Only an
-- explicitly controlled overtime/combined limit can hold a published shift.
-- Preserve existing versions, grants, audit and request-id semantics.
alter table private.attendance_work_limits
 add column hold_excess boolean not null default false,
 add constraint work_limits_controlled_check
 check (not hold_excess or overtime_cap is not null or general_limits);

create or replace function public.read_attendance_work_settings(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare result jsonb;
begin
 perform private.attendance_actor(p_org);
 if private.attendance_can(p_org,null,'work_settings') is not true then
    raise exception 'work_denied' using errcode='42501'; end if;
 select jsonb_build_object('pin',private.attendance_settings_revision(p_org),
    'rules',coalesce((select jsonb_agg(jsonb_build_object('effectiveFrom',effective_from,'weekStart',week_start,
       'weeklyHours',weekly_hours,'premiumStart',premium_start,'holiday',holiday,'at',recorded_at)
       order by effective_from desc,recorded_at desc) from private.attendance_work_rules
       where organization_id=p_org),'[]'),
    'holidays',coalesce((select jsonb_agg(jsonb_build_object('workDate',h.work_date,'statutory',h.statutory,
       'reason',h.reason,'staffId',h.staff_id,'name',s.name,'kind',h.change_kind,'pairedDate',h.paired_date,
       'originalSide',h.original_side,'at',h.recorded_at) order by h.work_date desc,h.recorded_at desc)
       from private.attendance_work_holidays h left join public.staffs s on (s.organization_id,s.id)=(h.organization_id,h.staff_id)
       where h.organization_id=p_org),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.sort_order,s.name,s.id)
       from public.staffs s where s.organization_id=p_org and s.deleted_at is null and s.archived_at is null),'[]'),
    'limits',coalesce((select jsonb_agg(jsonb_build_object('name',s.name,'startsOn',l.period_from,
       'until',l.period_until,'target',l.target_seconds,'cap',l.overtime_cap,
       'rest',l.minimum_rest,'run',l.maximum_run,'off',l.minimum_off,'general',l.general_limits,'holdExcess',l.hold_excess,
       'staffId',s.id,'at',l.recorded_at)
       order by l.recorded_at desc) from private.attendance_work_limits l
       join public.staffs s on (s.organization_id,s.id)=(l.organization_id,l.staff_id)
       where l.organization_id=p_org),'[]'),
    'grants',coalesce((select jsonb_agg(jsonb_build_object('name',s.name,'label',g.label,'paid',g.paid,
       'startsOn',g.valid_from,'until',g.expires,'minutes',g.available_minutes,'at',g.recorded_at)
       order by g.recorded_at desc) from private.attendance_work_leave_grants g
       join public.staffs s on (s.organization_id,s.id)=(g.organization_id,g.staff_id)
       where g.organization_id=p_org),'[]')) into result;
 return result;
end $$;

create or replace function public.set_attendance_work_settings(p_org uuid,p_request uuid,p_pin text,p_command jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 k text:=p_command->>'kind'; d date:=(p_command->>'effectiveFrom')::date;
 staff uuid:=(p_command->>'staffId')::uuid; expiry date:=(p_command->>'until')::date;
 label_text text:=nullif(btrim(p_command->>'label'),'');
 request_hash text:=private.attendance_v2_month_close_hash(jsonb_build_array(p_pin,p_command));
 replay record; result_id uuid; response jsonb;
begin
 perform private.attendance_actor(p_org);
 if private.attendance_can(p_org,null,'work_settings') is not true then
   raise exception 'work_denied' using errcode='42501'; end if;
 if not coalesce(k in ('rule','holiday','holiday_pair','grant','limit') and isfinite(d) and p_request is not null,false) then
   raise exception 'invalid_settings' using errcode='22023'; end if;
 if k in ('holiday','holiday_pair') and staff is not null then
   if private.attendance_can(p_org,staff,'attendance') is not true then
     raise exception 'work_denied' using errcode='42501'; end if;
   perform private.attendance_lock_resources(p_org,staff,true);
 else
   perform pg_advisory_xact_lock(hashtextextended('attendance-rules:'||p_org::text,0));
 end if;
 select * into replay from (
    select rule_id id,request_pin from private.attendance_work_rules
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select holiday_id,request_pin from private.attendance_work_holidays
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select limit_id,request_pin from private.attendance_work_limits
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
    union all select grant_id,request_pin from private.attendance_work_leave_grants
      where (organization_id,actor_id,request_id)=(p_org,auth.uid(),p_request)
 ) recent;
 if found then
   if replay.request_pin<>request_hash then raise exception 'request_changed' using errcode='CR409'; end if;
   return jsonb_build_object('status','already','id',replay.id);
 end if;
 if private.attendance_settings_revision(p_org) is distinct from p_pin then return '{"status":"stale"}'::jsonb; end if;
 if k='rule' then
   if p_command->>'regime' is distinct from 'ordinary' then return '{"status":"held","reason":"rules"}'::jsonb; end if;
   insert into private.attendance_work_rules(organization_id,effective_from,week_start,weekly_hours,premium_start,
     holiday,actor_id,request_id,request_pin)
   values(p_org,d,(p_command->>'weekStart')::int,(p_command->>'weeklyHours')::int,(p_command->>'premiumStart')::int,
     (p_command->>'holiday')::int,auth.uid(),p_request,request_hash) returning rule_id into result_id;
 elsif k in ('holiday','holiday_pair') then
   response:=private.attendance_write_holidays(p_org,p_request,request_hash,p_command);
   if response->>'status'<>'applied' then return response; end if;
   result_id:=(response->>'id')::uuid;
 elsif k='limit' then
   if staff is null or private.attendance_can(p_org,staff,'attendance') is not true then
     raise exception 'work_denied' using errcode='42501'; end if;
   if (private.attendance_staff_scope(p_org,staff,d))->>'eligible' is distinct from 'true'
      or (private.attendance_staff_scope(p_org,staff,expiry-1))->>'eligible' is distinct from 'true' then
     return '{"status":"held","reason":"outside"}'::jsonb; end if;
   if exists(select from private.attendance_work_limits r where (r.organization_id,r.staff_id)=(p_org,staff)
     and (r.period_from,r.period_until)<>(d,expiry) and r.period_from<expiry and d<r.period_until) then
     return '{"status":"held","reason":"limit_overlap"}'::jsonb; end if;
   if (p_command ? 'holdExcess' and jsonb_typeof(p_command->'holdExcess') is distinct from 'boolean')
      or (p_command->'holdExcess'='true'::jsonb and p_command->>'cap' is null and p_command->'general' is distinct from 'true'::jsonb)
   then return '{"status":"held","reason":"limit_scope"}'::jsonb; end if;
   insert into private.attendance_work_limits(organization_id,staff_id,period_from,period_until,target_seconds,
      overtime_cap,minimum_rest,maximum_run,minimum_off,general_limits,hold_excess,actor_id,request_id,request_pin)
   values(p_org,staff,d,expiry,(p_command->>'target')::int,(p_command->>'cap')::int,
      (p_command->>'rest')::int,(p_command->>'run')::int,(p_command->>'off')::int,
      (p_command->>'general')::boolean,coalesce((p_command->>'holdExcess')::boolean,false),
      auth.uid(),p_request,request_hash) returning limit_id into result_id;
 else
   if staff is null or private.attendance_can(p_org,staff,'attendance') is not true then
      raise exception 'work_denied' using errcode='42501'; end if;
   if (private.attendance_staff_scope(p_org,staff,d))->>'eligible' is distinct from 'true' then
      return '{"status":"held","reason":"outside"}'::jsonb; end if;
   if exists(select from private.attendance_work_leave_grants g where (g.organization_id,g.staff_id,g.label)=(p_org,staff,label_text)
      and daterange(g.valid_from,g.expires,'[)') && daterange(d,expiry,'[)'))
      or exists(select from private.attendance_leave_lots(p_org,staff,d) g where g.label=label_text) then
      return '{"status":"held","reason":"leave_overlap"}'::jsonb; end if;
   insert into private.attendance_work_leave_grants(organization_id,staff_id,valid_from,expires,kind,label,paid,
      day_minutes,available_minutes,half_boundary,hourly_available,actor_id,request_id,request_pin)
   values(p_org,staff,d,expiry,p_command->>'type',label_text,(p_command->>'paid')::boolean,
      (p_command->>'dayMinutes')::int,(p_command->>'minutes')::int,(p_command->>'halfBoundary')::int,
      (p_command->>'hourly')::int,auth.uid(),p_request,request_hash)
   returning grant_id into result_id;
 end if;
 perform private.attendance_work_audit(p_org,'attendance.setting.'||k,'attendance_work_setting',result_id,p_request);
 return jsonb_build_object('status','applied','id',result_id);
end $$;

-- #300 signed agreements remain in force for their current recipient until
-- replaced by an ordinary period. Never treat a superseded version as current.
create function private.attendance_limit_policies(p_org uuid,p_staff uuid,p_start date,p_end date)
returns setof private.attendance_v2_work_agreements language sql volatile security invoker set search_path='' as $$
 with current_limits as materialized (
   select distinct on (period_from,period_until) a.* from private.attendance_work_limits a
   where (a.organization_id,a.staff_id)=(p_org,p_staff) and a.period_from<p_end and p_start<a.period_until
   order by period_from,period_until,recorded_at desc,limit_id desc
 )
 select (jsonb_populate_record(null::private.attendance_v2_work_agreements,to_jsonb(l))).* from current_limits l
 union all
 select h.* from private.attendance_v2_work_agreements h
 cross join lateral (select private.attendance_staff_scope(p_org,p_staff,h.period_from) sc) x
 where h.organization_id=p_org and h.period_from<p_end and p_start<h.period_until and h.active
   and (h.employer_id,h.worker_id)=((x.sc->>'employerId')::uuid,(x.sc->>'workerId')::uuid)
   and h.approved_at<=statement_timestamp()
   and not exists(select from private.attendance_v2_work_agreements n where n.agreement_id=h.agreement_id and n.version>h.version)
   and not exists(select from private.attendance_work_limits l where (l.organization_id,l.staff_id)=(p_org,p_staff)
                    and l.period_from<h.period_until and h.period_from<l.period_until)
$$;

-- Reconstruct only the affected worker/day. A single save can replace all
-- segments and their owners. Comparing intermediate rows would reject a
-- shortening, or double count the previous and replacement assignments.
create function private.attendance_prior_plan(p_org uuid,p_staff uuid,p_day date,p_change bigint)
returns int4multirange language sql volatile security invoker set search_path='' as $$
 with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi),
 changed as materialized (
   -- A flush using SET CONSTRAINTS can finish an earlier group of edits
   -- in the same transaction. Its final states already belong to the base.
   select distinct on (c.shift_id) c.shift_id,c.before_state as snap
   from private.attendance_shift_changes root
   join private.attendance_shift_changes c using(tx)
   left join private.attendance_shift_versions v on v.change_id=c.change_id
   where root.change_id=p_change and (v.finalized_at is null or v.finalized_at>=root.captured_at)
   order by c.shift_id,c.change_id desc
 ), states as (
   select snap from changed where snap->>'organizationId'=p_org::text
   union all
   select private.attendance_shift_state(s.id)
   from public.shifts s cross join bounds b
   where s.organization_id=p_org and s.deleted_at is null and s.status='published'
     and s.start_at<b.hi and s.end_at>b.lo and not exists(select from changed c where c.shift_id=s.id)
     and (exists(select from public.shift_staffs m where m.shift_id=s.id and m.staff_id=p_staff)
       or exists(select from public.shift_segments g join public.shift_segment_staffs u
           on u.segment_id=g.id where g.shift_id=s.id and u.staff_id=p_staff))
 ), assigned as (
   select (a->>'startAt')::timestamptz start_at, (a->>'endAt')::timestamptz end_at
   from states cross join lateral jsonb_array_elements(snap->'assignments') a
   where snap->>'status'='published' and snap->'deleted'='false'::jsonb and a->>'staffId'=p_staff::text
 )
 select coalesce(range_agg(int4range(extract(epoch from greatest(s.start_at,b.lo)-b.lo)::int,
   extract(epoch from least(s.end_at,b.hi)-b.lo)::int,'[)')),'{}'::int4multirange)
 from assigned s cross join bounds b where s.start_at<b.hi and s.end_at>b.lo and s.end_at>s.start_at
$$;

-- Both the warning and the write check use the same projections. Known
-- intervals form a lower bound. Unknown work, calendar and agreement inputs
-- are shown as incomplete, never filled in or used for payroll. Credits for
-- approved absences apply only to the schedule version they covered.
create function private.attendance_project_limits(r private.attendance_v2_work_agreements,
 p_staff uuid,p_today date,p_change bigint,p_facts jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d date; first_day date; f jsonb; rules jsonb; week_start int; week_cap int;
 work int4multirange; absence int4multirange; plans int4multirange; prior int4multirange;
 carry int4multirange; span int4multirange; original int4multirange; pending boolean;
 worked int:=0; planned int:=0; week int[]:=array[0,0]; overtime int[]:=array[0,0];
 holidays int[]:=array[0,0]; used int[]:=array[0,0]; checks jsonb; was jsonb;
 elapsed int; regular int; continued int; holiday boolean; first_side int:=case when p_change is null then 2 else 1 end;
 changed boolean:=false; incomplete boolean:=false; stop boolean:=false; warning boolean:=false; k text;
begin
 rules:=private.attendance_rule_at(r.organization_id,r.period_from,p_staff);
 week_start:=(rules->>'weekStart')::int;
 week_cap:=(rules->>'weeklyHours')::int*3600;
 first_day:=r.period_from-coalesce((extract(dow from r.period_from)::int-week_start+7)%7,0);
 for i in 0..(r.period_until-first_day-1) loop
   d:=first_day+i;
   if extract(dow from d)::int=week_start then week:=array[0,0];end if;
   f:=coalesce(p_facts->(d::text),private.attendance_day_input(r.organization_id,p_staff,d,false));
   if f->>'status'='excluded' then
     used:=array[0,0];
     if d>=r.period_from then incomplete:=true;end if;
     continue;
   end if;
   rules:=f->'rule';
   holiday:=(rules->>'statutory')::boolean;
   pending:=f->>'status'<>'ready' and coalesce(f->>'reason','') not in ('planned','unconfirmed');
   work:=case when f->>'status'='ready' then (f->>'worked')::int4multirange else '{}'::int4multirange end;
   carry:=work*(f->>'carried')::int4multirange;
   plans:='{}';prior:='{}';
   if d>=p_today then
     plans:=(f->>'planned')::int4multirange;
     if p_change is not null then
       prior:=private.attendance_prior_plan(r.organization_id,p_staff,d,p_change);
       changed:=changed or not (plans <@ prior);
     else prior:=plans; end if;
     if d>=r.period_from and isempty(plans) and f->>'status'<>'ready' then incomplete:=true;end if;
     original:=plans;
     absence:=(f->>'absence')::int4multirange;
     if not isempty(absence) then
       if private.attendance_duration(plans-absence)=(f->>'forecastSeconds')::integer then
          plans:=plans-absence;
       end if;
       if prior=original then prior:=plans;
       elsif not (absence && work) and not exists(
          select from private.attendance_live_events(r.organization_id,p_staff,d) a
           where a.kind='leave' and a.state='confirmed'
           and a.basis_pin is distinct from private.attendance_v2_month_close_hash(
             jsonb_build_array(r.organization_id,p_staff,d,prior::text,rules->'statutory'))
       ) then prior:=prior-absence;end if;
     end if;
   elsif f->>'status'<>'ready' then incomplete:=true;
   end if;
   if d>=r.period_from then
     worked:=worked+private.attendance_duration(work);
     planned:=planned+private.attendance_duration(plans-work);
   end if;
   if pending then incomplete:=true; end if;
   if holiday is null or week_cap is null or (rules->>'weekStart')::int is distinct from week_start
     or (rules->>'weeklyHours')::int*3600 is distinct from week_cap then
     incomplete:=true; used:=array[0,0]; continue;
   end if;
   -- Preserve the confirmed overnight duty's unused daily allowance.
   -- The ordinary daily and weekly overtime portions are disjoint.
   for side in first_side..2 loop
     span:=work+case when side=1 then prior else plans end;
     elapsed:=private.attendance_duration(span);
     continued:=private.attendance_duration(carry);
     if holiday then
       if d>=r.period_from then holidays[side]:=holidays[side]+elapsed; end if;
       used[side]:=0;
     else
       regular:=least(continued,greatest(0,28800-used[side]))+least(28800,elapsed-continued);
       if d>=r.period_from then
         overtime[side]:=overtime[side]+elapsed-regular+greatest(0,week[side]+regular-week_cap);
       end if;
       week[side]:=least(week_cap,week[side]+regular);
       used[side]:=least(28800,elapsed-continued);
     end if;
   end loop;
 end loop;
 checks:=private.attendance_limit_checks(r,p_staff,overtime[2],holidays[2]);
 warning:=exists(select from jsonb_each(checks) x where x.value='true');
 incomplete:=incomplete or exists(select from jsonb_each(checks) x where x.value='null');
 if warning and changed and r.hold_excess and p_change is not null then
   was:=private.attendance_limit_checks(r,p_staff,overtime[1],holidays[1]);
   for k in select key from jsonb_each(checks) x where x.value='true' loop
     if was->k is distinct from 'true'::jsonb
       or (k='combined' or k like 'average%') and overtime[2]+holidays[2]>overtime[1]+holidays[1]
       or k in ('monthly','annual','frequency','procedure') and overtime[2]>overtime[1]
     then stop:=true;exit;end if;
   end loop;
 end if;
 return jsonb_build_object('actual',worked,'planned',planned,'warning',warning,'incomplete',incomplete,'stop',stop);
end $$;


create or replace function private.attendance_limit_view(p_org uuid,p_staff uuid,p_start date,p_end date,p_employee boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
 facts jsonb; forecast jsonb; reached int; r private.attendance_v2_work_agreements; d date; fact jsonb; preview jsonb;
 result jsonb:='[]'::jsonb; checks jsonb; alerts text[]; last_day date;
 actual int; planned int; missing int; missing_plan int; off_count int; run_count int; longest int;
 gap int; prior_end int; first_start int; last_end int; incomplete boolean; over boolean;
begin
 for r in select * from private.attendance_limit_policies(p_org,p_staff,p_start,p_end)
 loop
   if p_employee and private.attendance_payee(p_org,p_staff,r.period_from,r.period_until) is distinct from auth.uid()
     then continue; end if;
   actual:=0; planned:=0; missing:=0; missing_plan:=0; off_count:=0; run_count:=0; longest:=0;
   gap:=null; prior_end:=null; alerts:='{}'::text[]; checks:='{}'::jsonb; incomplete:=false;
   facts:='{}'::jsonb;
   last_day:=least(r.period_until,today);
   for i in 0..(r.period_until-r.period_from-1) loop
     d:=r.period_from+i;
     fact:=private.attendance_day_input(p_org,p_staff,d,false);
     if r.period_until>today then
       facts:=jsonb_set(facts,array[d::text],fact-'sources'-'events'-'scope');
     end if;
     if d>=today then
       if coalesce((fact->>'plannedSeconds')::int,0)=0 and fact->>'status'<>'ready'
         then missing_plan:=missing_plan+1; end if;
       continue;
     end if;
     if fact->>'status'<>'ready' then
       missing:=missing+1; prior_end:=null; run_count:=0; continue;
     end if;
     if (fact->>'workedSeconds')::int=0 then
       off_count:=off_count+1; run_count:=0; continue;
     end if;
     actual:=actual+(fact->>'workedSeconds')::int;
     run_count:=run_count+1; longest:=greatest(longest,run_count);
     select min(lower(s)),max(upper(s)) into first_start,last_end from unnest((fact->>'worked')::int4multirange) s;
     if prior_end is not null and (fact->>'carried')='{}' then
       gap:=least(gap,i*86400+first_start-prior_end);
     end if;
     prior_end:=i*86400+last_end;
   end loop;
   if r.period_from<last_day and (r.overtime_cap is not null or r.general_limits or r.annual_cap is not null) then
      preview:=private.attendance_period_facts(p_org,p_staff,r.period_from,last_day,false,true);
      -- An unknown 60-hour premium split does not invalidate a proven
      -- minimum of overtime. Never suppress a known breach for that reason.
      if preview->>'status'='ready' or (preview->>'reason'='prior_month' and missing=0) then
        incomplete:=preview->>'status'='held';
        checks:=private.attendance_limit_checks(r,p_staff,(preview->>'dailySeconds')::int+
           (preview->>'additionalWeeklySeconds')::int,(preview->>'holidaySeconds')::int);
      else incomplete:=true; end if;
   end if;
   forecast:=null;
   if r.period_until>today then
     forecast:=private.attendance_project_limits(r,p_staff,today,null,facts);
     actual:=(forecast->>'actual')::integer;
     planned:=(forecast->>'planned')::integer;
     incomplete:=incomplete or (forecast->>'incomplete')::boolean;
     if forecast->'warning'='true'::jsonb and planned>0 then alerts:=array_append(alerts,'planned_cap'); end if;
   end if;
   reached:=case when (actual+planned)*100>=r.target_seconds*coalesce(r.second_percent,90)
                 then coalesce(r.second_percent,90)
               when (actual+planned)*100>=r.target_seconds*coalesce(r.first_percent,80)
                 then coalesce(r.first_percent,80) end;
   if actual>r.target_seconds then alerts:=array_append(alerts,'actual'); end if;
   if actual+planned>r.target_seconds and planned>0 then alerts:=array_append(alerts,'forecast'); end if;
   if gap<r.minimum_rest then alerts:=array_append(alerts,'rest'); end if;
   if longest>r.maximum_run then alerts:=array_append(alerts,'run'); end if;
   if last_day=r.period_until and missing=0 and off_count<r.minimum_off then alerts:=array_append(alerts,'off'); end if;
   select coalesce(bool_or(value='true'::jsonb),false),incomplete or coalesce(bool_or(value='null'::jsonb),false)
   into over,incomplete from jsonb_each(checks);
   if over then alerts:=array_append(alerts,'cap'); end if;
   result:=result||jsonb_build_array(jsonb_build_object('start',r.period_from,'end',r.period_until,
     'target',r.target_seconds,'reached',reached,'holdExcess',r.hold_excess,'cap',r.overtime_cap,'actual',actual,'planned',planned,'off',off_count,'run',longest,
     'rest',gap,'missing',missing,'missingPlan',missing_plan,'alerts',alerts,
     'incomplete',incomplete or missing>0 or missing_plan>0));
 end loop;
 return result;
end $$;

-- Compare the transaction's final publication with its original state.
-- Cancellations, unassignment, actual records and draft edits are never
-- refused. Staff/period locks serialize concurrent shifts for the same
-- worker and coordinate with changes in workplace rules and approved work.
create function private.attendance_enforce_shift_limit()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare
 snap jsonb; org uuid; person record; r private.attendance_v2_work_agreements;
 today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 snap:=private.attendance_shift_state(new.shift_id);
 if snap is null or snap=new.before_state or snap->>'status' is distinct from 'published'
    or snap->'deleted' is distinct from 'false'::jsonb then return new;end if;
 org:=(snap->>'organizationId')::uuid;
 if not exists(select from private.attendance_work_limits l where l.organization_id=org
     and l.period_until>today and l.hold_excess)
    and not exists(select from private.attendance_v2_work_agreements h where h.organization_id=org
     and h.period_until>today and h.active and h.hold_excess)
 then return new;end if;
 for person in
   select (a->>'staffId')::uuid staff,
     greatest(today,min(((a->>'startAt')::timestamptz at time zone 'Asia/Tokyo')::date)) starts,
     max((((a->>'endAt')::timestamptz-interval '1 microsecond') at time zone 'Asia/Tokyo')::date)+1 ends
   from jsonb_array_elements(snap->'assignments') a
   where (a->>'endAt')::timestamptz>today::timestamp at time zone 'Asia/Tokyo'
   group by 1 order by 1
 loop
   perform private.attendance_lock_period(org,person.staff);
   if private.attendance_enabled(org) is not true then return new;end if;
   for r in select * from private.attendance_limit_policies(org,person.staff,person.starts,person.ends)
     where hold_excess
   loop
     if private.attendance_project_limits(r,person.staff,today,new.change_id,null)->'stop'='true'::jsonb
     then raise exception 'shift_limit_exceeded' using errcode='CR300';end if;
   end loop;
 end loop;
 return new;
end $$;
revoke all on function private.attendance_limit_policies(uuid,uuid,date,date),
 private.attendance_prior_plan(uuid,uuid,date,bigint),
 private.attendance_project_limits(private.attendance_v2_work_agreements,uuid,date,bigint,jsonb),
 private.attendance_enforce_shift_limit() from public,anon,authenticated,service_role,mcp_import;
create constraint trigger attendance_shift_limit
 after update of queued on private.attendance_shift_changes deferrable initially deferred
 for each row when (new.queued and not old.queued) execute function private.attendance_enforce_shift_limit();
