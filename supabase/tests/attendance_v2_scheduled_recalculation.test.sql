-- #455. Real session, ordinary source save and review, then the shared worker.
-- No legacy grants, cut-over rows, cases, approvals or result seeds.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select is(private.attendance_v2_period_tick(0),null::jsonb,'empty batch refused');
select is(private.attendance_v2_period_tick(21),null::jsonb,'excessive batch refused');
select is(private.attendance_v2_period_tick(null),null::jsonb,'missing batch size refused');
select is(private.attendance_v2_period_tick(20),'{"processed":0,"failed":0,"held":0,"changed":0}'::jsonb,
  'no automatic enrollment');
select ok(not exists(select from pg_proc p cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
  where p.pronamespace='private'::regnamespace and p.proname in ('attendance_v2_run_period','attendance_v2_register_contract_period',
    'attendance_v2_sync_report_changes','attendance_v2_recalc_sweep','attendance_v2_recalc_dispatch','attendance_v2_recalc_step')
    and has_function_privilege(r,p.oid,'execute')),'the historic private schedulers have no application grants');
select is((select count(*) from pg_class where oid in ('private.attendance_recalc_progress'::regclass,
  'private.attendance_recalc_recovery'::regclass,'private.attendance_v2_recalc_targets'::regclass,
  'private.attendance_v2_recalc_events'::regclass,'private.attendance_v2_dependency_receipts'::regclass)
  and relrowsecurity and relforcerowsecurity),5::bigint,'receipts, targets, results and cursors enforce RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) a
  where has_table_privilege(a,'private.attendance_recalc_progress','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege(a,'private.attendance_recalc_recovery','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege(a,'private.attendance_v2_period_tick(int)','EXECUTE')
    or has_function_privilege(a,'private.attendance_recalc_run(int)','EXECUTE')
    or exists(select from pg_proc f where f.pronamespace='private'::regnamespace
      and f.proname like 'recalc\_%' and has_function_privilege(a,f.oid,'EXECUTE'))
    or (a<>'authenticated' and (has_function_privilege(a,'public.read_attendance_recalculation(uuid,uuid,date,text)','EXECUTE')
      or has_function_privilege(a,'public.rerun_attendance_calculation(uuid,uuid,date,text,uuid)','EXECUTE')))),
  'no web, import or service execution of the worker, public actions for authenticated only');

create function pg_temp.k(i int) returns uuid immutable language sql as $$
 select ('45510000-0000-4000-a000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.actor(i int) returns void language sql as $$
 select set_config('request.jwt.claims',case when i is null then '{}' else
   json_build_object('sub',pg_temp.k(i),'role','authenticated','session_id','recalc-session-'||i)::text end,true)
$$;
grant execute on function pg_temp.k(int),pg_temp.actor(int) to authenticated;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
  select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
   'recalc-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,3) i;
insert into public.profiles(id,name) select pg_temp.k(i),'Demo '||i from generate_series(1,3) i on conflict do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
  select 'recalc-hash-'||i,'recalc-session-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(1,3) i;
insert into public.organizations(id,name) values(pg_temp.k(11),'Synthetic office'),(pg_temp.k(12),'Independent');
insert into public.organization_members(id,organization_id,user_id,role) values
  (pg_temp.k(31),pg_temp.k(11),pg_temp.k(1),'owner'),
  (pg_temp.k(32),pg_temp.k(11),pg_temp.k(2),'member'),
  (pg_temp.k(33),pg_temp.k(12),pg_temp.k(3),'owner');
insert into public.staffs(id,organization_id,name,user_id) values
  (pg_temp.k(21),pg_temp.k(11),'同姓同名',null),
  (pg_temp.k(22),pg_temp.k(11),'同姓同名',pg_temp.k(1)),
  (pg_temp.k(23),pg_temp.k(12),'同姓同名',pg_temp.k(3));
create temp view jobs as select t.target_id,t.organization_id,t.worker_id,t.effect,t.period_start,t.period_until,
  p.state,p.attempts,p.checked_at,p.generation,p.reason,p.worked_seconds from private.attendance_v2_recalc_targets t
  join private.attendance_recalc_progress p using(target_id) where t.organization_id=pg_temp.k(11);
set local role authenticated;
select pg_temp.actor(1);
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(21),pg_temp.k(40),
 'Meeting','meeting','2026-12-31 23:30+09','2027-01-01 00:30+09',1,'') is not null,'ordinary pending record saved');
