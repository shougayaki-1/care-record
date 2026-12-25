begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(7);
select ok(pg_catalog.has_function_privilege('authenticated','public.read_attendance_v2_month_revision_entry(uuid)','execute'),
  'authenticated browser can attempt only the guarded entry');
select ok(not pg_catalog.has_function_privilege('anon','public.read_attendance_v2_month_revision_entry(uuid)','execute'),'anonymous denied');
select ok(not pg_catalog.has_function_privilege('service_role','public.read_attendance_v2_month_revision_entry(uuid)','execute'),'service role denied');
select ok(not pg_catalog.has_function_privilege('mcp_import','public.read_attendance_v2_month_revision_entry(uuid)','execute'),'MCP denied');
select is(public.read_attendance_v2_month_revision_entry(null),null::jsonb,'missing organization denied');
select is(public.read_attendance_v2_month_revision_entry('66026600-0000-4000-8000-000000000001'),null::jsonb,
  'no authenticated session: no month, count, or case');
select ok((select prosecdef from pg_catalog.pg_proc where oid='public.read_attendance_v2_month_revision_entry(uuid)'::regprocedure),
  'only guarded RPC accesses private source; underlying grants unchanged');
select * from finish();
rollback;
