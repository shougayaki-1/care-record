begin;
set search_path=public,extensions,pg_temp;
select plan(9);
select is((select count(*) from pg_class t join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='private' and t.relname in ('attendance_v2_ordinary_payroll_rates','attendance_v2_ordinary_payroll_cases',
    'attendance_v2_ordinary_payroll_reviews','attendance_v2_ordinary_payroll_results','attendance_v2_ordinary_payroll_releases',
    'attendance_v2_ordinary_payroll_issuances','attendance_v2_ordinary_payroll_retrievals')
  and t.relrowsecurity and t.relforcerowsecurity),7::bigint,'all payroll evidence is behind forced RLS');
select ok(not exists(select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='private' and t.relname like 'attendance_v2_ordinary_payroll_%' and t.relkind='r'
  and has_table_privilege(a.role_name,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'runtime roles have no raw ledger access');
select is((select count(*) from pg_trigger tr join pg_class t on t.oid=tr.tgrelid join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='private' and t.relname like 'attendance_v2_ordinary_payroll_%'
  and tr.tgname='attendance_v2_ordinary_immutable' and not tr.tgisinternal),7::bigint,'all payroll evidence is immutable');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='private' and (p.proname like 'attendance_v2_ordinary_payroll_%' or p.proname like 'record_attendance_v2_ordinary_payroll_%')
  and has_function_privilege(a.role_name,p.oid,'EXECUTE')),'protected intake and receipt are never runtime RPC');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='public' and p.proname in ('read_attendance_v2_ordinary_payroll','confirm_attendance_v2_ordinary_payroll',
    'issue_attendance_v2_ordinary_payroll_csv','retrieve_attendance_v2_ordinary_payroll_csv')
  and has_function_privilege(a.role_name,p.oid,'EXECUTE')),'no anon, raw service-role or MCP execution');
select ok(not exists(select 1 from private.attendance_v2_ordinary_payroll_rates
  union all select 1 from private.attendance_v2_ordinary_payroll_cases
  union all select 1 from private.attendance_v2_ordinary_payroll_results),'no seed or activation');
select is(public.read_attendance_v2_ordinary_payroll(null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot read');
select is(public.issue_attendance_v2_ordinary_payroll_csv(null,null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot issue');
select is(public.retrieve_attendance_v2_ordinary_payroll_csv(null,null,null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot retrieve');
select * from finish();
rollback;
