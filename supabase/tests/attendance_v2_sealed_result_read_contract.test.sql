begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select no_plan();

select is((select count(*) from private.attendance_v2_sealed_results), 0::bigint, 'no sealed rows seeded');
select is((select count(*) from private.attendance_v2_close_heads), 0::bigint, 'no close heads seeded');
select ok((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in (
  'private.attendance_v2_sealed_results'::regclass,'private.attendance_v2_close_heads'::regclass)), 'both tables force RLS');
select ok(not has_table_privilege('authenticated','private.attendance_v2_sealed_results','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege(
    'authenticated',
    'private.attendance_v2_close_heads',
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'
  ),
  'no authenticated table grants in this migration');
select ok(not has_table_privilege('anon','private.attendance_v2_sealed_results','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('mcp_import','private.attendance_v2_sealed_results','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('service_role','private.attendance_v2_sealed_results','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  'no anonymous, MCP or service-role table grants');
select ok((select not prosecdef from pg_proc
  where oid='private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)'::regprocedure),
  'private read contract executes with invoker privileges');
select ok(not has_function_privilege('authenticated','private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)','EXECUTE')
  and not has_function_privilege('anon','private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)','EXECUTE')
  and not has_function_privilege('mcp_import','private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)','EXECUTE')
  and not has_function_privilege('service_role','private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)','EXECUTE'),
  'private read is not callable by any runtime role yet');

insert into public.organizations(id,name) values
  ('a2920000-0000-4000-8000-000000000010','Synthetic close A'),
  ('a2920000-0000-4000-8000-000000000011','Synthetic close B');
insert into private.attendance_v2_office_controls(organization_id, mode) values
  ('a2920000-0000-4000-8000-000000000010','formal'),
  ('a2920000-0000-4000-8000-000000000011','formal');

-- These fixture-only functions never leave this transaction. No app writer.
create function pg_temp.fixture_seal(p_kind text, p_result text, p_worked bigint)
returns bigint language sql set search_path = ''
as $$
  insert into private.attendance_v2_sealed_results(
    organization_id, staff_id, close_kind, period_start, period_end_exclusive, result_version,
    mode_version, input_revision, rule_revision, result_revision, source_revision, confirmed_worked_seconds
  ) select c.organization_id, 'a2920000-0000-4000-8000-000000000040'::uuid, p_kind, date '2032-02-01',
    date '2032-03-01', 1, c.state_version, 'input-v1', 'rule-v1', p_result, 'source-v1', p_worked
  from private.attendance_v2_office_controls c where c.organization_id='a2920000-0000-4000-8000-000000000010'
  returning result_version;
$$;
create function pg_temp.fixture_head(p_kind text, p_state text, p_result bigint default null)
returns bigint language sql set search_path = ''
as $$
  update private.attendance_v2_close_heads set state=p_state, active_result_version=p_result, head_version=1,
    last_sealed_result_version=1
  where organization_id='a2920000-0000-4000-8000-000000000010'
    and staff_id='a2920000-0000-4000-8000-000000000040' and close_kind=p_kind
    and period_start=date '2032-02-01' and period_end_exclusive=date '2032-03-01'
  returning head_version;
$$;
create function pg_temp.current_seal()
returns table (mode_version bigint, head_version bigint, result_version bigint, input_revision text, rule_revision text,
  result_revision text, source_revision text, confirmed_worked_seconds bigint)
language sql as $$
  select * from private.read_attendance_v2_sealed_attendance_result(
    'a2920000-0000-4000-8000-000000000010','a2920000-0000-4000-8000-000000000040','2032-02-01');
$$;

insert into private.attendance_v2_close_heads(organization_id, staff_id, close_kind, period_start,
  period_end_exclusive, state, head_version)
select 'a2920000-0000-4000-8000-000000000010', 'a2920000-0000-4000-8000-000000000040', kind,
  '2032-02-01', '2032-03-01', 'open', 1
from (values ('attendance'),('payroll'),('billing')) kinds(kind);

select is((select count(*) from pg_temp.current_seal()), 0::bigint, 'open heads have no sealed read');
select set_config('test.a292_payroll', pg_temp.fixture_seal('payroll','synthetic-payroll-1',null)::text, true);
select set_config('test.a292_billing', pg_temp.fixture_seal('billing','synthetic-billing-1',null)::text, true);
select lives_ok($$select pg_temp.fixture_head('payroll','finalized',current_setting('test.a292_payroll')::bigint)$$,
  'independent fixture payroll close exists with no monetary fields');
select lives_ok($$select pg_temp.fixture_head('billing','finalized',current_setting('test.a292_billing')::bigint)$$,
  'independent fixture billing close exists');
select is((select count(*) from pg_temp.current_seal()), 0::bigint, 'payroll/billing closes cannot substitute for attendance');
select throws_ok($$select pg_temp.fixture_head('attendance','finalized',current_setting('test.a292_payroll')::bigint)$$,
  '23514', 'Attendance V2 sealed result does not match scope or current formal state.', 'close kinds cannot share a pointer');

select set_config('test.a292_first', pg_temp.fixture_seal('attendance','synthetic-attendance-1',36000)::text,true);
select lives_ok($$select pg_temp.fixture_head('attendance','finalized',current_setting('test.a292_first')::bigint)$$,
  'the matching current sealed fixture may be selected after the open head');
select is((select confirmed_worked_seconds from pg_temp.current_seal()), 36000::bigint, 'confirmed 10h are retained with the sealed result');
select is((select source_revision from pg_temp.current_seal()), 'source-v1', 'source provenance is retained, not inferred');
select is((select count(*) from private.read_attendance_v2_sealed_attendance_result(
  'a2920000-0000-4000-8000-000000000011','a2920000-0000-4000-8000-000000000040','2032-02-01')), 0::bigint, 'other organization has no result');
select is((select count(*) from private.read_attendance_v2_sealed_attendance_result(
  'a2920000-0000-4000-8000-000000000010','a2920000-0000-4000-8000-000000000041','2032-02-01')), 0::bigint, 'other worker has no result');
select is((select count(*) from private.read_attendance_v2_sealed_attendance_result(
  'a2920000-0000-4000-8000-000000000010','a2920000-0000-4000-8000-000000000040','2032-03-01')), 0::bigint, 'other month has no result');
select throws_ok($$update private.attendance_v2_sealed_results set confirmed_worked_seconds=0 where close_kind='attendance'$$,
  '23514', 'Immutable attendance V2 evidence cannot be changed.', 'no ordinary overwrite of a sealed result');
select throws_ok($$delete from private.attendance_v2_close_heads where close_kind='attendance'$$,
  '23514', 'Immutable attendance V2 evidence cannot be changed.', 'cannot delete a head to reset its fence');
select throws_ok($$truncate private.attendance_v2_close_heads$$,
  '23514', 'Immutable attendance V2 evidence cannot be changed.', 'cannot truncate heads to reset fences');
select throws_ok($$select pg_temp.fixture_head('attendance','open')$$,
  '23514', 'Attendance V2 close transition is not permitted.', 'finalized cannot be silently cleared to open');

select set_config('test.a292_pre_reopen', pg_temp.fixture_seal('attendance','synthetic-pre-reopen',36000)::text,true);
select lives_ok($$select pg_temp.fixture_head('attendance','reopened')$$, 'explicit reopen changes only the attendance head');
select is((select count(*) from pg_temp.current_seal()), 0::bigint, 'reopened head has no current read');
select throws_ok($$select pg_temp.fixture_head('attendance','finalized',current_setting('test.a292_first')::bigint)$$,
  '23514', 'Attendance V2 finalization requires a new sealed result.', 'cannot reuse the old active result');
select throws_ok($$select pg_temp.fixture_head('attendance','finalized',current_setting('test.a292_pre_reopen')::bigint)$$,
  '23514', 'Attendance V2 finalization requires a new sealed result.', 'cannot reuse a result minted before reopen');
select set_config('test.a292_second', pg_temp.fixture_seal('attendance','synthetic-attendance-2',37500)::text,true);
select lives_ok($$select pg_temp.fixture_head('attendance','finalized',current_setting('test.a292_second')::bigint)$$,
  'reclose selects a result sealed after the new generation');
select is((select confirmed_worked_seconds from pg_temp.current_seal()), 37500::bigint, 'current read returns the new receipt only');
select is((select confirmed_worked_seconds from private.attendance_v2_sealed_results
  where result_version=current_setting('test.a292_first')::bigint),36000::bigint,'previous result remains unchanged');
select is((select count(*) from private.attendance_v2_close_heads where close_kind in ('payroll','billing') and state='finalized'),
  2::bigint,'attendance reopen/reclose does not change payroll or billing states');

update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id='a2920000-0000-4000-8000-000000000010';
select is((select count(*) from pg_temp.current_seal()), 0::bigint, 'emergency stop blocks current attendance receipts');
update private.attendance_v2_office_controls set mode='formal' where organization_id='a2920000-0000-4000-8000-000000000010';
select is((select count(*) from pg_temp.current_seal()), 0::bigint, 'resuming formal does not revive the old mode epoch');
select throws_ok($$select pg_temp.fixture_seal('payroll','not-an-attendance-result',10)$$,
  '23514', null, 'payroll/billing result markers cannot carry confirmed attendance seconds');

select * from finish();
rollback;