reset role;
select is(private.attendance_v2_period_tick(8),null::jsonb,'no user or delegated job');
select pg_temp.actor(null);
select ok((select count(*)=2 and bool_and(state='queued' and worker_id=pg_temp.k(21)) from jobs),
  'registered both JST dates of one unlinked staff member without calculation on save');
select is(private.attendance_v2_period_tick(8)->>'held','2','pending is held, not paid or failed');
select ok((select bool_and(worked_seconds is null and attempts=0) from jobs),'unknown work is not zero');
set local role authenticated;
select pg_temp.actor(1);
select is((select public.review_attendance_internal(pg_temp.k(11),pg_temp.k(21),(record->>'id')::uuid,
  pg_temp.k(41),record->>'pin','{"verb":"approve","breaks":[]}')->>'status'
  from jsonb_array_elements(public.read_attendance_internal(pg_temp.k(11),'2026-12-31','2027-01-02')) record),
  'applied','ordinary internal approval is sufficient');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(8)->>'changed','2','two half-hours recognized without a second approval');
select ok((select count(*)=2 and bool_and(state='current' and worked_seconds=1800) from jobs),
  'approved overnight work appears exactly once on each day');
select ok((select count(*)=2 and bool_and(local_tx is not null) from private.attendance_v2_dependency_receipts
    where organization_id=pg_temp.k(11)) and not exists(select from private.attendance_v2_recalc_targets
    where organization_id=pg_temp.k(11) and employer_id is not null)
    and not exists(select from private.attendance_v2_contract_periods where organization_id=pg_temp.k(11)),
  'ordinary save and approval do not also register a legacy receipt, target or contract scan');
select is(private.attendance_v2_period_tick(20)->>'processed','0','unchanged tick does no work');

set local role authenticated;
select pg_temp.actor(1);
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time',pg_temp.k(42))
  #>>'{periods,0,workedSeconds}','1800','targeted recalculation returns the current result');
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time',pg_temp.k(42))
  #>>'{periods,0,state}','current','a lost response can be safely replayed');
select throws_ok($$select public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(22),'2027-01-01','time',pg_temp.k(42))$$,
  '22023','recalc_replay','cannot change the target when replaying');
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(22),'2020-09-01','time',pg_temp.k(43))
  #>>'{periods,0,reason}','unconfirmed','explicit historical request materializes just the requested day');
select throws_ok($$select public.read_attendance_recalculation(pg_temp.k(11),pg_temp.k(23),'2027-01-01','time')$$,
  '42501','attendance_denied','a different office staff ID is denied');
select set_config('test.permissions',public.set_attendance_permissions(pg_temp.k(11),pg_temp.k(32),0,
  jsonb_build_array(jsonb_build_object('permission','attendance','scope','staff','targetId',pg_temp.k(21)),
    jsonb_build_object('permission','payroll_read','scope','staff','targetId',pg_temp.k(22))))::text,true);
select pg_temp.actor(2);
select is(jsonb_array_length(public.read_attendance_recalculation(pg_temp.k(11),null,'2027-01-01','time')->'people'),1,
  'only manager-authorized targets are offered');
select throws_ok($$select public.read_attendance_recalculation(pg_temp.k(11),pg_temp.k(22),'2027-01-01','time')$$,
  '42501','attendance_denied','one staff grant does not expose a namesake');
select throws_ok($$select public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(22),'2027-01-01','payroll',pg_temp.k(44))$$,
  '42501','attendance_denied','a payroll reader cannot request payroll work');
select pg_temp.actor(3);
select throws_ok($$select public.read_attendance_recalculation(pg_temp.k(11),null,'2027-01-01','time')$$,
  '42501','attendance_denied','no cross-office roster or failure list');
reset role;
select pg_temp.actor(null);
select is((select count(*) from public.audit_events where organization_id=pg_temp.k(11)
  and action_type='attendance.recalculation.requested'),2::bigint,'two genuine requests, one audit event each');
select is((select count(*) from private.attendance_v2_recalc_events join jobs using(target_id)
   where status='observed'),2::bigint,
  'unchanged evidence does not append duplicate results');

-- A pause cannot interfere with the original record. No automatic rescan
-- of the unaffected employee or the manually requested historical day.
create temp table quiet as select * from jobs where worker_id=pg_temp.k(22);
set local role authenticated;
select pg_temp.actor(1);
select set_config('test.office',public.set_attendance_office(pg_temp.k(11),0,false,true,false)::text,true);
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(21),pg_temp.k(45),
  'Meeting','meeting','2026-12-29 10:00+09','2026-12-29 11:00+09',1,'') is not null,'ordinary pending record saved');
