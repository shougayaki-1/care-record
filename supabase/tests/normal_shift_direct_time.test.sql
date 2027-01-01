-- #294 and #300. During the database-first release, an open calendar
-- can still save the parent times through authenticated PostgREST UPDATE.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(64);
create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('29420000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.sign_in(i int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(i),'role','authenticated',
   'session_id','direct-294-'||i)::text,true)
$$;
create function pg_temp.flush() returns void language plpgsql as $$
begin set constraints all immediate; set constraints all deferred; end $$;
create function pg_temp.work(s int,d date,own boolean default false) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.k(10),d,d+1,own,pg_temp.k(s)::text)#>'{staff,0,days,0}'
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
grant execute on function pg_temp.k(int),pg_temp.flush(),pg_temp.sign_in(int),pg_temp.work(int,date,boolean),
 pg_temp.move(int,timestamptz,timestamptz),pg_temp.rules(jsonb),pg_temp.monday(),pg_temp.jst(time) to authenticated;

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'direct-294-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,4) i;
insert into public.profiles(id,name) select pg_temp.k(i),'Synthetic '||i from generate_series(1,4) i on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.k(10),'Calendar A'),(pg_temp.k(11),'Calendar B');
insert into public.organization_members(organization_id,user_id,role)
 select pg_temp.k(case when i=4 then 11 else 10 end),pg_temp.k(i),case when i in (1,4) then 'owner' else 'member' end
 from generate_series(1,4) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'direct-294-hash-'||i,'direct-294-'||i,pg_temp.k(i),now(),now()+interval '1 hour'
 from generate_series(1,4) i;
insert into public.clients(id,organization_id,name) values(pg_temp.k(20),pg_temp.k(10),'Synthetic only');
insert into public.staffs(id,organization_id,user_id,name)
 select pg_temp.k(20+i),pg_temp.k(10),pg_temp.k(i),'Synthetic worker '||i from generate_series(1,3) i;

create function pg_temp.direct(s int,a timestamptz,b timestamptz) returns int language plpgsql as $$
declare n int;
begin
 update public.shifts set start_at=a,end_at=b,updated_at=statement_timestamp(),is_modified=true,
   google_sync_status='pending_upsert',google_sync_error=null,google_synced_at=null
 where id=pg_temp.k(s) and organization_id=pg_temp.k(10) and deleted_at is null;
 get diagnostics n=row_count;
 perform pg_temp.flush();
 return n;
end $$;
grant execute on function pg_temp.direct(int,timestamptz,timestamptz) to authenticated;
create function pg_temp.notices(s int,i int) returns jsonb language sql as $$
 select jsonb_build_array(count(*) filter (where event_type='shift.assigned'),
   count(*) filter (where event_type='shift.unassigned'),count(*) filter (where event_type='shift.time_changed'))
 from public.notifications where resource_id=pg_temp.k(s) and user_id=pg_temp.k(i)
