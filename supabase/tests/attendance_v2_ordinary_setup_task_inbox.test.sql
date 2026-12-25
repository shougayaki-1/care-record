begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select plan(6);
select ok(has_function_privilege('authenticated','public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text)','EXECUTE'),'current authenticated browser task admission');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role)
 where has_function_privilege(r.role,'public.list_attendance_v2_ordinary_setup_tasks(uuid,boolean,uuid,text,text)','EXECUTE')
 or has_function_privilege(r.role,'private.attendance_v2_setup_task_card(uuid,uuid,text,text)','EXECUTE')),'no non-browser task access');
select ok(not has_function_privilege('authenticated','private.attendance_v2_setup_task_card(uuid,uuid,text,text)','EXECUTE'),'helper private');
select is(public.list_attendance_v2_ordinary_setup_tasks(null),null::jsonb,'no ambient task');
select is(public.list_attendance_v2_ordinary_setup_tasks('51000000-0000-4000-8000-000000000001',false,null,'manual-issue','review'),null::jsonb,'malformed cursor refused');
select is(public.list_attendance_v2_ordinary_setup_tasks('51000000-0000-4000-8000-000000000001',false,'51000000-0000-4000-8000-000000000002','payroll-setup','review'),null::jsonb,'disabled payroll cursor refused');
select * from finish();
rollback;
