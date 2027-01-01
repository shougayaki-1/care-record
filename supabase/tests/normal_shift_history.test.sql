-- #294. Real shift writes, then ordinary attendance reads. No privileged
-- attendance role or historical schedule publisher is enabled.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.k(i int) returns uuid language sql immutable as $$
 select ('29400000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.sign_in(i int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(i),'role','authenticated',
   'session_id','plan-294-'||i)::text,true)
$$;
create function pg_temp.today() returns date language sql stable as $$
 select (statement_timestamp() at time zone 'Asia/Tokyo')::date
$$;
create function pg_temp.jst(v int) returns timestamptz language sql stable as $$
 select (pg_temp.today()+v * interval '1 minute') at time zone 'Asia/Tokyo'
$$;
create function pg_temp.day(s int,own boolean default false,d int default 0) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.k(10),pg_temp.today()+d,pg_temp.today()+d+1,own,pg_temp.k(s)::text)
   #>'{staff,0,days,0}'
$$;
create function pg_temp.segment(s int,lo int,hi int) returns jsonb language sql as $$
 select jsonb_build_object('start_at',pg_temp.jst(lo),'end_at',pg_temp.jst(hi),
   'staffs',jsonb_build_array(jsonb_build_object('staff_id',pg_temp.k(s))))
$$;
create function pg_temp.flush() returns void language plpgsql as $$
begin set constraints all immediate; set constraints all deferred; end $$;
create function pg_temp.sid() returns uuid language sql stable as $$
 select current_setting('plan.shift')::uuid
$$;
create function pg_temp.replace_segments(segments jsonb) returns void language plpgsql as $$
begin
 perform public.update_shift_with_segments_atomic(pg_temp.k(10),pg_temp.sid(),jsonb_build_object(
    'start_at',segments#>>'{0,start_at}','end_at',segments#>>'{-1,end_at}'),segments);
 perform pg_temp.flush();
end $$;
grant execute on function pg_temp.k(int),pg_temp.sign_in(int),pg_temp.today(),pg_temp.jst(int),
 pg_temp.day(int,boolean,int),pg_temp.segment(int,int,int),pg_temp.flush(),pg_temp.sid(),
 pg_temp.replace_segments(jsonb) to authenticated;

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'plan-294-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,5) i;
insert into public.profiles(id,name) select pg_temp.k(i),'Synthetic '||i from generate_series(1,5) i on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.k(10),'Shift fixture A'),(pg_temp.k(11),'Shift fixture B');
insert into public.organization_members(organization_id,user_id,role)
 select pg_temp.k(case when i=4 then 11 else 10 end),pg_temp.k(i),case when i in (1,4) then 'owner' else 'member' end
 from generate_series(1,5) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'plan-294-hash-'||i,'plan-294-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(1,5) i;
insert into public.clients(id,organization_id,name) values(pg_temp.k(20),pg_temp.k(10),'Private synthetic client');
insert into public.staffs(id,organization_id,user_id,name)
 select pg_temp.k(30+i),pg_temp.k(10),pg_temp.k(i),'Same name' from generate_series(1,3) i;

select ok(not exists(select from pg_class c where c.oid in ('private.attendance_shift_changes'::regclass,
 'private.attendance_shift_versions'::regclass) and (not c.relrowsecurity or not c.relforcerowsecurity
  or exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
    where has_table_privilege(r,c.oid,'select,insert,update,delete,truncate')))),'row security and no direct grants');
select ok(not has_function_privilege('authenticated','private.attendance_shift_state(uuid)','execute')
 and not has_function_privilege('authenticated','private.attendance_shift_history(uuid,uuid,date,boolean,jsonb)','execute'),
 'no direct access to the shift evidence');

set local role authenticated;
select pg_temp.sign_in(1);
select set_config('plan.shift',public.create_shift_with_segments_atomic(pg_temp.k(10),jsonb_build_object(
 'client_id',pg_temp.k(20),'title','Private title','start_at',pg_temp.jst(540),'end_at',pg_temp.jst(780),
 'segments',jsonb_build_array(pg_temp.segment(32,540,600),pg_temp.segment(33,660,780))))::text,true);
