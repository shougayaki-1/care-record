-- #281 / #293. Verified assignments must use the real bounds of
-- preceding duties, without granting any access to another office.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('28157000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 select pg_temp.w(i),pg_temp.w(0),'authenticated','authenticated','prior-'||i||'@example.invalid','x',now(),now(),now()
 from unnest(array[1,11]) i;
insert into public.profiles(id,name) select pg_temp.w(i),'Manager '||i from unnest(array[1,11]) i on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.w(2),'Office A'),(pg_temp.w(12),'Office B');
insert into public.organization_members(organization_id,user_id,role)
 values(pg_temp.w(2),pg_temp.w(1),'owner'),(pg_temp.w(12),pg_temp.w(11),'owner');
insert into public.staffs(id,organization_id,user_id,name)
 values(pg_temp.w(3),pg_temp.w(2),pg_temp.w(1),'Local A'),(pg_temp.w(13),pg_temp.w(12),null,'Local B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'prior-hash-'||i,'prior-session-'||i,pg_temp.w(i),now(),now()+interval '1 hour' from unnest(array[1,11]) i;
create function pg_temp.login(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.w(n),'role','authenticated',
  'session_id','prior-session-'||n)::text,true)
$$;
create function pg_temp.rules(o int) returns text language sql as $$
 select public.set_attendance_work_settings(pg_temp.w(o),gen_random_uuid(),
  public.read_attendance_work_settings(pg_temp.w(o))->>'pin',
  '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
    "weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status'
$$;
create function pg_temp.staff(s int,d date,e date) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(s-1),d,e,false,pg_temp.w(s)::text)#>'{staff,0}'
$$;
create function pg_temp.period(s int,d date,e date) returns jsonb language sql as $$
 select pg_temp.staff(s,d,e)->'period'
$$;
create function pg_temp.seal(s int,d date,e date) returns jsonb language sql as $$
 select public.close_attendance_period(pg_temp.w(s-1),pg_temp.w(s),d,e,p->>'pin',gen_random_uuid(),
    coalesce(p#>>'{history,0,id}',''),'Confirmed the corrected evidence')
 from (select pg_temp.period(s,d,e) p) q
$$;
create function pg_temp.event(s int,d date,cmd jsonb) returns jsonb language sql as $$
 select public.record_attendance_event(pg_temp.w(s-1),pg_temp.w(s),d,gen_random_uuid(),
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
 ref:=(public.save_internal_work_idempotent(pg_temp.w(s-1),pg_temp.w(s),gen_random_uuid(),
    'Overnight meeting','meeting',(d+a) at time zone 'Asia/Tokyo',
    (d+1+b) at time zone 'Asia/Tokyo',round(extract(epoch from (d+1+b)-(d+a))/3600,2),'Synthetic evidence')->>'id')::uuid;
 select x->>'pin' into strict pin from jsonb_array_elements(
   public.read_attendance_internal(pg_temp.w(s-1),d,d+1,pg_temp.w(s))) x where x->>'id'=ref::text;
 return public.review_attendance_internal(pg_temp.w(s-1),pg_temp.w(s),ref,gen_random_uuid(),pin,
   '{"verb":"approve"}')->>'status';
end $$;
create function pg_temp.pending(s int,d date,a time,b time) returns uuid language sql as $$
 select (public.save_internal_work_idempotent(pg_temp.w(s-1),pg_temp.w(s),gen_random_uuid(),
    'Daytime meeting','meeting',(d+a) at time zone 'Asia/Tokyo',
    (d+b) at time zone 'Asia/Tokyo',round(extract(epoch from b-a)/3600,2),'Synthetic evidence')->>'id')::uuid
$$;
create function pg_temp.review(s int,d date,ref uuid) returns text language sql as $$
 select public.review_attendance_internal(pg_temp.w(s-1),pg_temp.w(s),ref,gen_random_uuid(),x->>'pin',
   '{"verb":"approve"}')->>'status'
 from jsonb_array_elements(public.read_attendance_internal(pg_temp.w(s-1),d,d+1,pg_temp.w(s))) x
 where x->>'id'=ref::text
$$;
grant execute on function pg_temp.pending(int,date,time,time),pg_temp.review(int,date,uuid),pg_temp.w(int),pg_temp.login(int),pg_temp.rules(int),pg_temp.staff(int,date,date),
 pg_temp.period(int,date,date),pg_temp.seal(int,date,date),pg_temp.event(int,date,jsonb),
 pg_temp.work(int,date,int,int),pg_temp.overnight(int,date,time,time) to authenticated;

select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_preceding_day(uuid,uuid,date)','execute')),
 'earlier assignment calculations remain private');

set local role authenticated;
select pg_temp.login(11);
select is(pg_temp.rules(12),'applied','independent B manager registers rules');
select pg_temp.login(1);
select is(pg_temp.rules(2),'applied','A registers the same rules');
select public.set_attendance_staff(pg_temp.w(2),pg_temp.w(3),0,0,'2026-11-16',null,null,false,false,false,false);
reset role;
insert into private.attendance_v2_identity_employers
 values(pg_temp.w(80),now()-interval '8 days',now()-interval '7 days',pg_temp.w(1),pg_temp.w(90));
insert into private.attendance_v2_identity_people
 values(pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(1),pg_temp.w(91));
insert into private.attendance_v2_identity_staff
 values(pg_temp.w(82),pg_temp.w(80),pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(1),pg_temp.w(92));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
 legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.w(n),pg_temp.w(80),pg_temp.w(s),pg_temp.w(o),pg_temp.w(l),pg_temp.w(a),pg_temp.w(e),'approved',
 case n when 87 then date '2026-11-28' when 88 then date '2026-11-29'
   when 89 then date '2026-12-12' else date '2026-11-16' end,
 case n when 86 then date '2026-11-28' when 87 then date '2026-11-29'
   when 88 then date '2026-12-12' when 89 then date '2026-12-13' end,
 now()-interval '7 days',now()-interval '6 days',pg_temp.w(1),pg_temp.w(93)
from (values
 ('employer',80,null::int,null::int,null::int,null::int,null::int),('staff',82,82,null,null,null,null),
 ('account',83,82,null,null,1,null),('employment',84,82,null,null,null,null),('assignment',86,82,2,3,null,84),
 ('assignment',87,82,12,13,null,84),('assignment',88,82,2,3,null,84),('assignment',89,82,12,13,null,84)
) x(k,n,s,o,l,a,e);
set local role authenticated;
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-11-17'+i,32400,61200)='applied'),3::bigint,'three confirmed dates');
select is(pg_temp.work(3,'2026-11-20',32400,46800),'applied','four hours on Friday');
select is(pg_temp.seal(3,'2026-11-20','2026-11-21')->>'status','applied',
 'the unconfirmed first day cannot add a fictional second allowance to 28 hours');
reset role;
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-11-15')->>'status','excluded',
 'no employment exists on the preceding Sunday');
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-11-16')->'sources','[]'::jsonb,
 'no continuing work on the first Monday');
