begin;
create extension if not exists pgtap with schema extensions;
set search_path=public,extensions;
select plan(11);
select is(private.attendance_v2_period_tick(0),null::jsonb,'empty batch refused');
select is(private.attendance_v2_period_tick(21),null::jsonb,'excessive batch refused');
select is(private.attendance_v2_period_tick(null),null::jsonb,'missing batch size refused');
select is(private.attendance_v2_period_tick(20),'{"processed":0,"failed":0,"held":0,"changed":0}'::jsonb,'no automatic enrollment');
select is(private.attendance_v2_run_period(gen_random_uuid()),'held','outside scope');
select is(public.read_attendance_v2_period_progress(gen_random_uuid(),gen_random_uuid()),null::jsonb,'no ticket');
select is(private.attendance_v2_sync_report_changes(gen_random_uuid(),2,current_date,current_date),null::int,'invalid report scan range');
select is((select count(*) from pg_class where oid in ('private.attendance_v2_period_observations'::regclass,
 'private.attendance_v2_period_scans'::regclass) and relrowsecurity and relforcerowsecurity),2::bigint,'forced RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_period_scans','SELECT,INSERT,UPDATE,DELETE')
 or has_table_privilege(r,'private.attendance_v2_period_observations','SELECT,INSERT,UPDATE,DELETE')
 or has_function_privilege(r,'private.attendance_v2_run_period(uuid)','EXECUTE')
 or has_function_privilege(r,'private.attendance_v2_period_tick(int)','EXECUTE')),'no web or service execution');
select set_config('request.jwt.claims','{"role":"authenticated"}',true);
select is(private.attendance_v2_period_tick(8),null::jsonb,'no user or delegated job');
select is((select count(*) from private.attendance_v2_period_scans),0::bigint,'no mutation on denial');
select * from finish();
rollback;
