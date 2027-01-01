-- #294 / #300. The same synthetic revision is independently exercised
-- through getShifts in list.test.ts. No live calendar or credentials.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('29410000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.sign_in(i int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(i),'role','authenticated',
   'session_id','calendar-294-'||i)::text,true)
$$;
create function pg_temp.flush() returns void language plpgsql as $$
begin set constraints all immediate; set constraints all deferred; end $$;
create function pg_temp.work(s int,d date) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.k(10),d,d+1,false,pg_temp.k(s)::text)#>'{staff,0,days,0}'
$$;
create function pg_temp.move(s int,a timestamptz,b timestamptz) returns uuid language plpgsql as $$
declare result uuid;
begin
 result:=public.retime_shift_atomic(pg_temp.k(10),pg_temp.k(s),a,b,current_setting('calendar.revision'));
 perform pg_temp.flush();
 return result;
end $$;
create function pg_temp.rules(v jsonb) returns text language sql as $$
 select public.set_attendance_work_settings(pg_temp.k(10),gen_random_uuid(),
   public.read_attendance_work_settings(pg_temp.k(10))->>'pin',v)->>'status'
$$;
create function pg_temp.monday() returns date language sql stable as $$
 select date_trunc('week',statement_timestamp() at time zone 'Asia/Tokyo')::date+7
$$;
create function pg_temp.jst(t time) returns timestamptz language sql stable as $$
 select (pg_temp.monday()+t) at time zone 'Asia/Tokyo'
$$;
grant execute on function pg_temp.k(int),pg_temp.flush(),pg_temp.sign_in(int),pg_temp.work(int,date),
 pg_temp.move(int,timestamptz,timestamptz),pg_temp.rules(jsonb),pg_temp.monday(),pg_temp.jst(time) to authenticated;

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'calendar-294-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,4) i;
insert into public.profiles(id,name) select pg_temp.k(i),'Synthetic '||i from generate_series(1,4) i on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.k(10),'Calendar A'),(pg_temp.k(11),'Calendar B');
insert into public.organization_members(organization_id,user_id,role)
 select pg_temp.k(case when i=4 then 11 else 10 end),pg_temp.k(i),case when i in (1,4) then 'owner' else 'member' end
 from generate_series(1,4) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'calendar-294-hash-'||i,'calendar-294-'||i,pg_temp.k(i),now(),now()+interval '1 hour'
 from generate_series(1,4) i;
insert into public.clients(id,organization_id,name) values(pg_temp.k(20),pg_temp.k(10),'Synthetic only');
insert into public.staffs(id,organization_id,user_id,name)
 select pg_temp.k(20+i),pg_temp.k(10),pg_temp.k(i),'Synthetic worker '||i from generate_series(1,3) i;

select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r where
 has_function_privilege(r,'public.retime_shift_atomic(uuid,uuid,timestamptz,timestamptz,text)','execute'))
 and not has_function_privilege('authenticated','private.shift_calendar_revision(uuid)','execute'),
 'only the ordinary authenticated RPC is exposed');
select pg_temp.sign_in(1);
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
 (pg_temp.k(30),pg_temp.k(10),pg_temp.k(20),'2026-12-14 09:00+09','2026-12-14 10:00+09'),
 (pg_temp.k(31),pg_temp.k(10),pg_temp.k(20),'2026-12-16 09:00+09','2026-12-16 12:00+09'),
 (pg_temp.k(32),pg_temp.k(10),pg_temp.k(20),pg_temp.jst('09:00'),pg_temp.jst('19:00'));
insert into public.shift_segments(id,shift_id,start_at,end_at,sort_order)
 values(pg_temp.k(40),pg_temp.k(30),'2026-12-14 09:00+09','2026-12-14 10:00+09',0),
       (pg_temp.k(41),pg_temp.k(31),'2026-12-16 09:00+09','2026-12-16 10:00+09',0),
       (pg_temp.k(42),pg_temp.k(31),'2026-12-16 11:00+09','2026-12-16 12:00+09',1),
       (pg_temp.k(43),pg_temp.k(32),pg_temp.jst('09:00'),pg_temp.jst('19:00'),0);
insert into public.shift_segment_staffs(segment_id,staff_id)
 values(pg_temp.k(40),pg_temp.k(22)),(pg_temp.k(41),pg_temp.k(22)),
       (pg_temp.k(42),pg_temp.k(23)),(pg_temp.k(43),pg_temp.k(22));
