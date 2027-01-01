begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(3);
select ok(pg_catalog.has_function_privilege('authenticated','public.list_attendance_v2_additional_identity_tasks(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon','public.list_attendance_v2_additional_identity_tasks(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.list_attendance_v2_additional_identity_tasks(uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.list_attendance_v2_additional_identity_tasks(uuid)','EXECUTE'),
  'current browser only, not a service or external MCP role');
select is(public.list_attendance_v2_additional_identity_tasks('50900000-0000-4000-8000-000000000001'),null::jsonb,
  'unknown actor or workspace cannot discover an additional identity task');
select is(public.list_attendance_v2_additional_identity_tasks(null),null::jsonb,'missing scope denied');
select * from finish();
rollback;
