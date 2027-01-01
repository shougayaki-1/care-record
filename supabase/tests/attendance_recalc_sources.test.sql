-- #455 / #288. Official shift replacement and a correction to an opening
-- month. Both must invalidate earlier results through ordinary Web actions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
create function pg_temp.k(i int) returns uuid immutable strict language sql as $$
  select ('45530000-0000-4000-a000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.login() returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub',pg_temp.k(1),'role','authenticated',
      'session_id','recalc-source-session')::text,true)
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
  values(pg_temp.k(1),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'recalc-source@example.invalid','x',now(),now(),now());
insert into public.profiles(id,name) values(pg_temp.k(1),'Synthetic owner') on conflict do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
  values('recalc-source-hash','recalc-source-session',pg_temp.k(1),now(),now()+interval '1 hour');
insert into public.organizations(id,name) values(pg_temp.k(11),'Synthetic office');
insert into public.organization_members(id,organization_id,user_id,role)
  values(pg_temp.k(31),pg_temp.k(11),pg_temp.k(1),'owner');
insert into public.staffs(id,organization_id,name,user_id)
  select pg_temp.k(i),pg_temp.k(11),'同姓同名',case when i=21 then pg_temp.k(1) end from generate_series(21,23) i;
insert into public.clients(id,organization_id,name) values(pg_temp.k(30),pg_temp.k(11),'Synthetic client');
create function pg_temp.day(s int,d date) returns jsonb language sql as $$
  select public.read_attendance_work(pg_temp.k(11),d,d+1,false,pg_temp.k(s)::text)#>'{staff,0,days,0}'
$$;
create function pg_temp.work(s int,d date,cmd jsonb) returns text language sql as $$
  select public.record_attendance_event(pg_temp.k(11),pg_temp.k(s),d,gen_random_uuid(),
    pg_temp.day(s,d)->>'pin',false,cmd)->>'status'
$$;
create function pg_temp.segments(s int,start_at timestamptz) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('start_at',start_at+i*interval '1 hour',
    'end_at',start_at+(i+1)*interval '1 hour','staffs',jsonb_build_array(jsonb_build_object('staff_id',pg_temp.k(s))))
    order by i) from generate_series(0,1) i
$$;
grant execute on function pg_temp.k(int),pg_temp.login(),pg_temp.day(int,date),pg_temp.work(int,date,jsonb),
  pg_temp.segments(int,timestamptz) to authenticated;

-- Two segments on the old day end exactly at midnight. No whole-shift
-- assignment can supply the old scope after the parent rows are gone.
set local role authenticated;
select pg_temp.login();
select set_config('test.shift',public.create_shift_with_segments_atomic(pg_temp.k(11),jsonb_build_object(
  'client_id',pg_temp.k(30),'start_at','2026-10-01 22:00+09','end_at','2026-10-02 08:00+09',
  'segments',pg_temp.segments(21,'2026-10-01 22:00+09')))::text,true);