select is(private.attendance_preceding_day(pg_temp.w(81),pg_temp.w(82),'2026-11-16')->'sources',null::jsonb,
 'an unrelated employer gets no intervals for this worker');
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(83),'2026-11-16')->'sources',null::jsonb,
 'the account is not a second worker');
set local role authenticated;
select is(pg_temp.event(3,'2026-11-16','{"verb":"submit","kind":"nonwork"}')->>'status','applied',
 'A settles the unrelated Monday');
select is(pg_temp.event(3,'2026-11-21','{"verb":"submit","kind":"nonwork"}')->>'status','applied',
 'A settles the first Saturday');

-- Saturday at B depends on the actual prior duty at A. There is no
-- mandate for B to inspect A's individual dates, records or staff.
select is(pg_temp.overnight(3,'2026-11-23','22:00','06:00'),'applied','A approves a night duty');
select set_config('prior.internal',pg_temp.pending(3,'2026-11-24','10:00','18:00')::text,true);
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-11-25'+i,32400,61200)='applied'),3::bigint,'A reports the next 24 hours');
reset role;
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-11-24')->'sources',
 '[{"continued":false,"starts":36000,"ends":64800,"state":"pending"}]'::jsonb,
 'only an interval and its classification enter the private bound');
set local role authenticated;
select pg_temp.login(11);
select throws_ok($$select pg_temp.staff(3,'2026-11-24','2026-11-25')$$,'42501','attendance_denied',
 'B has no A work read');
select is(pg_temp.work(13,'2026-11-28',32400,46800),'applied','Saturday at B contributes four hours');
select ok(pg_temp.period(13,'2026-11-28','2026-11-29') @>
 '{"status":"held","reason":"prior_week","checkDate":null,"officeOnly":true,"additionalWeeklySeconds":null}'::jsonb,
 'real pending work at A still blocks the dependent B week without exposing the time or date');