$$;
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
select pg_temp.flush();
set local role authenticated;
select pg_temp.sign_in(2);
select is(pg_temp.direct(30,'2026-12-14 11:00+09','2026-12-14 12:00+09'),0,'assigned worker cannot edit the calendar');
select pg_temp.sign_in(4);
select is(pg_temp.direct(30,'2026-12-14 11:00+09','2026-12-14 12:00+09'),0,'owner from another office cannot edit');
select pg_temp.sign_in(1);
select is(pg_temp.work(22,'2026-12-14')->'plans','[[32400,36000]]'::jsonb,'original assignment on the daily card');
select is(pg_temp.direct(30,'2026-12-15 10:15+09','2026-12-15 11:15+09'),1,'open calendar moves to tomorrow');
select is(pg_temp.work(22,'2026-12-14')->'plans','[]'::jsonb,'old day no longer scheduled');
select is(pg_temp.work(22,'2026-12-14')#>'{scheduleHistory,0,before}','[[32400,36000]]'::jsonb,'old day retains the prior version');
select is(pg_temp.work(22,'2026-12-15')->'plans','[[36900,40500]]'::jsonb,'manager sees the new day');
select pg_temp.sign_in(2);
select is(pg_temp.work(22,'2026-12-15',true)->'plans','[[36900,40500]]'::jsonb,'worker sees their own new day');
select is(pg_temp.work(22,'2026-12-15',true)->>'workedSeconds',null::text,'a schedule never creates actual work');
reset role;
select is((select start_at from public.shift_segments where id=pg_temp.k(40)),
 '2026-12-15 10:15+09'::timestamptz,'service segment identity survives the move');
select is(pg_temp.notices(30,2),'[1,0,1]'::jsonb,'one time notification and no transient assignment changes');
select pg_temp.sign_in(1);
set local role authenticated;
set constraints all immediate;
select is(pg_temp.direct(30,'2026-12-15 10:15+09','2026-12-15 11:45+09'),1,'resize the single matching service interval');
select is(pg_temp.work(22,'2026-12-15')->'plans','[[36900,42300]]'::jsonb,'the new end is visible with immediate constraints');
select is(pg_temp.work(22,'2026-12-15')#>'{scheduleHistory,0,before}','[[36900,40500]]'::jsonb,'immediate check keeps the old version once');
reset role;
select is(pg_temp.notices(30,2),'[1,0,2]'::jsonb,'immediate resize also emits only one time notification');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
  where has_function_privilege(r,'private.align_direct_shift_times()','execute')),
  'direct compatibility does not expose a second RPC');
select is((select count(*) from private.attendance_shift_changes where shift_id=pg_temp.k(30)),3::bigint,
  'create, move and resize each produce a single history entry');
select is((select array_agg(staff_id order by staff_id) from public.shift_staffs where shift_id=pg_temp.k(30)),
  array[pg_temp.k(22)],'the mirror still points to the worker');

-- A gap stays a gap and the assigned staff keep their own service segments.
set local role authenticated;
select throws_ok($$select pg_temp.direct(31,'2026-12-16 09:00+09','2026-12-16 11:45+09')$$,'CR29A',
 'edit_segments','the parent cannot silently resize multiple service segments');
set constraints all immediate;
select is(pg_temp.direct(31,'2026-12-16 20:30+09','2026-12-16 23:30+09'),1,'a same-day move preserves the width');
select is(pg_temp.work(22,'2026-12-16')->'plans','[[73800,77400]]'::jsonb,'first worker is assigned only the first hour');
select is(pg_temp.work(23,'2026-12-16')->'plans','[[81000,84600]]'::jsonb,'second worker starts after the gap');
select is(pg_temp.work(22,'2026-12-16')#>'{scheduleHistory,0,before}','[[32400,36000]]'::jsonb,'old first hour survives');
select pg_temp.sign_in(3);
select is(pg_temp.work(23,'2026-12-16',true)#>'{scheduleHistory,0,before}','[[39600,43200]]'::jsonb,
 'worker sees only the prior hours of their own assignment');
reset role;
select is((select array_agg(staff_id order by staff_id) from public.shift_staffs where shift_id=pg_temp.k(31)),
 array[pg_temp.k(22),pg_temp.k(23)],'both members remain in the whole-shift mirror');
select is((select array_agg(id order by id) from public.shift_segments where shift_id=pg_temp.k(31)),
 array[pg_temp.k(41),pg_temp.k(42)],'the original service IDs survive the direct change');
select is(pg_temp.notices(31,2),'[1,0,1]'::jsonb,'first worker receives exactly one time change');
select is(pg_temp.notices(31,3),'[1,0,1]'::jsonb,'second worker receives exactly one time change');

-- The current RPCs are already responsible for their own segment writes.
select pg_temp.sign_in(1);
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(31)),true);
set local role authenticated;
set constraints all immediate;
select is(pg_temp.move(31,'2026-12-17 09:00+09','2026-12-17 12:00+09'),pg_temp.k(31),
 'an up-to-date calendar can move the same assignment again');
