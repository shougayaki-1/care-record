-- #281 / #293: real roster, work settings, approved overnight originals,
-- adjustments, ordinary clock-time inputs and immutable period seals.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('29300000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 values(pg_temp.w(1),pg_temp.w(0),'authenticated','authenticated','week-293@example.invalid','x',now(),now(),now());
insert into public.profiles(id,name) values(pg_temp.w(1),'Synthetic manager') on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.w(2),'Synthetic weekly comparison');
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.w(2),pg_temp.w(1),'owner');
insert into public.staffs(id,organization_id,user_id,name)
 values(pg_temp.w(3),pg_temp.w(2),pg_temp.w(1),'Synthetic manager'),(pg_temp.w(4),pg_temp.w(2),null,'Another employee');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values('week-293-hash','week-293-session',pg_temp.w(1),now(),now()+interval '1 hour');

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
grant execute on function pg_temp.w(int),pg_temp.settings(jsonb),pg_temp.staff(int,date,date),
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
 'session_id','week-293-session')::text,true);
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
 "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}'),'applied','Sunday week, 40 hours');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-08-09','staffId',pg_temp.w(3),
 'statutory',false,'reason','Ordinary Sunday')),'applied','working Sunday');
select is((select count(*) from generate_series(1,2) i where
 pg_temp.event(3,date '2026-07-31'+i,'{"verb":"submit","kind":"nonwork"}')->>'status'='applied'),2::bigint,
 'explicit non-work through Sunday');
select is((select count(*) from generate_series(0,4) i
 where pg_temp.work(3,date '2026-08-03'+i,32400,61200)='applied'),5::bigint,'five eight-hour shifts');
select is(pg_temp.overnight(3,'2026-08-08'),'applied','Saturday 22:00 to Sunday 02:00 approved once');
select is(pg_temp.period(3,'2026-08-02','2026-08-09')->>'additionalWeeklySeconds','7200',
 'the completed Saturday is independent of the next cutoff');
select is(pg_temp.seal(3,'2026-08-02','2026-08-09')->>'status','applied','earlier period can close');
select is(pg_temp.staff(3,'2026-08-09','2026-08-10')#>>'{days,0,workedSeconds}','7200',
 'the approved Sunday interval stays visible');
select ok(pg_temp.period(3,'2026-08-02','2026-08-10') @>
 '{"status":"held","reason":"week_boundary","checkDate":"2026-08-09","additionalWeeklySeconds":null}'::jsonb,
 'calendar week gives two extra hours and duty week gives four, neither becomes payable');
select is(pg_temp.seal(3,'2026-08-09','2026-08-10')->>'reason','week_boundary',
 'the close RPC independently checks the incoming portion');
select is(pg_temp.overnight(4,'2026-08-08'),'applied','another employee also has a continuing shift');
select ok(pg_temp.period(4,'2026-08-09','2026-08-10') @>
 '{"status":"ready","holidaySeconds":7200,"additionalWeeklySeconds":0}'::jsonb,
 'statutory holiday seconds stay outside both ordinary weekly caps');

-- Both candidates agree after a documented short day: 36h + 2h + 2h.
select is(pg_temp.event(3,'2026-08-07','{"verb":"submit","kind":"subtract","start":46800,"end":61200,
 "reason":"Friday ended at 13:00"}')->>'state','confirmed','correct the previous Friday');
select ok(pg_temp.period(3,'2026-08-09','2026-08-10') @>
 '{"status":"ready","workedSeconds":7200,"additionalWeeklySeconds":0}'::jsonb,'no blanket overnight hold');
select is(pg_temp.seal(3,'2026-08-09','2026-08-10')->>'status','applied','corrected Sunday closes');
select is((select count(*) from generate_series(0,4) i
 where pg_temp.work(3,date '2026-08-10'+i,32400,61200)='applied'),5::bigint,'new week also reaches 40 hours');
select is(pg_temp.period(3,'2026-08-09','2026-08-10')#>>'{history,0,current}','true',
 'later work does not invalidate a Sunday cutoff');
select is(pg_temp.period(3,'2026-08-14','2026-08-15')->>'reason','week_boundary',
 'the carried hours can change the later Friday even when Sunday itself agrees');
select is(pg_temp.work(3,'2026-08-15',32400,36000),'applied','another hour on Saturday');
select ok(pg_temp.period(3,'2026-08-15','2026-08-16') @> '{"status":"ready","additionalWeeklySeconds":3600}'::jsonb,
 'the later hour is overtime under both interpretations');
select is(pg_temp.event(3,'2026-08-07',jsonb_build_object('verb','cancel','reason','Friday was a full day',
 'eventId',pg_temp.staff(3,'2026-08-07','2026-08-08')#>>'{days,0,history,0,id}'))->>'status','applied',
 'prior change restored via the normal correction RPC');
select is(pg_temp.period(3,'2026-08-02','2026-08-15')->>'reason','week_boundary',
 'matching total hours with different overtime intervals are not equivalent');
select is(pg_temp.period(3,'2026-08-09','2026-08-10')#>>'{history,0,current}','false',
 'the old seal can be read and is no longer current');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(2),pg_temp.w(3),'2026-08-09','2026-08-10')
 @> '{"status":"held","reason":"week_boundary","closeId":null}'::jsonb,
 'the old seal cannot supply a payroll basis');
select is((select count(*) from private.attendance_period_closes where staff_id=pg_temp.w(3)
 and period_start='2026-08-09' and snapshot->>'workedSeconds'='7200'),1::bigint,'the original edition remains immutable');

-- The premium month starts on a Sunday. The prior week's clock times,
-- rather than just Saturday's tail, are now relevant to this one person.
set local role authenticated;
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-11-01','staffId',pg_temp.w(4),
 'statutory',false,'reason','Ordinary Sunday')),'applied','Sunday opens both the week and premium month');
