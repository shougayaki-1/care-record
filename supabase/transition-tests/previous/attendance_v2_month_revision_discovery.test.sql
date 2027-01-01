-- Empty-schema boundary only; positive >20 and multi-month navigation must
-- independently use native protected scope + current artifacts in isolated QA.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(7);
select ok(has_function_privilege('authenticated','public.list_attendance_v2_month_revision_months_page(uuid,uuid)','execute'),
  'authenticated may attempt guarded month discovery');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role_name)
  where has_function_privilege(r.role_name,'public.list_attendance_v2_month_revision_months_page(uuid,uuid)','execute')),
  'anonymous/service/MCP may not discover months');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_function_privilege(r.role_name,'private.attendance_v2_month_revision_discovery_page(uuid,uuid)','execute')),
  'internal traversal cannot be called directly');
select is(public.list_attendance_v2_month_revision_months_page(null),null::jsonb,'missing organization denied');
select is(public.list_attendance_v2_month_revision_months_page('31000000-0000-4000-8000-000000000001'),null::jsonb,
  'no session: no month, count or cursor');
select is(public.list_attendance_v2_month_revision_months_page('31000000-0000-4000-8000-000000000001',
  '31000000-0000-4000-8000-000000000002'),null::jsonb,'untrusted cursor does not expose existence');
select ok((select prosecdef from pg_catalog.pg_proc
  where oid='public.list_attendance_v2_month_revision_months_page(uuid,uuid)'::regprocedure),'guarded RPC is the only public boundary');
select * from finish();
rollback;