select pg_temp.flush();
select is(pg_temp.day(32)->'plans','[[32400,36000]]'::jsonb,'only assigned segment on the work card');
select is(pg_temp.day(32)->>'workedSeconds',null::text,'a published plan is not work or a confirmed zero');
select is(pg_temp.day(32)#>>'{scheduleHistory,0,event}','assigned','assignment creation is visible after save');
select is(pg_temp.day(33)->>'plannedSeconds','7200','mirror does not add time for a colleague');
reset role;
select is(private.attendance_shift_before(txid_current(),pg_temp.sid()),null::jsonb,
 'create and assign in one transaction starts from no plan');
select is((select count(*) from private.attendance_shift_changes where shift_id=pg_temp.sid()),1::bigint,
 'one version for the whole atomic save');
select ok(private.attendance_shift_state(pg_temp.sid()) @> jsonb_build_object('organizationId',pg_temp.k(10),
 'status','published','deleted',false,'assignments',jsonb_build_array(jsonb_build_object('staffId',pg_temp.k(32)))),
 'the limit check can re-read the actual final status, organization and assignments');
select throws_ok($$update private.attendance_shift_changes set before_state='{}'$$,'55000',
 'attendance privilege evidence is append-only','before evidence is immutable');
select throws_ok($$update private.attendance_shift_versions set after_state='{}'$$,'55000',
 'attendance privilege evidence is append-only','committed evidence is immutable');

set local role authenticated;
select pg_temp.sign_in(1);
select pg_temp.replace_segments(jsonb_build_array(pg_temp.segment(32,540,615),pg_temp.segment(33,660,780)));
select is(pg_temp.day(32)#>'{scheduleHistory,0,before}','[[32400,36000]]'::jsonb,'whole prior segment, no transient clear');
select is(pg_temp.day(32)#>'{scheduleHistory,0,after}','[[32400,36900]]'::jsonb,'whole edited segment');
select is(pg_temp.day(32)#>>'{scheduleHistory,0,event}','changed','ordinary change');
select is(pg_temp.day(32)#>>'{scheduleHistory,0,sameDay}','true','JST same-day change');
select is(jsonb_array_length(pg_temp.day(33)->'scheduleHistory'),1,'editing a colleague changes no own history');
select pg_temp.replace_segments(jsonb_build_array(pg_temp.segment(32,540,615),pg_temp.segment(33,660,780)));
select is(jsonb_array_length(pg_temp.day(32)->'scheduleHistory'),2,'equivalent replacement has no visible effect');

update public.shifts set status='cancelled',cancel_reason='Private note' where id=pg_temp.sid();
select pg_temp.flush();
select is(pg_temp.day(32)->'plans','[]'::jsonb,'cancellation clears active plan');
select is(pg_temp.day(32)->'cancelledPlans','[[32400,36900]]'::jsonb,'cancelled assignment still has its own time');
select is(pg_temp.day(32)#>>'{scheduleHistory,0,event}','cancelled','the manager re-reads cancellation');
select is(pg_temp.day(32)#>'{scheduleHistory,0,after}','[]'::jsonb,'cancelled time leaves the forecast');
select is(pg_temp.day(32)->>'workedSeconds',null::text,'a cancellation is not a no-work confirmation');
select pg_temp.sign_in(2);
select is(pg_temp.day(32,true)#>'{scheduleHistory,0,before}','[[32400,36900]]'::jsonb,'the employee sees the same prior segment');
select ok(pg_temp.day(32,true)::text !~ 'Private|39600|46800|29400000-|staffId|cancel_reason|shift_id',
 'no client, note, identity, other segment or source key in the employee response');
select throws_ok($$select pg_temp.day(33,true)$$,'42501','work_denied','same name gives no access to a different employee');
select throws_ok($$select pg_temp.day(32)$$,'42501','work_denied','own access confers no management authority');
select pg_temp.sign_in(4);
select throws_ok($$select pg_temp.day(32)$$,'42501','attendance_denied','no cross-office read');

select pg_temp.sign_in(1);
update public.shifts set status='published',cancel_reason=null where id=pg_temp.sid();
select pg_temp.flush();
select is(pg_temp.day(32)#>>'{scheduleHistory,0,event}','restored','reopening keeps the cancellation');
select pg_temp.replace_segments(jsonb_build_array(pg_temp.segment(33,1410,1470)));
select is(pg_temp.day(32)#>>'{scheduleHistory,0,event}','removed','a transferred shift leaves the first roster member');
select is(pg_temp.day(32)#>'{scheduleHistory,0,after}','[]'::jsonb,'the new assignment is not shown to the former worker');
select is(pg_temp.day(33)#>'{scheduleHistory,0,after}','[[84600,86400]]'::jsonb,'JST day clips at midnight');
select is(pg_temp.day(33,false,1)#>'{scheduleHistory,0,after}','[[0,1800]]'::jsonb,'the next day starts at midnight');
select is(pg_temp.day(33,false,1)#>>'{scheduleHistory,0,sameDay}','false','future segment not labelled same-day');
reset role;

-- Imported whole-shift rows also exist. Never disclose a draft or generate
-- a fictitious prior time for a cancellation with no publication evidence.
insert into public.shifts(id,organization_id,client_id,start_at,end_at,status)
 values(pg_temp.k(51),pg_temp.k(10),pg_temp.k(20),pg_temp.jst(810),pg_temp.jst(900),'draft'),
       (pg_temp.k(52),pg_temp.k(10),pg_temp.k(20),pg_temp.jst(920),pg_temp.jst(960),'cancelled');
insert into public.shift_staffs(shift_id,staff_id)
 values(pg_temp.k(51),pg_temp.k(32)),(pg_temp.k(52),pg_temp.k(32));
select pg_temp.flush();
select pg_temp.sign_in(2);
set local role authenticated;
select is(pg_temp.day(32,true)->'plans','[]'::jsonb,'draft assignments are invisible');
select is(pg_temp.day(32,true)->'cancelledPlans','[[55200,57600]]'::jsonb,'already cancelled time without original publication');
select is(jsonb_array_length(pg_temp.day(32,true)->'scheduleHistory'),5,'neither draft nor cancellation invents a published interval');
reset role;
update public.shifts set status='published' where id=pg_temp.k(51);
select pg_temp.flush();
select is(pg_temp.day(32,true)->'plans','[[48600,54000]]'::jsonb,'whole-shift fallback when no segments exist');
update public.staffs set user_id=pg_temp.k(5) where id=pg_temp.k(32);
set local role authenticated;
select pg_temp.sign_in(5);
select throws_ok($$select pg_temp.day(32,true)$$,'42501','work_denied','relink alone does not transfer the history');
reset role;
select * from finish();
rollback;
