begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select plan(6);
select ok(has_function_privilege('authenticated','public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text)','EXECUTE'),'current browser admission page only');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role)
 where has_function_privilege(r.role,'public.list_attendance_v2_additional_identity_task_page(uuid,uuid,text)','EXECUTE')
 or has_function_privilege(r.role,'private.attendance_v2_additional_identity_task_card(uuid,uuid)','EXECUTE')),'no non-browser page or helper');
select ok(not has_function_privilege('authenticated','private.attendance_v2_additional_identity_task_card(uuid,uuid)','EXECUTE'),'card helper internal');
select is(public.list_attendance_v2_additional_identity_task_page(null),null::jsonb,'no ambient admission');
select is(public.list_attendance_v2_additional_identity_task_page('50900000-0000-4000-8000-000000000001',null,'prepare'),null::jsonb,'invalid cursor pair');
select is(public.list_attendance_v2_additional_identity_task_page('50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000002','review'),null::jsonb,'no ambient cursor permission');
select * from finish();
rollback;
