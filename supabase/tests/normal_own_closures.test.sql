-- #285 / #292. Authenticated work and roster APIs, no legacy activation.
begin;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;
SELECT no_plan();
INSERT INTO auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
SELECT ('93a00000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','own-closures-fixture-'||i||'@example.invalid','x',now(),now(),now()
FROM generate_series(1,4) i;
INSERT INTO public.profiles(id,name)
SELECT ('93a00000-0000-4000-8000-00000000000'||i)::uuid,'Fixture '||i FROM generate_series(1,4) i
ON CONFLICT(id) DO UPDATE SET name=excluded.name;
INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
SELECT 'own-closures-hash-'||i,'own-closures-session-'||i,('93a00000-0000-4000-8000-00000000000'||i)::uuid,now(),now()+interval '1 hour' FROM generate_series(1,4) i;
INSERT INTO public.organizations(id,name) VALUES
  ('93b00000-0000-4000-8000-000000000001','Fixture A'),('93b00000-0000-4000-8000-000000000002','Fixture B');
INSERT INTO public.organization_members(id,organization_id,user_id,role) VALUES
 ('93c00000-0000-4000-8000-000000000001','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000001','owner'),
 ('93c00000-0000-4000-8000-000000000002','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000002','member'),
 ('93c00000-0000-4000-8000-000000000003','93b00000-0000-4000-8000-000000000002','93a00000-0000-4000-8000-000000000003','owner'),
 ('93c00000-0000-4000-8000-000000000004','93b00000-0000-4000-8000-000000000001','93a00000-0000-4000-8000-000000000004','member');
insert into public.staffs(id,organization_id,name,user_id) values
 ('93e00000-0000-4000-8000-000000000001','93b00000-0000-4000-8000-000000000001','同姓同名','93a00000-0000-4000-8000-000000000001'),
 ('93e00000-0000-4000-8000-000000000002','93b00000-0000-4000-8000-000000000001','同姓同名','93a00000-0000-4000-8000-000000000002'),
 ('93e00000-0000-4000-8000-000000000003','93b00000-0000-4000-8000-000000000002','別事業所','93a00000-0000-4000-8000-000000000003'),
 ('93e00000-0000-4000-8000-000000000004','93b00000-0000-4000-8000-000000000001','未紐付け',null);
create function pg_temp.actor(i int) returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub','93a00000-0000-4000-8000-00000000000'||i,
    'role','authenticated','session_id','own-closures-session-'||i)::text,true)
$$;
create function pg_temp.org() returns uuid language sql as $$select '93b00000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.staff(i int) returns uuid language sql as $$select ('93e00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.who(i int) returns uuid language sql as $$select ('93a00000-0000-4000-8000-00000000000'||i)::uuid$$;

create function pg_temp.add_work(d date,extra boolean default false) returns text language plpgsql as $$
declare day_pin text:=public.read_attendance_work(pg_temp.org(),d,d+1,false,pg_temp.staff(2)::text)#>>'{staff,0,days,0,pin}';
begin
  return public.record_attendance_event(pg_temp.org(),pg_temp.staff(2),d,gen_random_uuid(),day_pin,false,
    jsonb_build_object('verb','submit','kind','work','reason','Synthetic only',
      'start',case when extra then 36000 else 32400 end,'end',case when extra then 36900 else 36000 end))->>'status';
