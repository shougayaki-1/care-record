begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select plan(5);
select ok(has_function_privilege('authenticated','public.list_attendance_v2_office_grant_tasks(uuid,uuid,text)','execute'),'current authenticated task read');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) r(role)
 where has_function_privilege(r.role,'public.list_attendance_v2_office_grant_tasks(uuid,uuid,text)','execute')
 or has_function_privilege(r.role,'private.attendance_v2_office_grant_task_card(uuid,uuid,text)','execute')),'no non-browser task access');
select ok(not has_function_privilege('authenticated','private.attendance_v2_office_grant_task_card(uuid,uuid,text)','execute'),'internal task resolver');
select is(public.list_attendance_v2_office_grant_tasks(null),null::jsonb,'no ambient list');
select is(public.list_attendance_v2_office_grant_tasks('51000000-0000-4000-8000-000000000001',null,'review'),null::jsonb,'unpaired cursor denied');
select * from finish();
rollback;