select is(pg_temp.work(22,'2026-12-17')->'plans','[[32400,36000]]'::jsonb,'retime moves the first interval once');
select is(pg_temp.work(23,'2026-12-17')->'plans','[[39600,43200]]'::jsonb,'retime moves the second interval once');
select is(pg_temp.work(22,'2026-12-16')->'plans','[]'::jsonb,'retime clears the old day');
reset role;
select is(pg_temp.notices(31,2),'[1,0,2]'::jsonb,'retime emits no reassignment');
set local role authenticated;
select is((select id from public.update_shift_with_segments_atomic(pg_temp.k(10),pg_temp.k(31),
 '{"start_at":"2026-12-18 12:00+09","end_at":"2026-12-18 13:30+09"}'::jsonb,
 jsonb_build_array(jsonb_build_object('start_at','2026-12-18 12:00+09','end_at','2026-12-18 13:30+09',
    'staffs',jsonb_build_array(jsonb_build_object('staff_id',pg_temp.k(22))))))),
 pg_temp.k(31),'the ordinary editor can replace both services and staff');
select pg_temp.flush();
select is(pg_temp.work(22,'2026-12-18')->'plans','[[43200,48600]]'::jsonb,'replacement time is used as supplied');
select is(pg_temp.work(23,'2026-12-17')->'plans','[]'::jsonb,'the previous staff assignment was removed');
select is(pg_temp.work(23,'2026-12-17')#>>'{scheduleHistory,0,event}','removed','the prior worker can trace the removal');
reset role;
select is(pg_temp.notices(31,2),'[1,0,3]'::jsonb,'ordinary edit tells the retained worker only about the time');
select is(pg_temp.notices(31,3),'[1,1,2]'::jsonb,'actual unassignment occurs once');

-- A linked original or rejected change must be atomic across history and notifications.
insert into public.reports(id,client_id,helper_id,status,shift_id,segment_id)
 values(pg_temp.k(50),pg_temp.k(20),pg_temp.k(2),'draft',pg_temp.k(30),pg_temp.k(40));
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(30)),true);
set local role authenticated;
select throws_ok($$select pg_temp.direct(30,'2026-12-15 11:00+09','2026-12-15 12:30+09')$$,
 'CR29B','recorded_segments','the old calendar cannot retime a recorded service');
reset role;
select is(private.shift_calendar_revision(pg_temp.k(30)),current_setting('calendar.revision'),
 'the recorded time and staff are unchanged');
select is((select segment_id from public.reports where id=pg_temp.k(50)),pg_temp.k(40),'report retains its service link');
select is(pg_temp.notices(30,2),'[1,0,2]'::jsonb,'the rejected change creates no notification');

set local role authenticated;
select is(pg_temp.rules(jsonb_build_object('kind','rule','regime','ordinary','effectiveFrom','2026-12-01',
 'weekStart',1,'weeklyHours',40,'premiumStart',1,'holiday',0)),'applied','save ordinary work rules');
select is(pg_temp.rules(jsonb_build_object('kind','limit','staffId',pg_temp.k(22),
 'effectiveFrom',pg_temp.monday(),'until',pg_temp.monday()+1,'cap',3600,'general',false,
 'holdExcess',true)),'applied','enable the worker limit');
select is(pg_temp.direct(32,pg_temp.jst('09:00'),pg_temp.jst('18:30')),1,'shorten a shift even if it still exceeds the limit');
select is(pg_temp.work(22,pg_temp.monday())->>'plannedSeconds','34200','the shorter plan survives a re-read');
reset role;
select set_config('calendar.revision',private.shift_calendar_revision(pg_temp.k(32)),true);
set local role authenticated;
select throws_ok($$select pg_temp.direct(32,pg_temp.jst('09:00'),pg_temp.jst('19:00'))$$,
 'CR300','shift_limit_exceeded','the old calendar cannot restore a larger excess');
set constraints all immediate;
select throws_ok($$select pg_temp.direct(32,pg_temp.jst('09:00'),pg_temp.jst('19:00'))$$,
 'CR300','shift_limit_exceeded','immediate constraints also check the complete new service');
