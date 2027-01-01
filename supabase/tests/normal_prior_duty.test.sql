-- #281 / #293. A pending date can contain both a continuing duty and
-- work starting on that date. Compare the actual close with approval.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('28155000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 values(pg_temp.w(1),pg_temp.w(0),'authenticated','authenticated','uncertain-week-281@example.invalid','x',now(),now(),now());
insert into public.profiles(id,name) values(pg_temp.w(1),'Synthetic manager') on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.w(2),'Synthetic weekly comparison');
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.w(2),pg_temp.w(1),'owner');
insert into public.staffs(id,organization_id,user_id,name)
 values(pg_temp.w(3),pg_temp.w(2),pg_temp.w(1),'Synthetic manager'),(pg_temp.w(4),pg_temp.w(2),null,'Another employee');
insert into public.staffs(id,organization_id,name)
 select pg_temp.w(n),pg_temp.w(2),'Independent employee '||n from generate_series(5,9) n;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values('uncertain-week-281-hash','uncertain-week-281-session',pg_temp.w(1),now(),now()+interval '1 hour');

create function pg_temp.settings(cmd jsonb) returns text language sql as $$
 select public.set_attendance_work_settings(pg_temp.w(2),gen_random_uuid(),
   public.read_attendance_work_settings(pg_temp.w(2))->>'pin',cmd)->>'status'
$$;
create function pg_temp.staff(s int,d date,e date) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(2),d,e,false,pg_temp.w(s)::text)#>'{staff,0}'
$$;
create function pg_temp.period(s int,d date,e date) returns jsonb language sql as $$
 select pg_temp.staff(s,d,e)->'period'
$$;
create function pg_temp.seal(s int,d date,e date) returns jsonb language sql as $$
 select public.close_attendance_period(pg_temp.w(2),pg_temp.w(s),d,e,p->>'pin',gen_random_uuid(),
    coalesce(p#>>'{history,0,id}',''),'Confirmed the corrected evidence')
 from (select pg_temp.period(s,d,e) p) q
$$;
create function pg_temp.event(s int,d date,cmd jsonb) returns jsonb language sql as $$
 select public.record_attendance_event(pg_temp.w(2),pg_temp.w(s),d,gen_random_uuid(),
   pg_temp.staff(s,d,d+1)#>>'{days,0,pin}',false,cmd)
$$;
create function pg_temp.work(s int,d date,lo int,hi int) returns text language sql as $$
 select pg_temp.event(s,d,jsonb_build_object('verb','submit','kind','work','start',lo,'end',hi,
    'reason','Confirmed working interval'))->>'status'
$$;
create function pg_temp.overnight(s int,d date,a time default '22:00',b time default '02:00')
returns text language plpgsql as $$
declare ref uuid; pin text;
begin
 ref:=(public.save_internal_work_idempotent(pg_temp.w(2),pg_temp.w(s),gen_random_uuid(),
    'Overnight meeting','meeting',(d+a) at time zone 'Asia/Tokyo',
    (d+1+b) at time zone 'Asia/Tokyo',round(extract(epoch from (d+1+b)-(d+a))/3600,2),'Synthetic evidence')->>'id')::uuid;
 select x->>'pin' into strict pin from jsonb_array_elements(
   public.read_attendance_internal(pg_temp.w(2),d,d+1,pg_temp.w(s))) x where x->>'id'=ref::text;
 return public.review_attendance_internal(pg_temp.w(2),pg_temp.w(s),ref,gen_random_uuid(),pin,
   '{"verb":"approve"}')->>'status';
end $$;
create function pg_temp.pending(s int,d date,a time,b time) returns uuid language sql as $$
 select (public.save_internal_work_idempotent(pg_temp.w(2),pg_temp.w(s),gen_random_uuid(),
    'Daytime meeting','meeting',(d+a) at time zone 'Asia/Tokyo',
    (d+b) at time zone 'Asia/Tokyo',round(extract(epoch from b-a)/3600,2),'Synthetic evidence')->>'id')::uuid
$$;
create function pg_temp.review(s int,d date,ref uuid) returns text language sql as $$
 select public.review_attendance_internal(pg_temp.w(2),pg_temp.w(s),ref,gen_random_uuid(),x->>'pin',
   '{"verb":"approve"}')->>'status'
 from jsonb_array_elements(public.read_attendance_internal(pg_temp.w(2),d,d+1,pg_temp.w(s))) x
 where x->>'id'=ref::text
$$;
grant execute on function pg_temp.pending(int,date,time,time),pg_temp.review(int,date,uuid),pg_temp.w(int),pg_temp.settings(jsonb),pg_temp.staff(int,date,date),
 pg_temp.period(int,date,date),pg_temp.seal(int,date,date),pg_temp.event(int,date,jsonb),
 pg_temp.work(int,date,int,int),pg_temp.overnight(int,date,time,time) to authenticated;

select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_period_facts(uuid,uuid,date,date,boolean,boolean)','execute')
    or has_function_privilege(r,'private.attendance_preceding_from(date,jsonb)','execute')),
 'the private calculation and its planning boundary remain private');
select is(date '2026-03-31'-private.attendance_preceding_from('2026-03-31','{"premiumStart":1,"weekStart":0}'),38,
 'the earliest weekly predecessor fits in the existing recalculation window');

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.w(1),'role','authenticated',
 'session_id','uncertain-week-281-session')::text,true);

