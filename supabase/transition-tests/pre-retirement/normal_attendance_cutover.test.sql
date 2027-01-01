begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(12);
select ok(not exists (
  select from pg_proc p cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where p.pronamespace='public'::regnamespace and p.proname ~ '(^|_)attendance_v2_'
    and has_function_privilege(r.role_name,p.oid,'execute')
), 'old dedicated setup, review, payroll and writer RPCs cannot be executed by a client');
select ok(to_regprocedure('public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)') is not null,
  'previous definitions and their retained history dependencies have not been dropped');
set local role authenticated;
select throws_ok('select public.attendance_v2_connector_choices(null,null,null)',
  '42501','permission denied for function attendance_v2_connector_choices','legacy consent unavailable even with an old link');
select throws_ok('select public.apply_attendance_v2_formal_mode_decision(null,null,null,null)',
  '42501','permission denied for function apply_attendance_v2_formal_mode_decision','obsolete formal cutover denied before execution');
select throws_ok('select public.apply_attendance_v2_ordinary_approval_case(null,null,null,null)',
  '42501','permission denied for function apply_attendance_v2_ordinary_approval_case','no parallel approval system');
select throws_ok('select public.sync_attendance_v2_punch(null,null,null,null,null,null,null)',
  '42501','permission denied for function sync_attendance_v2_punch','no legacy punch entry');
select throws_ok('select public.attendance_v2_own_leave(null,null,null,null,null,null,null,null,null)',
  '42501','permission denied for function attendance_v2_own_leave','no legacy request against a shared leave lot');
select throws_ok('select public.attendance_v2_workflow(null,null,null)',
  '42501','permission denied for function attendance_v2_workflow','no legacy approval against a shared leave lot');
reset role;
select ok(not exists (
  select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values ('public.read_attendance_access(uuid,uuid)'),
    ('public.read_payroll_statements(uuid,date,boolean)'),('public.attendance_connector_choices(uuid,uuid,text)')) f(signature)
  where has_function_privilege(r.role_name,f.signature,'execute') is distinct from (r.role_name='authenticated')
), 'ordinary membership RPCs stay session-only');
select ok(not exists (
  select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_function_privilege(r.role_name,'public.read_mcp_attendance_review(uuid,text,uuid)','execute')
    is distinct from (r.role_name='mcp_import')
), 'MCP has only the separately authenticated review entry');
select ok((select count(*)=4 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in
  ('private.attendance_v2_statements'::regclass,'private.attendance_v2_statement_terms'::regclass,
   'private.attendance_v2_statement_events'::regclass,'private.attendance_staff_settings'::regclass)),
  'statement editions, releases, terms and staff revisions remain under forced RLS');
select ok(not exists (
  select from (values ('anon'),('authenticated'),('mcp_import'),('service_role')) r(role_name)
  cross join (values ('private.attendance_v2_statements'),('private.attendance_v2_statement_terms'),
    ('private.attendance_v2_statement_events'),('private.attendance_staff_settings')) t(table_name)
  where has_table_privilege(r.role_name,t.table_name,'INSERT,UPDATE,DELETE,TRUNCATE')
), 'no client gets direct history writes');
select * from finish();
rollback;