select throws_ok($$select public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2026-12-29','time',pg_temp.k(46))$$,
  '55000','recalc_paused','manual run disabled while paused');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(8)->>'processed','0','paused office retains pending changes');
set local role authenticated;
select pg_temp.actor(1);
select set_config('test.office',public.set_attendance_office(pg_temp.k(11),current_setting('test.office')::bigint,true,true,false)::text,true);
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(8)->>'processed','1','resume touches only the pending change');
select ok(not exists(table quiet except select * from jobs),'independent target remains unchanged');
-- Exercise an administrative source repair to both the real staff and
-- date. This synthetic rollback-only mutation is not an application path.
update public.internal_work_records set staff_id=pg_temp.k(22),start_at='2026-12-30 10:00+09',
  end_at='2026-12-30 11:00+09' where organization_id=pg_temp.k(11) and status='pending';
select is((select count(*) from jobs where state='queued'),2::bigint,'old and new staff/day both invalidated');
select is(private.attendance_v2_period_tick(8)->>'processed','2','only changed days are retried');
select ok(not exists(table quiet except select * from jobs),'unrelated older period remains untouched');

-- Genuine late setup, without re-saving any original or creating a final pay.
set local role authenticated;
select pg_temp.actor(1);
select set_config('test.office',public.set_attendance_office(pg_temp.k(11),current_setting('test.office')::bigint,true,true,true)::text,true);
select is(public.save_payroll_terms(pg_temp.k(11),pg_temp.k(21),null,null,'2026-12-16',null,'{
  "source":"internal","closingDay":15,"shortMonth":"last","unit":"hour","baseYen":"1200",
  "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
  "premiumBps":[null,null,null,null],"leave":"hold","leaveYen":null,"partial":"actual",
  "rounding":"none","items":[]}',null,pg_temp.k(47))->>'status','recorded','late terms recorded by a real owner');
reset role;
select pg_temp.actor(null);
select is((select count(*) from jobs where effect='payroll' and period_start='2026-12-16' and period_until='2027-01-16'),
  1::bigint,'terms cover the formerly unconfigured dates using a single 15th cut-off');
select is(private.attendance_v2_period_tick(20)->>'failed','0','no failure on missing close or future cut-off');
select ok((select count(*)=1 and bool_and(state='held' and attempts=0) from jobs where effect='payroll'),
  'a precondition hold does not spend retries');
select ok(not exists(select from public.notifications where event_type='attendance.recalculation_failed'),
  'no notification on business holds');
select ok(not exists(select from private.attendance_v2_statements where organization_id=pg_temp.k(11)),
  'the worker has no finalization or publication side effect');

insert into public.clients(id,organization_id,name) values(pg_temp.k(60),pg_temp.k(11),'Synthetic visit');
set local role authenticated;
select pg_temp.actor(1);
select set_config('test.visit',public.save_report_versioned(
  p_organization_id=>pg_temp.k(11),p_client_id=>pg_temp.k(60),p_report_id=>null,p_shift_id=>null,p_segment_id=>null,
  p_start_at=>'2026-09-30 23:00+09',p_end_at=>'2026-10-01 00:30+09',p_status=>'pending',
  p_values=>'{"service_time":1.5}',p_expected_version=>0,p_idempotency_key=>pg_temp.k(61),p_session_id=>'recalc-session-1',
  p_actual_staffs=>jsonb_build_array(jsonb_build_object('staff_id',pg_temp.k(21)),jsonb_build_object('staff_id',pg_temp.k(22)))
)->>'recordId',true);
-- Emulate the next ordinary request after the versioned save's transaction-local capture flag.
set local care_record.skip_version='off';
select public.transition_reports_authorized(pg_temp.k(11),array[current_setting('test.visit')::uuid],'approve');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(8)->>'changed','4','both approved providers on both calendar dates');
select set_config('test.visit_pin',private.attendance_day(pg_temp.k(11),pg_temp.k(21),'2026-09-30')->>'pin',true);

set local role authenticated;
select pg_temp.actor(1);
select is(public.record_attendance_visit_claim(pg_temp.k(11),pg_temp.k(21),'2026-09-30',
  current_setting('test.visit')::uuid,pg_temp.k(62),current_setting('test.visit_pin'),3600,1800,'Synthetic charge')->>'status',
  'applied','legitimate visit charge reconciliation succeeds');