-- An independent assignment edit clears the usual whole-shift mirror.
select public.replace_shift_staffs_atomic(current_setting('test.shift')::uuid,'{}'::uuid[]);
select is(pg_temp.day(21,'2026-10-01')->>'plannedSeconds','7200','both original segments visible to attendance');
select is((select count(*) from generate_series(21,23) s cross join generate_series(0,1) d
  where public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(s),date '2026-10-01'+d,'time',
    gen_random_uuid())#>>'{periods,0,state}'='held'),6::bigint,'monitor two days for each of three namesakes');
reset role;
select ok(not exists(select from public.shift_staffs where shift_id=current_setting('test.shift')::uuid),
  'the previous employee is assigned only through the old segments');
create temp view jobs as select t.worker_id,t.period_start,p.generation,p.state,p.reason,p.checked_at
  from private.attendance_v2_recalc_targets t join private.attendance_recalc_progress p using(target_id)
  where t.organization_id=pg_temp.k(11) and t.employer_id is null and t.effect='time';
create temp view notices as select source_key,worker_id,effective_from,effective_until
  from private.attendance_v2_dependency_receipts where source_kind='schedule' and local_tx is not null
    and organization_id=pg_temp.k(11);
select ok((select count(*)=1 and bool_and(worker_id=pg_temp.k(21) and effective_from='2026-10-01'
  and effective_until='2026-10-02') from notices),'initial assignments collapse to the exact day, not the parent overnight range');
create temp table quiet as select * from jobs where (worker_id,period_start) not in
  ((pg_temp.k(21),date '2026-10-01'),(pg_temp.k(22),date '2026-10-02'));
create temp table before_replace as table notices;
set local role authenticated;
select public.replace_shift_segments(pg_temp.k(11),current_setting('test.shift')::uuid,
  pg_temp.segments(22,'2026-10-02 00:00+09'));
select is(pg_temp.day(21,'2026-10-01')->>'plannedSeconds','0','old schedule removed');
select is(pg_temp.day(22,'2026-10-02')->>'plannedSeconds','7200','replacement schedule visible');
reset role;
select results_eq($$select worker_id,effective_from,effective_until from notices
  where source_key not in (select source_key from before_replace) order by 1$$,
  $$values (pg_temp.k(21),date '2026-10-01',date '2026-10-02'),
           (pg_temp.k(22),date '2026-10-02',date '2026-10-03')$$,
  'cascade preserves old assignment; only one notice for each staff/day');
select is((select count(*) from jobs where state='queued'),2::bigint,'two affected days queued');
select ok(not exists(table quiet except table jobs),'other staff and adjacent dates keep their generation');
select set_config('request.jwt.claims','{}',true);
select is(private.attendance_v2_period_tick(8)->>'processed','2','worker rereads both changed days');
select is((select reason from jobs where worker_id=pg_temp.k(21) and period_start='2026-10-01'),
  'unconfirmed','previous provider no longer has an unpaid schedule hint');
select is((select reason from jobs where worker_id=pg_temp.k(22) and period_start='2026-10-02'),
  'planned','new provider has only the plan, not paid time');
create temp table settled as table jobs;
set local role authenticated;
select pg_temp.login();
select throws_ok($$select public.replace_shift_segments(pg_temp.k(11),current_setting('test.shift')::uuid,
  pg_temp.segments(99,'2026-10-02 01:00+09'))$$,'P0001','staff outside organization','invalid assignment rejected');
reset role;
select ok(not exists(table settled except table jobs) and (select count(*)=3 from notices),
  'a rejected replacement rolls back the old assignment notice and progress together');
set local role authenticated;
select public.replace_shift_segments(pg_temp.k(11),current_setting('test.shift')::uuid,
  pg_temp.segments(22,'2026-10-02 02:00+09'));
reset role;
select ok((select count(*)=4 from notices) and (select count(*)=1 and bool_and(worker_id=pg_temp.k(22)
  and period_start='2026-10-02') from jobs where state='queued'),
  'editing the same two segments registers one fresh notice and one target');

-- Switching between a segmented and a whole-shift plan cannot leak a
-- stale assignment or lose the previous whole-shift provider.
set local role authenticated;
select public.replace_shift_segments(pg_temp.k(11),current_setting('test.shift')::uuid,'[]'::jsonb);
select public.replace_shift_staffs_atomic(current_setting('test.shift')::uuid,array[pg_temp.k(23)]);
select is(pg_temp.day(23,'2026-10-02')->>'plannedSeconds','28800','whole shift spans both days');
reset role;
select set_config('request.jwt.claims','{}',true);
select is(private.attendance_v2_period_tick(8)->>'processed','3',
  'one removed segment day and the two directly assigned dates, no redundant mirror');
set local role authenticated;
select pg_temp.login();
select public.replace_shift_segments(pg_temp.k(11),current_setting('test.shift')::uuid,
  pg_temp.segments(21,'2026-10-01 22:00+09'));
select is(pg_temp.day(23,'2026-10-02')->>'plannedSeconds','0','first segment supersedes the whole shift');
reset role;
select results_eq($$select worker_id,period_start from jobs where state='queued' order by 1,2$$,
  $$values (pg_temp.k(21),date '2026-10-01'),(pg_temp.k(23),date '2026-10-01'),
           (pg_temp.k(23),date '2026-10-02')$$,'both old whole-shift days and only the new segment day');

-- Existing certified opening. No test inserts a dependency receipt or
-- resets the validity check. The correction goes through record_attendance_event.
insert into private.attendance_v2_identity_employers
 values(pg_temp.k(80),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),pg_temp.k(90));
insert into private.attendance_v2_identity_people
 values(pg_temp.k(81),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),pg_temp.k(91));
insert into private.attendance_v2_identity_staff
 values(pg_temp.k(82),pg_temp.k(80),pg_temp.k(81),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),pg_temp.k(92));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
 legacy_staff_id,actor_id,employment_contract_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.k(n),pg_temp.k(80),pg_temp.k(s),pg_temp.k(o),pg_temp.k(l),pg_temp.k(a),pg_temp.k(e),'approved',
 '2026-11-01',now()-interval '7 days',now()-interval '6 days',pg_temp.k(1),gen_random_uuid()
