begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(7);
select ok(has_function_privilege('authenticated','public.read_attendance_v2_pending_review_entry(uuid)','execute')
  and has_function_privilege('authenticated','public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid)','execute'),'only browser may attempt guarded review navigation');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role_name)
  cross join (values ('public.read_attendance_v2_pending_review_entry(uuid)'),('public.list_attendance_v2_pending_review_work_page(uuid,date,date,uuid)')) f(signature)
  where has_function_privilege(r.role_name,f.signature,'execute')),'non-browser roles denied');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_function_privilege(r.role_name,'private.attendance_v2_pending_review_scope(uuid,date,date)','execute')),'private scope cannot be read directly');
select is(public.read_attendance_v2_pending_review_entry('31100000-0000-4000-8000-000000000001'),null::jsonb,'no session: no authorized month');
select is(public.list_attendance_v2_pending_review_work_page('31100000-0000-4000-8000-000000000001','2026-06-01'),null::jsonb,'no session: no case/cursor');
select is(public.list_attendance_v2_pending_review_work_page('31100000-0000-4000-8000-000000000001','2026-06-01','2026-07-01'),null::jsonb,'day outside selected month rejected');
select is(public.list_attendance_v2_pending_review_work_page('31100000-0000-4000-8000-000000000001','2026-06-01',null,'31100000-0000-4000-8000-000000000002'),null::jsonb,'arbitrary cursor reveals no existence');
select * from finish();
rollback;