select ok((select r not like '%'||current_setting('prior.internal')||'%' and r not like '%'||pg_temp.w(3)::text||'%'
 and r not like '%Synthetic evidence%' and r not like '%Daytime meeting%' and r not like '%2026-11-24%'
 from (select pg_temp.staff(13,'2026-11-28','2026-11-29')::text r) q),'no A record, staff id, narrative or source date in B');
select is(pg_temp.seal(13,'2026-11-28','2026-11-29')->>'reason','prior_week','no zero overtime close while approval is pending');
select pg_temp.login(1);
select is(pg_temp.review(3,'2026-11-24',current_setting('prior.internal')::uuid),'applied','A approves the separate daytime duty');
select pg_temp.login(11);
select is(pg_temp.seal(13,'2026-11-28','2026-11-29')->>'status','applied','B can now close Saturday');
select ok(pg_temp.period(13,'2026-11-28','2026-11-29')#>'{history,0}' @>
 '{"current":true,"workedSeconds":14400,"overtimeSeconds":null,"officeOnly":true}'::jsonb,
 'the B reader only sees its own four hours in history');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(13),'2026-11-28','2026-11-29')
 @> '{"status":"ready","additionalWeeklySeconds":14400}'::jsonb,'the protected payroll basis receives all four overtime hours');

-- Even without an approved incoming interval, a pending overnight
-- original from a holiday can affect the next calendar week.
set local role authenticated;
select pg_temp.login(1);
select set_config('prior.night',(public.save_internal_work_idempotent(pg_temp.w(2),pg_temp.w(3),gen_random_uuid(),
 'Night meeting','meeting','2026-11-29 22:00+09','2026-11-30 06:00+09',8,'Synthetic evidence')->>'id'),true);
select is(pg_temp.work(3,'2026-11-30',36000,64800),'applied','Monday has separate daytime work');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-12-01'+i,32400,61200)='applied'),3::bigint,'24 further hours before Friday');
select is(pg_temp.work(3,'2026-12-04',32400,46800),'applied','four Friday hours');
select is(pg_temp.seal(3,'2026-12-04','2026-12-05')->>'reason','prior_week','pending night duty can change the weekly bound');
reset role;
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-11-30')->'sources',
 '[{"continued":true,"starts":0,"ends":21600,"state":"pending"}]'::jsonb,'the pending night is clipped to its six incoming hours');

-- Explicit manual continuation is included by its exact event id,
-- without carrying that id or the applicant's reason into B.
set local role authenticated;
select public.set_attendance_office(pg_temp.w(2),0,true,true,true);
select is(pg_temp.work(3,'2026-12-07',79200,86400),'applied','A duty ends at midnight');
select is(pg_temp.work(3,'2026-12-08',36000,64800),'applied','A has a new Tuesday duty');
select is((select public.record_attendance_event(pg_temp.w(2),pg_temp.w(3),'2026-12-08',gen_random_uuid(),d->>'pin',true,
  jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
    'reason','Joined duty','continuityPin',d->>'previousDutyPin'))->>'state'
  from (select public.read_attendance_work(pg_temp.w(2),'2026-12-08','2026-12-09',true,pg_temp.w(3)::text)
     #>'{staff,0,days,0}' d) q),'pending','employee submits an explicit continuation');
select is((select count(*) from generate_series(0,2) i where
 pg_temp.work(3,date '2026-12-09'+i,32400,61200)='applied'),3::bigint,'another three dates at A');
reset role;
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-12-08')->'sources',
 '[{"continued":true,"starts":0,"ends":21600,"state":"pending"}]'::jsonb,'the exact pending manual interval enters privately');
set local role authenticated;
select pg_temp.login(11);
select is(pg_temp.work(13,'2026-12-12',32400,46800),'applied','B confirms another four hours');
select is(pg_temp.seal(13,'2026-12-12','2026-12-13')->>'reason','prior_week','the manual continuation is material to B');
select pg_temp.login(1);
select is(pg_temp.event(3,'2026-12-08',jsonb_build_object('verb','approve','eventId',
 pg_temp.staff(3,'2026-12-08','2026-12-09')#>>'{days,0,pending,0}'))->>'state','confirmed','A approves the continuation');
reset role;
select is(private.attendance_preceding_day(pg_temp.w(80),pg_temp.w(82),'2026-12-08')->'sources','[]'::jsonb,
 'a completed event no longer counts as pending');
select * from finish();
rollback;
