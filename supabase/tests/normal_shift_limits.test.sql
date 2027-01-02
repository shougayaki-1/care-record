-- #300. Reuse native authenticated actors and the normal settings RPC.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('28800000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.w(n),'role','authenticated',
    'session_id','issue288-session-'||n)::text,true)
$$;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'issue288-' || n || '@example.invalid', 'x', now(), now(), now() FROM generate_series(1,4) n;
INSERT INTO public.profiles (id, name)
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, 'Synthetic actor ' || n FROM generate_series(1,4) n ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations (id, name) VALUES
 ('28800000-0000-4000-8000-000000000011', 'Synthetic org A'),
 ('28800000-0000-4000-8000-000000000012', 'Synthetic org B');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000001', 'owner'),
 ('28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000001', 'owner'),
 ('28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000004', 'owner'),
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000002', 'owner'),
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', 'member');
INSERT INTO public.staffs (id, organization_id, user_id, name) VALUES
 ('28800000-0000-4000-8000-000000000021', '28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000001', 'Synthetic staff'),
 ('28800000-0000-4000-8000-000000000022', '28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000001', 'Synthetic staff B'),
 ('28800000-0000-4000-8000-000000000023', '28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', 'Synthetic staff');
INSERT INTO public.organization_roles (id, organization_id, name, permissions) VALUES
 ('28800000-0000-4000-8000-000000000031', '28800000-0000-4000-8000-000000000011', 'Create own only', '{"internalWork":{"create":"assigned","view":"none"}}');
INSERT INTO public.organization_member_roles (organization_id, user_id, role_id) VALUES
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', '28800000-0000-4000-8000-000000000031');
INSERT INTO public.user_session_activity (session_hash, auth_session_id, user_id, last_activity, absolute_expires_at)
SELECT 'issue288-hash-' || n, 'issue288-session-' || n, ('28800000-0000-4000-8000-00000000000' || n)::uuid, now(), now() + interval '1 hour' FROM generate_series(1,4) n;


insert into public.clients(id,organization_id,name) values(pg_temp.w(30),pg_temp.w(11),'Synthetic client');
insert into public.staffs(id,organization_id,name) values(pg_temp.w(24),pg_temp.w(11),'No user');
create function pg_temp.settings(cmd jsonb) returns jsonb language sql as $$
 select public.set_attendance_work_settings(pg_temp.w(11),gen_random_uuid(),
    public.read_attendance_work_settings(pg_temp.w(11))->>'pin',cmd)
$$;

create function pg_temp.planning_day() returns date language sql stable as $$
 select date_trunc('week',statement_timestamp() at time zone 'Asia/Tokyo')::date+7
$$;
create function pg_temp.confirmed_forecast() returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(11),pg_temp.planning_day(),pg_temp.planning_day()+1,true)
   #>'{staff,0,limits,0}'
$$;
create function pg_temp.controlled(p_hold boolean) returns jsonb language sql as $$
 select pg_temp.settings(jsonb_build_object('kind','limit','staffId',pg_temp.w(21),
  'effectiveFrom',pg_temp.planning_day(),'until',pg_temp.planning_day()+1,
  'cap',3600,'general',false,'holdExcess',p_hold))
$$;
grant execute on function pg_temp.settings(jsonb),pg_temp.login(int),pg_temp.w(int),
 pg_temp.planning_day(),pg_temp.confirmed_forecast(),pg_temp.controlled(boolean) to authenticated;
select ok(not exists(select from pg_proc p cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
  where p.pronamespace='private'::regnamespace and p.proname in ('attendance_enforce_shift_limit',
   'attendance_project_limits','attendance_limit_policies','attendance_prior_plan') and has_function_privilege(r,p.oid,'execute')),
 'no direct projection access');
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.settings(jsonb_build_object('kind','rule','regime','ordinary','effectiveFrom',pg_temp.planning_day()-10,
 'weekStart',1,'weeklyHours',40,'premiumStart',1,'holiday',0))->>'status','applied','confirmed schedule rules');
select is(pg_temp.settings(jsonb_build_object('kind','limit','staffId',pg_temp.w(21),
 'effectiveFrom',pg_temp.planning_day(),'until',pg_temp.planning_day()+1,
 'target',3600,'general',false,'holdExcess',true))->>'reason','limit_scope','a target alone never enables the control');
select pg_temp.login(3);
select throws_ok('select pg_temp.controlled(true)','42501',null,'another worker cannot set a hold');
select pg_temp.login(1);
select is(pg_temp.controlled(false)->>'status','applied','notify only');
reset role;
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
 (pg_temp.w(81),pg_temp.w(11),pg_temp.w(30),(pg_temp.planning_day()+time '09:00') at time zone 'Asia/Tokyo',
 (pg_temp.planning_day()+time '19:00') at time zone 'Asia/Tokyo');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.w(81),pg_temp.w(21));