from (values
 ('employer',80,null::int,null::int,null::int,null::int,null::int),('staff',82,82,null,null,null,null),
 ('account',83,82,null,null,1,null),('employment',84,82,null,null,null,null),
 ('assignment',86,82,11,21,null,84)
) x(k,n,s,o,l,a,e);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
 assignment_version,employment_version,scope_basis_id,valid_from,valid_until,active)
values(pg_temp.k(130),pg_temp.k(11),pg_temp.k(80),pg_temp.k(129),'worker',pg_temp.k(82),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(86)),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(84)),
 pg_temp.k(140),'2026-11-01','2099-01-01',true);
set local role authenticated;
select is(public.set_attendance_work_settings(pg_temp.k(11),gen_random_uuid(),
 public.read_attendance_work_settings(pg_temp.k(11))->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01","weekStart":0,"weeklyHours":40,
 "premiumStart":1,"holiday":0}')->>'status','applied','ordinary work rules');
select is(pg_temp.work(21,'2026-11-02','{"verb":"submit","kind":"work","start":32400,"end":64800,
 "reason":"Documented work"}'),'applied','the earlier month has nine hours of work');
select is((select count(*) from generate_series(0,1) i where pg_temp.work(21,date '2026-11-29'+i,
 '{"verb":"submit","kind":"nonwork"}')='applied'),2::bigint,'the earlier week is fully confirmed');
select is((select count(*) from generate_series(0,4) n where pg_temp.work(21,date '2026-12-01'+n,
 '{"verb":"submit","kind":"work","start":3600,"end":82800,"reason":"Documented work"}')='applied'),5::bigint,
 'the current period has seventy overtime hours');
reset role;
insert into private.attendance_v2_work_agreements(agreement_id,organization_id,employer_id,worker_id,binding_version,
 mode_version,evidence,approved_by,approved_at,active,period_from,period_until,general_limits,
 annual_from,annual_cap,opening_basis,year_overtime,previous_combined)
select pg_temp.k(142),pg_temp.k(11),pg_temp.k(80),pg_temp.k(82),version,1,pg_temp.k(143),pg_temp.k(1),
 statement_timestamp(),true,'2026-12-01','2026-12-06',true,'2026-11-01',540000,pg_temp.k(144),342000,array[342000]
 from private.attendance_v2_privilege_bindings where binding_id=pg_temp.k(130);
create function pg_temp.cap(own boolean) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.k(11),'2026-12-01','2026-12-06',own,pg_temp.k(21)::text)
  #>'{staff,0,limits,0}'
$$;
grant execute on function pg_temp.cap(boolean) to authenticated;
set local role authenticated;
select is(pg_temp.cap(false)->'alerts','["cap"]'::jsonb,'certified opening visible before a correction');
select is(pg_temp.work(22,'2026-11-02','{"verb":"submit","kind":"work","start":32400,"end":61200,
 "reason":"Unrelated work"}'),'applied','namesake in the same month');
select is(pg_temp.cap(true)->'alerts','["cap"]'::jsonb,'the namesake does not invalidate this employee');
select is(pg_temp.work(21,'2026-11-02','{"verb":"submit","kind":"subtract","start":61200,"end":64800,
 "reason":"Earlier finish"}'),'applied','shorten the previous month through ordinary attendance');
select is(pg_temp.day(21,'2026-11-02')->>'workedSeconds','28800','corrected day is eight hours');
reset role;
select is((select count(*) from private.attendance_v2_dependency_receipts h
 join private.attendance_v2_work_agreements a on a.organization_id=h.organization_id
 where a.agreement_id=pg_temp.k(142) and h.worker_id=pg_temp.k(21) and h.local_tx is not null
   and h.source_kind='actual' and h.effect='time' and h.captured_at>a.approved_at
   and h.effective_from='2026-11-02' and h.effective_until='2026-11-03'),1::bigint,
 'the ordinary correction created its own prior-month receipt');
select ok((select private.attendance_limit_checks(r,pg_temp.k(21),252000,0)
 @> '{"average2":null,"annual":null}'::jsonb from private.attendance_v2_work_agreements r
 where agreement_id=pg_temp.k(142)), 'both rolling and annual checks now require a refreshed opening');
set local role authenticated;
select ok(pg_temp.cap(false) @> '{"alerts":[],"incomplete":true}'::jsonb and pg_temp.cap(false)->'alerts'='[]'::jsonb,
 'the manager stops seeing the obsolete opening warning and sees missing evidence');
select ok(pg_temp.cap(true) @> '{"alerts":[],"incomplete":true}'::jsonb and pg_temp.cap(true)->'alerts'='[]'::jsonb,
 'the same correction reaches the worker');
reset role;
select * from finish();
rollback;