select public.set_attendance_staff(pg_temp.w(2),pg_temp.w(3),0,0,'2026-11-16',null,null,false,false,false,false);
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
 "weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}'),'applied','Monday week with Sunday statutory holiday');
select is(pg_temp.overnight(3,'2026-11-16','22:00','06:00'),'applied','approved Monday 22:00 to Tuesday 06:00');
select set_config('work.daytime',pg_temp.pending(3,'2026-11-17','10:00','18:00')::text,true);
select is(pg_temp.staff(3,'2026-11-17','2026-11-18')#>>'{days,0,reason}','pending','independent daytime work pending');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-11-18'+i,32400,61200)='applied'),3::bigint,'another 24 hours before cutoff');
select is(pg_temp.work(3,'2026-11-21',32400,46800),'applied','four hours on the first day of the next payroll period');
select is((select count(*) from generate_series(0,28) i where
 pg_temp.event(3,date '2026-11-22'+i,'{"verb":"submit","kind":"nonwork"}')->>'status'='applied'),29::bigint,
 'explicit non-work through the next cutoff');
select ok(pg_temp.period(3,'2026-11-21','2026-12-21') @>
 '{"status":"held","reason":"prior_week","checkDate":"2026-11-17"}'::jsonb,
 'the actual evidence date identifies the six incoming and eight possible fresh hours');
select is(pg_temp.seal(3,'2026-11-21','2026-12-21')->>'reason','prior_week','closing RPC also holds the uncertain week');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(2),pg_temp.w(3),'2026-11-21','2026-12-21')
 @> '{"status":"held","reason":"prior_week","closeId":null}'::jsonb,'uncertainty cannot reach payroll as zero overtime');
select is((select count(*) from private.attendance_period_closes where staff_id=pg_temp.w(3)),0::bigint,
 'no provisional close is written');
set local role authenticated;
select is(pg_temp.review(3,'2026-11-17',current_setting('work.daytime')::uuid),'applied','approving the independent daytime duty');
select ok(pg_temp.period(3,'2026-11-21','2026-12-21') @>
 '{"status":"ready","additionalWeeklySeconds":14400,"overtimeSeconds":14400}'::jsonb,
 '2 + 14 + 24 hours by Friday put all four hours on Saturday in weekly overtime');
select is(pg_temp.seal(3,'2026-11-21','2026-12-21')->>'status','applied','new payroll period can close immediately');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(2),pg_temp.w(3),'2026-11-21','2026-12-21')
 @> '{"status":"ready","additionalWeeklySeconds":14400,"overtimeSeconds":14400}'::jsonb,'payroll gets the same recorded result');
set local role authenticated;

-- No guessed continuation. A two-hour incoming interval reaches exactly
-- 40, although six hours remain in the daily allowance.
select is(pg_temp.overnight(4,'2026-11-16','22:00','02:00'),'applied','two approved hours in each date');
select set_config('work.other',pg_temp.pending(4,'2026-11-17','10:00','18:00')::text,true);
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(4,date '2026-11-18'+i,32400,61200)='applied'),3::bigint,'24 ordinary hours for the second employee');
select is(pg_temp.work(4,'2026-11-21',32400,46800),'applied','second employee also worked four hours');
select is(pg_temp.seal(4,'2026-11-21','2026-11-22')->>'status','applied','40 hours at most, no hold for this employee');
select is(pg_temp.work(4,'2026-11-21',46800,46801),'applied','one further second could now be premium');
select is(pg_temp.period(4,'2026-11-21','2026-11-22')->>'reason','prior_week','the extra second needs the pending decision');

-- An unknown Monday has already reserved all eight hours of its
-- allowance, including any continuation into Tuesday.
select is(pg_temp.overnight(5,'2026-11-16','22:00','06:00'),'applied','another approved night');
select set_config('work.first',pg_temp.pending(5,'2026-11-16','10:00','18:00')::text,true);
select set_config('work.second',pg_temp.pending(5,'2026-11-17','10:00','18:00')::text,true);
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(5,date '2026-11-18'+i,32400,61200)='applied'),3::bigint,'three more confirmed days');
select is(pg_temp.seal(5,'2026-11-20','2026-11-21')->>'status','applied','the two pending dates cannot contribute more than 16');
select is(pg_temp.review(5,'2026-11-17',current_setting('work.second')::uuid),'applied','Tuesday confirmed before Monday');
select is(pg_temp.period(5,'2026-11-20','2026-11-21')->>'status','ready','a known incoming period is not counted twice either');