reset role;
set constraints all deferred;
select is(private.shift_calendar_revision(pg_temp.k(32)),current_setting('calendar.revision'),
 'failed extensions leave parent, assignment and service times unchanged');
select is(pg_temp.notices(32,2),'[1,0,1]'::jsonb,'only the accepted shortening is notified');
select is((select count(*) from private.attendance_shift_changes where shift_id=pg_temp.k(32)),2::bigint,
 'neither rejected extension leaves a partial history');

-- Whole-shift assignments from before service segmentation still work.
-- A real approved internal record is the only time entering the close.
insert into public.shifts(id,organization_id,client_id,start_at,end_at)
 values(pg_temp.k(33),pg_temp.k(10),pg_temp.k(20),'2026-12-21 09:00+09','2026-12-21 11:00+09');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.k(33),pg_temp.k(21));
select pg_temp.flush();
set local role authenticated;
select set_config('calendar.internal',public.save_internal_work_idempotent(pg_temp.k(10),pg_temp.k(21),gen_random_uuid(),
 'Synthetic','meeting','2026-12-21 09:00+09','2026-12-21 10:00+09',1,'Synthetic')->>'id',true);
select is(pg_temp.work(21,'2026-12-21')->>'workedSeconds',null::text,'pending work and two planned hours are not actual time');
select is(public.review_attendance_internal(pg_temp.k(10),pg_temp.k(21),current_setting('calendar.internal')::uuid,
 gen_random_uuid(),(select r->>'pin' from jsonb_array_elements(
   public.read_attendance_internal(pg_temp.k(10),'2026-12-21','2026-12-22',pg_temp.k(21))) r
   where r->>'id'=current_setting('calendar.internal')),'{"verb":"approve"}')->>'status','applied','the ordinary review approves the internal hour');
select is(pg_temp.work(21,'2026-12-21')->>'workedSeconds','3600','only the approved hour appears as worked');
select is(public.close_attendance_period(pg_temp.k(10),pg_temp.k(21),'2026-12-21','2026-12-22',
 public.read_attendance_work(pg_temp.k(10),'2026-12-21','2026-12-22',false,pg_temp.k(21)::text)#>>'{staff,0,period,pin}',
 gen_random_uuid(),'','')->>'status','applied','close the actual hour');
select is(pg_temp.direct(33,'2026-12-22 11:00+09','2026-12-22 13:00+09'),1,'unsegmented whole shift can still move');
select is(pg_temp.work(21,'2026-12-22',true)->>'plannedSeconds','7200','whole assignment follows its parent');
select is(pg_temp.work(21,'2026-12-21',true)->>'workedSeconds','3600','the old day keeps approved work after the shift moves');
update public.shifts set status='cancelled',cancel_reason='Synthetic' where id=pg_temp.k(33);
select pg_temp.flush();
select is(pg_temp.work(21,'2026-12-22',true)->'plans','[]'::jsonb,'cancellation clears the new day');
select is(pg_temp.work(21,'2026-12-22',true)#>>'{scheduleHistory,0,event}','cancelled','the recipient sees the cancellation');
reset role;
select is(private.attendance_period_basis(pg_temp.k(10),pg_temp.k(21),'2026-12-21','2026-12-22')->>'workedSeconds',
 '3600','the payroll basis is still the single closed hour');

create function pg_temp.fail_notification() returns trigger language plpgsql as $$
begin raise exception 'synthetic_notification_failure';end $$;
create trigger direct_test_failure before insert on public.notifications for each row execute function pg_temp.fail_notification();
set local role authenticated;
select throws_ok($$select pg_temp.direct(32,pg_temp.jst('09:00'),pg_temp.jst('18:00'))$$,
 'P0001','synthetic_notification_failure','a notification failure rolls back the whole edit');
reset role;
select is(private.shift_calendar_revision(pg_temp.k(32)),current_setting('calendar.revision'),
 'failed notification preserves assignment and service times');

select * from finish();
rollback;
