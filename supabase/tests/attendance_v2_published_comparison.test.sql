begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(7);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join unnest(array['private.attendance_v2_published_comparisons','private.attendance_v2_comparison_withdrawals']) t
 where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no direct access');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in
 ('private.attendance_v2_published_comparisons'::regclass,'private.attendance_v2_comparison_withdrawals'::regclass)),
 'RLS forced on publications and withdrawals');
select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r
 where has_function_privilege(r,'public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)','EXECUTE')),
 'no unauthenticated, service or import read');
select ok(has_function_privilege('authenticated','public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)','EXECUTE'),
 'authenticated RPC');
select is(public.read_attendance_v2_published_comparison(gen_random_uuid(),1,1,gen_random_uuid()),null::jsonb,'no session');
select throws_ok('update private.attendance_v2_published_comparisons set measures=array[0] where false',
 '55000','attendance privilege evidence is append-only','immutable comparisons');
select throws_ok('update private.attendance_v2_comparison_withdrawals set recorded_at=now() where false',
 '55000','attendance privilege evidence is append-only','immutable withdrawals');
select * from finish();
rollback;