reset role;
select pg_temp.actor(null);
select is((select count(*) from jobs where state='queued'),4::bigint,
  'one claim refreshes both actual providers and both dates');
select is(private.attendance_v2_period_tick(8)->>'changed','4','visit reconciliation refreshes exactly four observations');
select ok((select count(*)=4 and sum(worked_seconds)=10800 from jobs
  where period_start in ('2026-09-30','2026-10-01') and state='current'),
  'claim and office burden do not double count either provider');
insert into public.staffs(id,organization_id,name) values(pg_temp.k(24),pg_temp.k(11),'Replacement provider');
update public.report_actual_staffs set staff_id=pg_temp.k(24)
  where report_id=current_setting('test.visit')::uuid and staff_id=pg_temp.k(21);
select ok((select count(*)=4 and bool_and(worker_id in (pg_temp.k(21),pg_temp.k(24)))
  from jobs where state='queued'),'the old and replacement providers change, the unchanged provider does not');
select is(private.attendance_v2_period_tick(8)->>'held','4','an unproven repair is never counted as approved work');

-- Fail only the result write for one real day. Recovery uses the same worker
-- and queue as above; the fault is scoped to this rollback-only transaction.
create function pg_temp.block_result() returns trigger language plpgsql as $$
begin
  if new.state='current' and exists(select from jobs where target_id=new.target_id and period_start='2027-01-01') then
    raise exception 'synthetic database error' using errcode='22012';
  end if;
  return new;
end $$;
create trigger test_recalc_fault before update on private.attendance_recalc_progress
 for each row execute function pg_temp.block_result();
select private.recalc_mark(target_id) from jobs where period_start='2027-01-01';
do $$
begin
  for i in 1..4 loop
    update private.attendance_recalc_progress set due_at=clock_timestamp()-interval '1 second' where due_at is not null and state='retry';
    perform private.attendance_v2_period_tick(8);
  end loop;
end $$;
select ok((select state='retry' and attempts=4 from jobs where period_start='2027-01-01'),
  'a transient error backs off and remains retryable');
select ok(not exists(select from public.notifications where event_type='attendance.recalculation_failed'),
  'no alert for recoverable errors');
update private.attendance_recalc_progress set due_at=clock_timestamp()-interval '1 second' where state='retry';
select is(private.attendance_v2_period_tick(8)->>'failed','1','fifth unsuccessful attempt recorded');
select ok((select count(*)=1 and bool_and(user_id=pg_temp.k(1) and resource_id is null
  and link_url='/app/attendance-v2/recalculation' and content not like '%22012%')
  from public.notifications where event_type='attendance.recalculation_failed'),
  'single generic notification only to an active office owner');
