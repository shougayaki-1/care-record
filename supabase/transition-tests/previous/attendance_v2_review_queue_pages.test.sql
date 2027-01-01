begin;
select plan(8);
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('list_attendance_v2_workflow_page','list_attendance_v2_duty_orders_page',
  'list_attendance_v2_multi_office_tasks_page') and p.prosecdef and p.proconfig @> array['search_path=""']),
  3::bigint,'three bounded list functions run with an empty search path');
select ok((select bool_and(has_function_privilege(r,p.oid,'execute')=(r='authenticated'))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where n.nspname='public' and p.proname in ('list_attendance_v2_duty_orders_page',
  'list_attendance_v2_workflow_page','list_attendance_v2_multi_office_tasks_page')),
 'only web role may call the bounded lists');
select is(public.list_attendance_v2_duty_orders_page(gen_random_uuid(),current_date),null::jsonb,'absent session is not a duty page');
select is(public.list_attendance_v2_workflow_page(gen_random_uuid()),null::jsonb,'absent session is not a workflow page');
select is(public.list_attendance_v2_multi_office_tasks_page(gen_random_uuid()),null::jsonb,'absent session is not a decision page');
select is(public.list_attendance_v2_duty_orders_page(gen_random_uuid(),current_date,null,true),null::jsonb,'reverse duty requires an anchor');
select is(public.list_attendance_v2_workflow_page(gen_random_uuid(),null,true),null::jsonb,'reverse workflow requires an anchor');
select is(public.list_attendance_v2_multi_office_tasks_page(gen_random_uuid(),null,true),null::jsonb,'reverse decisions require an anchor');
select * from finish();
rollback;
