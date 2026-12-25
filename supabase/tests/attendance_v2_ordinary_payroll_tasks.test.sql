begin;
set search_path=public,extensions,pg_temp;
select plan(4);
select ok(exists(select 1 from pg_proc p where p.oid='public.list_attendance_v2_ordinary_payroll_tasks(uuid,date)'::regprocedure
 and p.prosecdef and p.proconfig=array['search_path=""'] and has_function_privilege('authenticated',p.oid,'EXECUTE')),
 'dedicated task reader has hardened authenticated public ABI');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(name)
 where has_function_privilege(r.name,'public.list_attendance_v2_ordinary_payroll_tasks(uuid,date)','EXECUTE')),
 'no anon/service/MCP task reader access');
select is(public.list_attendance_v2_ordinary_payroll_tasks(null,date '2026-06-01'),'{"status":"denied"}'::jsonb,'no ambient actor/organization');
select is(public.list_attendance_v2_ordinary_payroll_tasks(null,date '2026-06-15'),'{"status":"denied"}'::jsonb,'invalid period denied');
select * from finish();
rollback;
