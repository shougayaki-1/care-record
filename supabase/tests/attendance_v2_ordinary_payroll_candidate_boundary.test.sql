begin;
select plan(15);

select ok(pg_catalog.has_function_privilege('authenticated',
 'public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)','execute'),'candidate detail only enters through authenticated RPC');
select ok(pg_catalog.has_function_privilege('authenticated',
 'public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid)','execute'),'candidate list only enters through authenticated RPC');
select ok(not exists(select 1 from unnest(array['anon','service_role','mcp_import']) x(r)
 where pg_catalog.has_function_privilege(x.r,'public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)','execute')
    or pg_catalog.has_function_privilege(x.r,'public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid)','execute')),
 'neither service role, MCP nor anonymous caller has candidate RPC execute');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x(r)
 where pg_catalog.has_function_privilege(x.r,'private.attendance_v2_ordinary_payroll_candidate_context(uuid,uuid)','execute')),
 'private candidate context has no public application caller');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x(r)
 where pg_catalog.has_function_privilege(x.r,'private.resolve_attendance_v2_payroll_ordinary_value(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)','execute')),
 'no direct app caller can read raw protected evidence');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname like 'attendance_v2_payroll_ordinary_value_%' and c.relkind='r'
   and (not c.relrowsecurity or not c.relforcerowsecurity)),'all evidence tables are forced RLS');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) x(r)
 where n.nspname='private' and c.relname like 'attendance_v2_payroll_ordinary_value_%' and c.relkind='r'
   and pg_catalog.has_table_privilege(x.r,c.oid,'select,insert,update,delete,truncate')),
 'no app roles can read or write evidence tables');
select ok(not exists(select 1 from pg_catalog.pg_proc p where p.oid in
 ('public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)'::regprocedure,
  'public.list_attendance_v2_ordinary_payroll_candidate_cases(uuid)'::regprocedure)
 and (not p.prosecdef or not exists(select 1 from unnest(p.proconfig) q(c) where q.c in ('search_path=""','search_path=')))),
 'public RPCs use locked definer and empty search path');
select is(public.read_attendance_v2_ordinary_payroll_candidate_case(null,null),'{"status":"denied"}'::jsonb,
 'missing actor and case returns uniform denial');
select is(public.list_attendance_v2_ordinary_payroll_candidate_cases(null),'{"status":"denied"}'::jsonb,
 'missing workspace list returns uniform denial');
select is(private.validate_attendance_v2_payroll_ordinary_value(null,null,null),false,'missing amount evidence is not zero');
select is(private.validate_attendance_v2_payroll_ordinary_value('{}','[]','a0000000-0000-4000-8000-000000000001'),false,
 'incomplete amount evidence is unusable');
select ok(private.attendance_v2_privilege_use_kind('payroll-ordinary-candidate-read','other'),'distinct other monetary read purpose');
select ok(not private.attendance_v2_privilege_use_kind('payroll-ordinary-candidate-read','own'),'no self read under this monetary purpose');
select is(private.attendance_v2_ordinary_payroll_candidate_context(null,null),null::jsonb,'private context has no null bypass');

select * from finish();
rollback;
