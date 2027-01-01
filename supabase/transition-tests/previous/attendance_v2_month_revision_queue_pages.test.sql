-- Page receipt surfaces and masked absent authorization. Positive 21-case
-- workflow requires actual protected, independent per-worker authority; this
-- empty-schema suite intentionally does not seed a permission or manufacture it.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);

select ok(
  has_function_privilege('authenticated','public.list_attendance_v2_month_revisions_page(uuid,date,uuid)','execute')
  and has_function_privilege('authenticated','public.list_attendance_v2_month_revisions(uuid,date)','execute'),
  'authenticated may enter the new exact page and legacy first page');
select ok(not exists(
  select 1 from (values ('anon'),('service_role'),('mcp_import')) roles(role_name)
  cross join (values ('public.list_attendance_v2_month_revisions_page(uuid,date,uuid)'),
    ('public.list_attendance_v2_month_revisions(uuid,date)')) endpoints(signature)
  where has_function_privilege(roles.role_name,endpoints.signature,'execute')
), 'neither receipt is exposed to anonymous, service or MCP roles');
select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) roles(role_name)
  where has_function_privilege(roles.role_name,'private.attendance_v2_month_revision_queue_page(uuid,date,uuid)','execute')
), 'internal keyset traversal cannot be called directly');
select is(public.list_attendance_v2_month_revisions_page('26500000-0000-4000-8000-000000000001','2026-06-01'),
  null::jsonb,'absent browser authorization does not emit page, count or continuation');
select is(public.list_attendance_v2_month_revisions_page('26500000-0000-4000-8000-000000000001','2026-06-01',
  '26500000-0000-4000-8000-000000000002'),null::jsonb,'arbitrary cursor does not expose candidate existence');

select * from finish();
rollback;