select is(private.attendance_v2_period_tick(8)->>'processed','0','exhausted attempts are not retried in a loop');
set local role authenticated;
select pg_temp.actor(2);
select ok((select item#>>'{periods,0,state}'='failed'
   and item#>>'{periods,0,reason}' is null and item::text not like '%22012%'
   and item->'failures'=jsonb_build_array(jsonb_build_object('staff',pg_temp.k(21),'day','2027-01-01','effect','time'))
  from (select public.read_attendance_recalculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time') item) r),
  'a manager rereads only authorized failures without a database error');
select pg_temp.actor(1);
select public.set_attendance_permissions(pg_temp.k(11),pg_temp.k(32),current_setting('test.permissions')::bigint,
  jsonb_build_array(jsonb_build_object('permission','attendance','scope','staff','targetId',pg_temp.k(22))));
select pg_temp.actor(2);
select is(public.read_attendance_recalculation(pg_temp.k(11),null,'2027-01-01','time')->'failures','[]'::jsonb,
  'changing scope hides an old failure immediately');
select throws_ok($$select public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time',pg_temp.k(90))$$,
  '42501','attendance_denied','an old retry link gives no remaining authority');
select pg_temp.actor(1);
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time',pg_temp.k(91))
  #>>'{periods,0,state}','failed','the latest authorized failed retry is visible');
reset role;
select pg_temp.actor(null);
select is((select count(*) from public.notifications where organization_id=pg_temp.k(11)
  and event_type='attendance.recalculation_failed'),1::bigint,'manual failure does not duplicate the same alert');
drop trigger test_recalc_fault on private.attendance_recalc_progress;
set local role authenticated;
select pg_temp.actor(1);
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(21),'2027-01-01','time',pg_temp.k(48))
  #>>'{periods,0,state}','current','authorized manual retry restores the latest result');

select is(public.read_attendance_recalculation(pg_temp.k(11),null,'2027-01-01','time')->'failures','[]'::jsonb,
  'successful recovery clears the retry list on a fresh read');

-- Two contracts can legitimately cover disjoint parts of one nominal
-- period. Internal status keeps their outcomes separate without revealing
-- either contract or candidate identifiers to the attendance status page.
select set_config('test.policy','{
  "source":"internal","closingDay":0,"shortMonth":"last","unit":"hour","baseYen":"1300",
  "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
  "premiumBps":[null,null,null,null],"leave":"hold","leaveYen":null,"partial":"actual",
  "rounding":"none","items":[]}',true);
select is(public.save_payroll_terms(pg_temp.k(11),pg_temp.k(22),null,null,'2026-12-01','2026-12-16',
  current_setting('test.policy')::jsonb,null,pg_temp.k(49))->>'status','recorded','first agreement');
select is(public.save_payroll_terms(pg_temp.k(11),pg_temp.k(22),null,null,'2026-12-16',null,
  current_setting('test.policy')::jsonb||'{"baseYen":"1400"}',null,pg_temp.k(50))->>'status','recorded','subsequent agreement');
reset role;
select pg_temp.actor(null);
select is((select count(*) from jobs where effect='payroll' and worker_id=pg_temp.k(22) and period_start='2026-12-01'
  and period_until='2027-01-01'),1::bigint,'one shared period, no duplicate job');
select is(private.attendance_v2_period_tick(8)->>'failed','0','no error on a split contract');
select ok((select (value->>'state')='held' and value->'contractPins'='{}'::jsonb
   and (select count(*) from jsonb_object_keys(value->'contractReasons'))=2
  from (select private.recalc_status(pg_temp.k(11),pg_temp.k(22),'2026-12-01','2027-01-01','payroll') value) s),
  'each blocked contract retains its own reason internally');
set local role authenticated;
select pg_temp.actor(1);
select ok(not ((public.read_attendance_recalculation(pg_temp.k(11),pg_temp.k(22),'2026-12-30','payroll')
   #>'{periods,0}') ?| array['pin','contractPins','contractReasons']), 'no private contract data in web status');
select is((select public.review_attendance_internal(pg_temp.k(11),pg_temp.k(22),(r->>'id')::uuid,
  pg_temp.k(51),r->>'pin','{"verb":"approve","breaks":[]}')->>'status'
  from jsonb_array_elements(public.read_attendance_internal(pg_temp.k(11),'2026-12-30','2026-12-31',pg_temp.k(22))) r),
  'applied','approve the subsequent work');
reset role;
select ok((select p.state='queued' and p.contract_pins is null and p.contract_reasons is null
  from jobs j join private.attendance_recalc_progress p using(target_id) where j.effect='payroll'
  and j.worker_id=pg_temp.k(22) and j.period_start='2026-12-01'),'invalidate both contract pointers on a change');

-- The same date belongs to two employees. Only an office-wide calendar
-- change may mark both days and both real pay intervals for recalculation.
select pg_temp.actor(null);
select private.attendance_v2_period_tick(20);
set local role authenticated;
select pg_temp.actor(1);
select is(public.rerun_attendance_calculation(pg_temp.k(11),pg_temp.k(22),'2026-12-31','time',pg_temp.k(52))
  #>>'{periods,0,state}','held','second employee needs a different attendance decision on the same day');
select is(public.set_attendance_work_settings(pg_temp.k(11),pg_temp.k(53),
  public.read_attendance_work_settings(pg_temp.k(11))->>'pin',
  jsonb_build_object('kind','holiday','effectiveFrom','2026-12-31','reason','individual','statutory',true,'staffId',pg_temp.k(21)))
  ->>'status','applied','employee-specific designation');
reset role;
select ok((select count(*)=2 and bool_and(worker_id=pg_temp.k(21)) and count(distinct effect)=2 from jobs where state='queued'),
  'one staff holiday affects that person alone');
set local role authenticated;
select pg_temp.actor(1);
select is(public.set_attendance_work_settings(pg_temp.k(11),pg_temp.k(54),
  public.read_attendance_work_settings(pg_temp.k(11))->>'pin',
  jsonb_build_object('kind','holiday','effectiveFrom','2026-12-31','reason','office','statutory',false))
  ->>'status','applied','office-wide designation');
reset role;
select ok((select count(*)=4 and count(distinct worker_id)=2 and count(distinct effect)=2 from jobs where state='queued'),
  'office-wide designation includes both staff and both periods');

select * from finish();
rollback;