end $$;
create function pg_temp.seal(d date) returns text language plpgsql as $$
declare period jsonb:=public.read_attendance_work(pg_temp.org(),d,d+1,false,pg_temp.staff(2)::text)#>'{staff,0,period}';
begin
  return public.close_attendance_period(pg_temp.org(),pg_temp.staff(2),d,d+1,period->>'pin',gen_random_uuid(),
    coalesce(period#>>'{history,0,id}',''),'Private manager note')->>'status';
end $$;
grant execute on function pg_temp.actor(integer),pg_temp.org(),pg_temp.staff(integer),pg_temp.who(integer),
 pg_temp.add_work(date,boolean),pg_temp.seal(date) to authenticated;

select ok(not has_function_privilege('anon','public.read_attendance_own_closes(uuid,date)','EXECUTE'),'no anonymous history');
select ok(not has_function_privilege('service_role','public.read_attendance_own_closes(uuid,date)','EXECUTE'),'no service role read');
select ok(not has_function_privilege('authenticated','private.attendance_own_archived_closes(uuid,uuid,date)','EXECUTE'),'no direct archive read');
select ok(not has_table_privilege('authenticated','private.attendance_period_closes','SELECT'),'no base table read');
set local role authenticated;
select pg_temp.actor(1);
select is(public.set_attendance_work_settings(pg_temp.org(),gen_random_uuid(),
  public.read_attendance_work_settings(pg_temp.org())->>'pin','{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-12-01",
  "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status','applied','work rule saved');
do $$
declare d date;
begin
  for n in 0..12 loop
    d:=date '2026-12-01'+n;
    if pg_temp.add_work(d) is distinct from 'applied' or pg_temp.seal(d) is distinct from 'applied' then
      raise exception 'failed to seal %',d;
    end if;
  end loop;
end $$;
select is(pg_temp.add_work('2026-12-13',true),'applied','added 15 minutes');
select is(pg_temp.seal('2026-12-13'),'applied','reclosed final day');
select is(public.read_attendance_own_closes(pg_temp.org())->'entries','[]'::jsonb,'office owner of same name cannot read another person');
select pg_temp.actor(2);
select set_config('test.active',public.read_attendance_own_closes(pg_temp.org())::text,true);
select is(jsonb_array_length(current_setting('test.active')::jsonb->'entries'),13,'twelve distinct period starts and all their versions');
select is((current_setting('test.active')::jsonb#>'{entries,0}')-'sealedAt',
 '{"revision":2,"start":"2026-12-13","end":"2026-12-14","workedSeconds":4500}'::jsonb,'only local time and dates of the corrected seal');
select is((current_setting('test.active')::jsonb#>'{entries,1}')-'sealedAt',
 '{"revision":1,"start":"2026-12-13","end":"2026-12-14","workedSeconds":3600}'::jsonb,'original time immutable without note or identifiers');
select is(current_setting('test.active')::jsonb->>'before','2026-12-02','older period cursor');
select is(public.read_attendance_own_closes(pg_temp.org(),'2026-12-02')#>>'{entries,0,start}','2026-12-01','last earlier day');
select is(public.read_attendance_own_closes(pg_temp.org(),'2026-12-02')->>'before',null,'no more pages');
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org(),'infinity')$$,'22023','invalid_date','finite cursor');
select pg_temp.actor(1);
select public.set_attendance_office(pg_temp.org(),0,false,true,false);
select pg_temp.actor(2);
select is(public.read_attendance_own_closes(pg_temp.org()),current_setting('test.active')::jsonb,'same signed-in history during stop');
select set_config('request.jwt.claims',(auth.jwt()||'{"client_id":"external"}'::jsonb)::text,true);
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org())$$,'42501','attendance_denied','OAuth not eligible');
select pg_temp.actor(3);
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org())$$,'42501','attendance_denied','other office denied');
select pg_temp.actor(4);
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org())$$,'42501','attendance_denied','no linked staff denied');
reset role;
select pg_temp.actor(1);
update public.staffs set user_id=pg_temp.who(4) where id=pg_temp.staff(2);
select pg_temp.actor(4);
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org())$$,'42501','attendance_denied','unchecked replacement denied');
select pg_temp.actor(1);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(2),0,
 (select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(2)),
 null,null,null,false,false,true,false);
set local role authenticated;
select pg_temp.actor(4);
select is(public.read_attendance_access(pg_temp.org())->>'own','true','replacement has current ordinary roster rights');
select is(public.read_attendance_own_closes(pg_temp.org())->'entries','[]'::jsonb,'reconfirmed replacement cannot inherit old sealed work');
select pg_temp.actor(2);
select throws_ok($$select public.read_attendance_own_closes(pg_temp.org())$$,'42501','attendance_denied','former holder no longer linked');
reset role;
select * from finish();
rollback;
