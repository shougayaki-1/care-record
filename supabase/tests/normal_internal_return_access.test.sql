-- #281. A contact retained for published pay is not a current work author.
-- Use the original entry flow, a real return, and the same actor at two offices.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('28153000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (current_timestamp at time zone 'Asia/Tokyo')::date
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claims',jsonb_build_object(
    'role','authenticated','sub',pg_temp.id(n),'session_id','internal-return-'||n)::text,true)
$$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at)
 select pg_temp.id(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'internal-return-'||i||'@example.invalid',now(),now(),now() from generate_series(1,2) i;
insert into public.profiles(id,name)
 select pg_temp.id(i),'Synthetic actor '||i from generate_series(1,2) i on conflict(id) do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'internal-return-hash-'||i,'internal-return-'||i,pg_temp.id(i),now(),now()+interval '1 hour'
 from generate_series(1,2) i;
insert into public.organizations(id,name)
 select pg_temp.id(i),'Synthetic office '||i from generate_series(11,12) i;
insert into public.organization_members(organization_id,user_id,role)
 select pg_temp.id(i),pg_temp.id(n),case when n=1 then 'owner' else 'member' end
 from generate_series(11,12) i cross join generate_series(1,2) n;
insert into public.staffs(id,organization_id,user_id,name)
 select pg_temp.id(i+10),pg_temp.id(i),pg_temp.id(2),'Synthetic worker' from generate_series(11,12) i;
insert into public.organization_roles(id,organization_id,name,permissions)
 select pg_temp.id(i+20),pg_temp.id(i),'Internal work',
  '{"internalWork":{"create":"assigned","view":"assigned"}}'::jsonb from generate_series(11,12) i;
insert into public.organization_member_roles(organization_id,user_id,role_id)
 select pg_temp.id(i),pg_temp.id(2),pg_temp.id(i+20) from generate_series(11,12) i;

create function pg_temp.rows_for(i integer,own boolean default false) returns jsonb language sql as $$
 select public.read_attendance_internal(pg_temp.id(i),pg_temp.today()-10,pg_temp.today()-9,pg_temp.id(i+10),own)
$$;
create function pg_temp.submit(i integer) returns text language sql as $$
 select public.save_internal_work_idempotent(pg_temp.id(i),pg_temp.id(i+10),gen_random_uuid(),'Training','meeting',
   (pg_temp.today()-10+time '09:00') at time zone 'Asia/Tokyo',
   (pg_temp.today()-10+time '10:00') at time zone 'Asia/Tokyo',1,'')->>'id'
$$;
create function pg_temp.review(i integer,verb text,request_id integer,saved_pin text default null) returns text language sql as $$
 select public.review_attendance_internal(pg_temp.id(i),pg_temp.id(i+10),current_setting('fixture.record_'||i)::uuid,
   pg_temp.id(request_id),coalesce(saved_pin,pg_temp.rows_for(i)#>>'{0,pin}'),
   case when verb='resubmit' then jsonb_build_object('verb',verb,'reason','Correct time','hours',1,
     'startAt',(pg_temp.today()-10+time '10:00') at time zone 'Asia/Tokyo',
     'endAt',(pg_temp.today()-10+time '11:00') at time zone 'Asia/Tokyo')
   else jsonb_build_object('verb',verb,'reason','Check time') end)->>'status'
$$;
grant execute on function pg_temp.id(int),pg_temp.today(),pg_temp.actor(int),pg_temp.rows_for(int,boolean),
  pg_temp.submit(int),pg_temp.review(int,text,int,text) to authenticated;

set local role authenticated;
select pg_temp.actor(1);
select set_config('fixture.job',public.set_attendance_staff(pg_temp.id(11),pg_temp.id(21),0,0,
  pg_temp.today()-60,pg_temp.today()+5,null,false,false,false,false)::text,true);
select pg_temp.actor(2);
select set_config('fixture.record_11',pg_temp.submit(11),true);
select set_config('fixture.record_12',pg_temp.submit(12),true);
select pg_temp.actor(1);
select is(pg_temp.review(11,'remand',41),'applied','return the original at the first office');
select is(pg_temp.review(12,'remand',42),'applied','return the original at the other office');
select pg_temp.actor(2);
select is(pg_temp.rows_for(11,true)#>>'{0,resubmit}','true','a future departure preserves a current return');
select is(pg_temp.review(11,'resubmit',43),'applied','current author can correct earlier work');
select is(jsonb_array_length(public.read_attendance_work_receipts(pg_temp.id(11),array[pg_temp.id(43)])),
  1,'current author can recover the receipt');
select pg_temp.actor(1);
select is(pg_temp.review(11,'remand',44),'applied','a second return keeps the correction history');
select pg_temp.actor(2);
select set_config('fixture.seen_pin',pg_temp.rows_for(11)#>>'{0,pin}',true);
select is(jsonb_array_length(pg_temp.rows_for(11)#>'{0,history}'),3,'current author sees the complete history');

-- Preserve the source role and membership. Only the employment state changes.
select pg_temp.actor(1);
update public.staffs set archived_at=clock_timestamp() where id=pg_temp.id(21);
select pg_temp.actor(2);
select is(pg_temp.rows_for(11),'[]'::jsonb,'an archived author cannot read the return through the source page');
select pg_temp.actor(1);
update public.staffs set archived_at=null where id=pg_temp.id(21);
select is(pg_temp.rows_for(11)#>>'{0,status}','remanded','the original and its review are preserved');
select public.set_attendance_staff(pg_temp.id(11),pg_temp.id(21),current_setting('fixture.job')::bigint,0,
  pg_temp.today()-60,pg_temp.today(),null,false,false,false,false);
select pg_temp.actor(2);
select is(public.read_attendance_access(pg_temp.id(11))->>'own','false','roster end alone closes self access');
select is(pg_temp.rows_for(11),'[]'::jsonb,'ended employment cannot read returns through the ordinary source page');
select is(pg_temp.rows_for(11,true),'[]'::jsonb,'ended employment cannot read returns through personal attendance');
select is(public.read_attendance_work_receipts(pg_temp.id(11),array[pg_temp.id(43)]),
  '[]'::jsonb,'a past receipt is not a right to continue');
select throws_ok($$select pg_temp.review(11,'resubmit',45,current_setting('fixture.seen_pin'))$$,
  '42501','internal_denied','a cached form cannot resubmit after departure');
select is(pg_temp.rows_for(12,true)#>>'{0,resubmit}','true','the other office retains its author');
select is(pg_temp.review(12,'resubmit',46),'applied','the other office permits a past correction');
select pg_temp.actor(1);
select is(pg_temp.rows_for(11)#>>'{0,status}','remanded','the refused correction did not alter the source');
select is(pg_temp.rows_for(11)#>>'{0,pin}',current_setting('fixture.seen_pin'),'the original revision was not replaced');
select is(jsonb_array_length(pg_temp.rows_for(11)#>'{0,history}'),3,'the reviewer still sees the intact history');
select is(pg_temp.review(12,'approve',47),'applied','the other office can still approve the correction');
reset role;
select ok(not exists(select from private.attendance_internal_reviews where request_id=pg_temp.id(45)),
  'refusal created no new review');
select * from finish();
rollback;