update public.shifts set updated_at='2026-12-02T07:06:05.123456+09:00' where id=pg_temp.k(30);
select pg_temp.flush();
select is(private.shift_calendar_revision(pg_temp.k(30)),
 '0291c566d44ef40c2b4324d4cae82ea477a079d193ba45f2ad12a469c0dc95e7', 'server and DB agree at full precision');
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(30)),true);
set local role authenticated;
select pg_temp.sign_in(2);
select throws_ok($$select pg_temp.move(30,'2026-12-14 23:30+09','2026-12-15 00:30+09')$$,'42501',
 'shift_denied','a worker cannot edit a shift by knowing the time and revision');
select pg_temp.sign_in(4);
select throws_ok($$select pg_temp.move(30,'2026-12-14 23:30+09','2026-12-15 00:30+09')$$,'42501',
 'shift_denied','an owner in another office cannot edit it');
select pg_temp.sign_in(1);
select is(pg_temp.move(30,'2026-12-14 23:30+09','2026-12-15 00:30+09'),pg_temp.k(30),'move a shift across midnight');
select is(pg_temp.work(22,'2026-12-14')->'plans','[[84600,86400]]'::jsonb,'updated first day');
select is(pg_temp.work(22,'2026-12-15')->'plans','[[0,1800]]'::jsonb,'updated second day');
select is(pg_temp.work(22,'2026-12-14')#>'{scheduleHistory,0,before}','[[32400,36000]]'::jsonb,'original evidence retained');
select throws_ok($$select pg_temp.move(30,'2026-12-14 23:30+09','2026-12-15 00:15+09')$$,'CR294',
 'shift_changed','stale calendar cannot resize the moved shift');
reset role;
select is((select start_at from public.shift_segments where id=pg_temp.k(40)),
 '2026-12-14 23:30+09'::timestamptz,'service identity retained in the new position');
select is((select count(*) from public.notifications where resource_id=pg_temp.k(30)
  and event_type='shift.time_changed' and user_id=pg_temp.k(2)),1::bigint,'one required notification for the time change');
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(31)),true);
set local role authenticated;
select throws_ok($$select pg_temp.move(31,'2026-12-16 09:00+09','2026-12-16 11:45+09')$$,'CR29A',
 'edit_segments','a resize with different staff must be explicit');
select is(pg_temp.move(31,'2026-12-17 20:30+09','2026-12-17 23:30+09'),pg_temp.k(31),'a pure move keeps each segment');
select is(pg_temp.work(22,'2026-12-17')->'plans','[[73800,77400]]'::jsonb,'first worker gets only the first hour');
select is(pg_temp.work(23,'2026-12-17')->'plans','[[81000,84600]]'::jsonb,'second worker follows after the gap');
select is(pg_temp.work(23,'2026-12-16')->'plans','[]'::jsonb,'old day is clear');
reset role;
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(31)),true);
-- Change a segment assignment without touching the displayed parent time.
update public.shift_segment_staffs set staff_id=pg_temp.k(23) where segment_id=pg_temp.k(41);
select pg_temp.flush();
set local role authenticated;
select throws_ok($$select pg_temp.move(31,'2026-12-18 20:30+09','2026-12-18 23:30+09')$$,'CR294',
 'shift_changed','a reassigned interval cannot be moved from a stale display');
reset role;

insert into public.reports(id,client_id,helper_id,status,shift_id,segment_id)
 values(pg_temp.k(50),pg_temp.k(20),pg_temp.k(2),'draft',pg_temp.k(30),pg_temp.k(40));
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(30)),true);
set local role authenticated;
select throws_ok($$select pg_temp.move(30,'2026-12-14 23:30+09','2026-12-15 00:15+09')$$,'CR29B',
 'recorded_segments','preserve the service segment used by a report');

-- Regenerating a pattern used to update the parent and then skip its
-- recorded segment. Reject only that occurrence and retain the original.
reset role;
insert into public.shifts(id,organization_id,client_id,start_at,end_at,is_modified)
 values(pg_temp.k(34),pg_temp.k(10),pg_temp.k(20),'2026-12-07 09:00+09','2026-12-07 10:00+09',false);
insert into public.shift_segments(id,shift_id,start_at,end_at,sort_order)
 values(pg_temp.k(49),pg_temp.k(34),'2026-12-07 09:00+09','2026-12-07 10:00+09',0);
insert into public.reports(id,client_id,helper_id,status,shift_id,segment_id)
 values(pg_temp.k(54),pg_temp.k(20),pg_temp.k(2),'draft',pg_temp.k(34),pg_temp.k(49));