select is((select count(*) from generate_series(0,4) i where i<>3 and
 pg_temp.work(4,date '2026-10-26'+i,32400,61200)='applied'),4::bigint,'32 hours confirmed so far');
select is(pg_temp.overnight(4,'2026-10-31'),'applied','an approved shift crosses both boundaries');
select ok(pg_temp.period(4,'2026-11-01','2026-11-02') @>
 '{"status":"held","reason":"prior_week","checkDate":"2026-10-29"}'::jsonb,
 'unconfirmed Thursday could still affect the duty week');
select is(pg_temp.work(4,'2026-10-29',32400,46800),'applied','four hours confirmed');
select is(pg_temp.period(4,'2026-11-01','2026-11-02')->>'status','ready','both interpretations stay within 40 hours');
select is(pg_temp.work(4,'2026-10-29',46800,46801),'applied','one more second');
select is(pg_temp.period(4,'2026-11-01','2026-11-02')->>'reason','week_boundary','a one second discrepancy matters');
select is((select count(*) from generate_series(0,3) i where
 pg_temp.work(4,date '2026-11-02'+i,1800,84600)='applied'),4::bigint,'15 daily overtime hours on each of four days');
select ok(pg_temp.period(4,'2026-11-05','2026-11-06') @>
 '{"status":"held","reason":"week_boundary","checkDate":"2026-11-01"}'::jsonb,
 'the disputed second changes the 60-hour premium in the later period');
select is(pg_temp.work(4,'2026-11-06',32400,36000),'applied','ordinary later hour');
select is(pg_temp.period(4,'2026-11-06','2026-11-07')->>'status','ready',
 'a premium discrepancy cannot hold unrelated ordinary work');

-- The duty starts on a statutory holiday and continues into the new
-- ordinary week. Holiday seconds retain their own premium and cannot
-- consume any of the eight ordinary hours either side of midnight.
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-11-30",
 "weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}'),'applied','Monday week, Sunday holiday');
select is((select count(*) from generate_series(0,5) i where
 pg_temp.event(4,date '2026-11-30'+i,'{"verb":"submit","kind":"nonwork"}')->>'status'='applied'),6::bigint,
 'explicit non-work before the holiday');
select is(pg_temp.overnight(4,'2026-12-06','18:00','04:00'),'applied','six statutory and four ordinary hours approved');
select ok(pg_temp.period(4,'2026-11-30','2026-12-08') @>
 '{"status":"ready","workedSeconds":36000,"holidaySeconds":21600,"nightSeconds":21600,
   "dailySeconds":0,"additionalWeeklySeconds":0,"overtimeSeconds":0}'::jsonb,
 'holiday and night remain payable, without two invented daily overtime hours');
select is(pg_temp.seal(4,'2026-12-07','2026-12-08')->>'status','applied','the ordinary day can be sealed separately');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(2),pg_temp.w(4),'2026-12-07','2026-12-08')
 @> '{"status":"ready","workedSeconds":14400,"nightSeconds":14400,"dailySeconds":0,"overtimeSeconds":0}'::jsonb,
 'the second period receives the same ordinary seconds from its sealed evidence');

select * from finish();
rollback;
