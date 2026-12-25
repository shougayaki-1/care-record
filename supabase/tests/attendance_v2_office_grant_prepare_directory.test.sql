begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select plan(6);
select ok(has_function_privilege('authenticated','public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid)','execute')
 and has_function_privilege('authenticated','public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint)','execute'),'authenticated directory/proposed case only');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) r(role)
 where has_function_privilege(r.role,'public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid)','execute')
 or has_function_privilege(r.role,'public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint)','execute')),'no ambient/MCP/service prepare');
select ok(not has_function_privilege('authenticated','private.attendance_v2_office_grant_prepare_scope(uuid,uuid,timestamptz)','execute')
 and not has_function_privilege('authenticated','private.attendance_v2_office_grant_prepare_target(uuid,jsonb,uuid,timestamptz)','execute'),'private role and identity resolution');
select is(public.read_attendance_v2_office_grant_prepare_directory(null),null::jsonb,'no ambient office');
select is(public.read_attendance_v2_office_grant_prepare_directory('51000000-0000-4000-8000-000000000001',null,'51000000-0000-4000-8000-000000000002'),null::jsonb,'no target cursor without authorized office');
select is(public.prepare_attendance_v2_office_grant_from_directory(null,null,null,null,null,null,null,null,null,null,'configure-office-settings',null,null,null),'{"status":"denied"}'::jsonb,'no ambient preparation');
select * from finish();
rollback;