set constraints all immediate;
set local role authenticated;
select is(pg_temp.confirmed_forecast()->>'planned','36000','the ten hour shift is visible');
select is(pg_temp.confirmed_forecast()->'alerts','["planned_cap"]'::jsonb,'shows the projected excess even in warning mode');
select is(pg_temp.controlled(true)->>'status','applied','only the new rule holds excess');
select is(pg_temp.confirmed_forecast()->>'holdExcess','true','employee rereads the limit');
select is(public.read_attendance_work_settings(pg_temp.w(11))#>>'{limits,1,holdExcess}','false','previous setting remains immutable');
select lives_ok($q$update public.shifts set end_at=end_at-interval '30 minutes' where id=pg_temp.w(81)$q$,
 'reduce an existing excess without having to clear it completely');
select is(pg_temp.confirmed_forecast()->>'planned','34200','reread nine hours and thirty minutes');
select throws_ok($q$update public.shifts set end_at=end_at+interval '30 minutes' where id=pg_temp.w(81)$q$,
 'CR300','shift_limit_exceeded','reject an aggravating edit');
select is(pg_temp.confirmed_forecast()->>'planned','34200','rejected shift does not mutate the accepted plan');
select lives_ok($q$update public.shifts set status='cancelled' where id=pg_temp.w(81)$q$,'a cancellation is never blocked');
select is(pg_temp.confirmed_forecast()->>'planned','0','cancelled shift excluded');
select throws_ok($q$update public.shifts set status='published' where id=pg_temp.w(81)$q$,
 'CR300','shift_limit_exceeded','reopening is a new positive contribution');
select lives_ok($q$update public.shifts set status='published',end_at=end_at-interval '30 minutes' where id=pg_temp.w(81)$q$,
 'exactly at the limit is allowed');
select throws_ok($q$update public.shifts set end_at=end_at+interval '1 second' where id=pg_temp.w(81)$q$,
 'CR300','shift_limit_exceeded','one second past the limit');
select is(pg_temp.confirmed_forecast()->>'planned','32400','no leaked intermediate change');
select is(pg_temp.controlled(false)->>'status','applied','a later setting supersedes the hold');
select lives_ok($q$update public.shifts set end_at=end_at+interval '1 second' where id=pg_temp.w(81)$q$,
 'a superseded hold does not stop normal work');
select is(pg_temp.confirmed_forecast()->>'planned','32401','the one additional second was saved');
reset role;

-- Earlier confirmed hours and a partly overlapping plan on today's date
-- count once. No warning may suppress a real activity that was submitted.
-- The real API rejects any actual interval that ends in the future. Keep
-- the 7:2:10 actual/remaining/target ratio at every JST time, rather than
-- assuming CI starts after 07:00. Only near midnight wait a few seconds.
do $$declare elapsed numeric:=extract(epoch from (clock_timestamp() at time zone 'Asia/Tokyo')::time);
 begin
   if elapsed<7 then perform pg_sleep(7-elapsed);
   elsif elapsed>86390 then perform pg_sleep(86407-elapsed); end if;
 end$$;
select jst::date as work_day,least(3600,floor(extract(epoch from jst::time)/7))::int as unit
 from (select statement_timestamp() at time zone 'Asia/Tokyo' as jst) now_jst \gset
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
 (pg_temp.w(82),pg_temp.w(11),pg_temp.w(30),(:'work_day'::date::timestamp+make_interval(secs=>6*:'unit'::int)) at time zone 'Asia/Tokyo',
 (:'work_day'::date::timestamp+make_interval(secs=>9*:'unit'::int)) at time zone 'Asia/Tokyo');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.w(82),pg_temp.w(21));
set local role authenticated;
select is(pg_temp.settings(jsonb_build_object('kind','limit','staffId',pg_temp.w(21),
  'effectiveFrom',:'work_day'::date,'until',:'work_day'::date+1,
  'target',10*:'unit'::int,'cap',0,'general',false,'holdExcess',true))->>'status','applied','ten-unit target and explicit cap');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),:'work_day',gen_random_uuid(),
 (public.read_attendance_work(pg_temp.w(11),:'work_day',:'work_day'::date+1,false,pg_temp.w(21)::text)
   #>>'{staff,0,days,0,pin}'),false,
 jsonb_build_object('verb','submit','kind','work','start',0,'end',7*:'unit'::int,'reason','Confirmed activity'))->>'state',
 'confirmed','a controlled limit does not prevent recording actual hours');
select is(public.read_attendance_work(pg_temp.w(11),:'work_day',:'work_day'::date+1,true)
  #>'{staff,0,limits,0,actual}',to_jsonb(7*:'unit'::int),'the seven confirmed units count on the same day');
select is(public.read_attendance_work(pg_temp.w(11),:'work_day',:'work_day'::date+1,true)
  #>'{staff,0,limits,0,planned}',to_jsonb(2*:'unit'::int),'remaining two units only, even with overlap');
select is(public.read_attendance_work(pg_temp.w(11),:'work_day',:'work_day'::date+1,true)
  #>'{staff,0,limits,0,reached}','90'::jsonb,'a known 90 percent threshold is visible to the employee');
select is(public.read_attendance_work(pg_temp.w(11),:'work_day',:'work_day'::date+1,false,pg_temp.w(21)::text)
  #>'{staff,0,limits,0,reached}','90'::jsonb,'same warning for the authorized manager');
reset role;
select * from finish();
rollback;