select pg_temp.flush();
set local role authenticated;
select throws_ok($$select public.save_generated_shift_atomic(pg_temp.k(34),pg_temp.k(10),jsonb_build_object(
 'client_id',pg_temp.k(20),'title','Test','status','published','start_at','2026-12-07 08:00+09',
 'end_at','2026-12-07 10:30+09','segments','[]'::jsonb))$$,'CR29B','recorded_segments',
 'regeneration cannot move the parent of a recorded segment');
reset role;
select ok(exists(select from public.shifts s join public.shift_segments g on g.shift_id=s.id
 join public.reports r on r.shift_id=s.id and r.segment_id=g.id
 where s.id=pg_temp.k(34) and g.id=pg_temp.k(49) and r.id=pg_temp.k(54)
  and (s.start_at,s.end_at)=(g.start_at,g.end_at)
  and s.start_at='2026-12-07 09:00+09' and s.end_at='2026-12-07 10:00+09'),
 'a failed regeneration preserves both original times and the report link');
set local role authenticated;
select is(pg_temp.rules(jsonb_build_object('kind','rule','regime','ordinary','effectiveFrom',pg_temp.monday()-10,
 'weekStart',1,'weeklyHours',40,'premiumStart',1,'holiday',0)),'applied','save ordinary rules');
select is(pg_temp.rules(jsonb_build_object('kind','limit','staffId',pg_temp.k(22),
 'effectiveFrom',pg_temp.monday(),'until',pg_temp.monday()+1,'cap',3600,'general',false,
 'holdExcess',true)),'applied','enable the worker limit');
reset role;
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(32)),true);
set local role authenticated;
select is(pg_temp.move(32,pg_temp.jst('09:00'),pg_temp.jst('18:30')),pg_temp.k(32),
 'shorten a 10 hour segment even though the result still exceeds the limit');
select is(pg_temp.work(22,pg_temp.monday())->>'plannedSeconds','34200','9h30 survives a re-read');
reset role;
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(32)),true);
set local role authenticated;
select throws_ok($$select pg_temp.move(32,pg_temp.jst('09:00'),pg_temp.jst('19:00'))$$,'CR300',
 'shift_limit_exceeded','a new excess is rejected atomically');
reset role;
select is(private.shift_calendar_revision(pg_temp.k(32)),current_setting('calendar.revision'),
 'no change to parent, segment or assignment after denial');
select is((select count(*) from public.notifications where resource_id=pg_temp.k(32)
  and event_type='shift.time_changed'),1::bigint,'a refused extension sends no notification');
select is((select count(*) from private.attendance_shift_changes where shift_id=pg_temp.k(32)),
 2::bigint,'a refused extension creates no history');

-- A cross-day move must be evaluated against both of its final times even
-- if a surrounding transaction asks for early constraint verification.
insert into public.shifts(id,organization_id,client_id,start_at,end_at)
 values(pg_temp.k(33),pg_temp.k(10),pg_temp.k(20),pg_temp.jst('19:00') + interval '1 day',pg_temp.jst('20:00') + interval '1 day');
insert into public.shift_segments(id,shift_id,start_at,end_at,sort_order)
 values(pg_temp.k(44),pg_temp.k(33),pg_temp.jst('19:00') + interval '1 day',pg_temp.jst('20:00') + interval '1 day',0);
insert into public.shift_segment_staffs(segment_id,staff_id) values(pg_temp.k(44),pg_temp.k(22));
select pg_temp.flush();
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(33)),true);
set local role authenticated;
select throws_ok($$select pg_temp.move(33,pg_temp.jst('19:00'),pg_temp.jst('20:00'))$$,'CR300','shift_limit_exceeded','deferred move exceeded');
set constraints all immediate;
select throws_ok($$select pg_temp.move(33,pg_temp.jst('19:00'),pg_temp.jst('20:00'))$$,'CR300','shift_limit_exceeded','immediate move exceeded');
reset role;
set constraints all deferred;
select is(private.shift_calendar_revision(pg_temp.k(33)),current_setting('calendar.revision'),
 'failed moves leave tomorrow untouched');
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(32)),true);

create function pg_temp.fail_notification() returns trigger language plpgsql as $$
begin raise exception 'synthetic_notification_failure';end $$;
create trigger retime_test_failure before insert on public.notifications for each row execute function pg_temp.fail_notification();
set local role authenticated;
select throws_ok($$select pg_temp.move(32,pg_temp.jst('09:00'),pg_temp.jst('18:00'))$$,'P0001',
 'synthetic_notification_failure','a notification failure rejects the entire calendar change');
reset role;
select is(private.shift_calendar_revision(pg_temp.k(32)),current_setting('calendar.revision'),
 'failure to notify leaves the original shift and segments intact');
select * from finish();
rollback;