-- The preceding Sunday is a statutory holiday. Its pending state
-- reserves no ordinary hours in either week. Monday has a new allowance.
select is(pg_temp.overnight(6,'2026-11-15','22:00','06:00'),'applied','holiday duty across the weekly boundary');
select set_config('work.sunday',pg_temp.pending(6,'2026-11-15','10:00','18:00')::text,true);
select is(pg_temp.work(6,'2026-11-16',36000,64800),'applied','independent Monday duty confirmed');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(6,date '2026-11-17'+i,32400,61200)='applied'),3::bigint,'24 more hours from Tuesday to Thursday');
select is(pg_temp.work(6,'2026-11-20',32400,46800),'applied','four Friday hours');
select ok(pg_temp.period(6,'2026-11-20','2026-11-21') @>
 '{"status":"held","reason":"prior_week","checkDate":"2026-11-15"}'::jsonb,
 'when the previous evidence itself is unsettled the calendar candidate can still reach 42');
select is(pg_temp.review(6,'2026-11-15',current_setting('work.sunday')::uuid),'applied','Sunday approved without using ordinary hours');
select is(pg_temp.seal(6,'2026-11-20','2026-11-21')->>'reason','week_boundary',
 '42 calendar hours and 36 by start week remain disputed after approval');
-- A small addition cannot fill the entire fresh allowance. The approved
-- six hours and the pending hour together fit in an ordinary day.
select is(pg_temp.overnight(7,'2026-11-16','22:00','06:00'),'applied','six incoming hours beside a small request');
select set_config('work.short',pg_temp.pending(7,'2026-11-17','10:00','11:00')::text,true);
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(7,date '2026-11-18'+i,32400,61200)='applied'),3::bigint,'three further weekdays confirmed');
select is(pg_temp.work(7,'2026-11-21',32400,46800),'applied','four hours before sign-off');
select is(pg_temp.seal(7,'2026-11-21','2026-11-22')->>'status','applied','no second eight-hour estimate for one pending hour');

-- The first day has already used its ordinary allowance. Its continuing
-- hours are daily overtime so none can be charged toward weekly overtime.
select is(pg_temp.overnight(8,'2026-11-16','16:00','06:00'),'applied','eight hours already worked by midnight');
select set_config('work.exhausted',pg_temp.pending(8,'2026-11-17','10:00','18:00')::text,true);
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(8,date '2026-11-18'+i,32400,61200)='applied'),3::bigint,'another 24 hours for a different staff member');
select is(pg_temp.seal(8,'2026-11-20','2026-11-21')->>'status','applied','no extra allowance when none remains');

-- An unapproved original spanning the end of a statutory holiday can
-- change the calendar week even without any approved incoming interval.
select set_config('work.unapproved',(public.save_internal_work_idempotent(pg_temp.w(2),pg_temp.w(9),gen_random_uuid(),
 'Night meeting','meeting','2026-11-15 22:00+09','2026-11-16 06:00+09',8,'Synthetic evidence')->>'id'),true);
select is(pg_temp.work(9,'2026-11-16',36000,64800),'applied','daytime before the overnight record is approved');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(9,date '2026-11-17'+i,32400,61200)='applied'),3::bigint,'another 24 hours for the overnight case');
select is(pg_temp.work(9,'2026-11-20',32400,46800),'applied','a Friday affected by the pending original');
select is(pg_temp.seal(9,'2026-11-20','2026-11-21')->>'reason','prior_week','pending original can change the ordinary week');
select is(pg_temp.review(9,'2026-11-15',current_setting('work.unapproved')::uuid),'applied','approve the pending overnight duty');
select is(pg_temp.period(9,'2026-11-20','2026-11-21')->>'reason','week_boundary','the two weekly candidates now disagree');

-- The employee supplies a linked, pending continuation rather than
-- entering another original. Approval changes only that staff member.
select public.set_attendance_office(pg_temp.w(2),0,true,true,true);
select is(pg_temp.work(3,'2026-12-21',79200,86400),'applied','Monday ends exactly at midnight');
select is(pg_temp.work(3,'2026-12-22',36000,64800),'applied','a separate daytime duty is already confirmed');
select is((select public.record_attendance_event(pg_temp.w(2),pg_temp.w(3),'2026-12-22',gen_random_uuid(),d->>'pin',true,
  jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
    'reason','Joined duty','continuityPin',d->>'previousDutyPin'))->>'state'
  from (select public.read_attendance_work(pg_temp.w(2),'2026-12-22','2026-12-23',true,pg_temp.w(3)::text)
     #>'{staff,0,days,0}' d) q),'pending','employee submits six hours of manual continuation');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-12-23'+i,32400,61200)='applied'),3::bigint,'24 hours before Saturday');
select is(pg_temp.work(3,'2026-12-26',32400,46800),'applied','four hours affected by the manual request');
select is(pg_temp.seal(3,'2026-12-26','2026-12-27')->>'reason','prior_week','pending continuation also prevents the early close');
select is(pg_temp.event(3,'2026-12-22',jsonb_build_object('verb','approve','eventId',
 pg_temp.staff(3,'2026-12-22','2026-12-23')#>>'{days,0,pending,0}'))->>'state','confirmed','manual continuation approved');
select is(pg_temp.period(3,'2026-12-26','2026-12-27')->>'additionalWeeklySeconds','14400','the same four hours of weekly overtime apply');
select * from finish();
rollback;
