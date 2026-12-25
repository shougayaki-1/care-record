-- #288/#293 complete-day source: no role grants or synthetic positive
-- authority in this SQL suite. Actual work/non-work positive is a genuine
-- already approved isolated browser/DB business receipt and consumer flow.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join (values('private.attendance_v2_approved_actual_day_scope(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz)'),
  ('private.attendance_v2_approved_actual_day_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz)'),
  ('private.read_attendance_v2_approved_actual_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint)')) f(signature)
 where pg_catalog.has_function_privilege(r.role_name,f.signature,'EXECUTE')),'no runtime roles may call the internal scope/snapshot/read helpers');
select ok((select count(*)=3 and bool_and(not p.prosecdef and p.provolatile='v' and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path=']))
 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.proname in('attendance_v2_approved_actual_day_scope','attendance_v2_approved_actual_day_snapshot','read_attendance_v2_approved_actual_day')),
 'invoker-only, fresh and fixed search path for all internal helpers');
select ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in('attendance_v2_approved_actual_day_scope','attendance_v2_approved_actual_day_snapshot','read_attendance_v2_approved_actual_day')),
 'no public calculating or raw data endpoint exists');
select is(private.attendance_v2_approved_actual_day_scope(null,null,null,null,1,1,date '2026-06-01',1,clock_timestamp()),null::jsonb,
 'absent employer/worker scope cannot be a complete day');
select is(private.attendance_v2_approved_actual_day_snapshot(null,null,null,null,1,1,date '2026-06-01',1,clock_timestamp()),
 '{"status":"held","reason":"coverage-unconfirmed"}'::jsonb,'missing coverage supplies no duty, zero, source or amount');
select is(private.read_attendance_v2_approved_actual_day('38000000-0000-4000-8000-000000000001','38000000-0000-4000-8000-000000000002',
 '38000000-0000-4000-8000-000000000003','38000000-0000-4000-8000-000000000004',1,1,date '2026-06-01',1),null::jsonb,'no authenticated browser authority');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"38000000-0000-4000-8000-000000000005","session_id":"synthetic-denied-no-session"}',true);
select is(private.read_attendance_v2_approved_actual_day('38000000-0000-4000-8000-000000000001','38000000-0000-4000-8000-000000000002',
 '38000000-0000-4000-8000-000000000003','38000000-0000-4000-8000-000000000004',1,1,date '2026-06-01',1),null::jsonb,'unverified claimant cannot use supplied versions as authority');
select is(private.read_attendance_v2_approved_actual_day('38000000-0000-4000-8000-000000000001','38000000-0000-4000-8000-000000000002',
 '38000000-0000-4000-8000-000000000003','38000000-0000-4000-8000-000000000004',1,1,(clock_timestamp() at time zone 'Asia/Tokyo')::date,1),null::jsonb,'incomplete current day never supplies a projection');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"38000000-0000-4000-8000-000000000005","session_id":"synthetic-denied-no-session","client_id":"synthetic-oauth"}',true);
select is(private.read_attendance_v2_approved_actual_day('38000000-0000-4000-8000-000000000001','38000000-0000-4000-8000-000000000002',
 '38000000-0000-4000-8000-000000000003','38000000-0000-4000-8000-000000000004',1,1,date '2026-06-01',1),null::jsonb,'OAuth/MCP has no browser read admission');
select * from finish();
rollback;
