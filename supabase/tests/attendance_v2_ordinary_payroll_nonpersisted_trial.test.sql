begin;
set search_path=public,extensions,pg_temp;
select plan(6);
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
 and p.proname in ('read_attendance_v2_ordinary_payroll_trial','preview_attendance_v2_ordinary_payroll_trial')
 and p.prosecdef and p.proconfig=array['search_path=""'] and has_function_privilege('authenticated',p.oid,'EXECUTE')),2::bigint,'hardened authenticated context and explicit preview only');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join(values ('anon'),('service_role'),('mcp_import')) r(name)
 where ((n.nspname='public' and p.proname in ('read_attendance_v2_ordinary_payroll_trial','preview_attendance_v2_ordinary_payroll_trial'))
  or (n.nspname='private' and p.proname='attendance_v2_ordinary_payroll_trial_context'))
 and has_function_privilege(r.name,p.oid,'EXECUTE')),'no ambient/service/MCP trial access');
select is(public.read_attendance_v2_ordinary_payroll_trial(null,null),'{"status":"denied"}'::jsonb,'no ambient context');
select is(public.preview_attendance_v2_ordinary_payroll_trial(null,null,1,1,1700),'{"status":"denied"}'::jsonb,'no ambient preview despite valid proposed rate');
select is(public.preview_attendance_v2_ordinary_payroll_trial(null,null,1,1,0),'{"status":"held"}'::jsonb,'invalid rate never inferred');
select is(public.preview_attendance_v2_ordinary_payroll_trial(null,null,null,null,1700),'{"status":"held"}'::jsonb,'missing pinned version refused');
select * from finish();
rollback;
