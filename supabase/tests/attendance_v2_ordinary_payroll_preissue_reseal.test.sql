begin;
set search_path=public,extensions,pg_temp;
select plan(11);

select ok((select relrowsecurity and relforcerowsecurity from pg_class
 where oid='private.attendance_v2_ordinary_payroll_unissued_replacements'::regclass),
 'unissued replacement evidence has forced RLS');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
 where has_table_privilege(a.role_name,'private.attendance_v2_ordinary_payroll_unissued_replacements','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'runtime actors have no raw access to unissued replacement evidence');
select ok(not exists(select 1 from pg_policy p
 where p.polrelid='private.attendance_v2_ordinary_payroll_unissued_replacements'::regclass),
 'no direct policy on historical replacement evidence');
select ok(exists(select 1 from pg_trigger t
 where t.tgrelid='private.attendance_v2_ordinary_payroll_unissued_replacements'::regclass and not t.tgisinternal
 and t.tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure),
 'replacement evidence is immutable');
select is((select count(*) from pg_constraint
 where contype='f' and conrelid='private.attendance_v2_ordinary_payroll_unissued_replacements'::regclass
 and confrelid in ('private.attendance_v2_ordinary_payroll_cases'::regclass,'private.attendance_v2_ordinary_payroll_results'::regclass)),
 2::bigint,'replacement points to a frozen prior result, not a fabricated issuance');
select ok(exists(select 1 from pg_constraint c
 where c.conrelid='private.attendance_v2_ordinary_payroll_unissued_replacements'::regclass and c.contype='u'
 and pg_get_constraintdef(c.oid)='UNIQUE (previous_case_id)'),
 'one explicit successor per prior frozen result prevents forks');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
 where n.nspname='private' and p.proname in ('attendance_v2_ordinary_payroll_unissued_evidence',
  'record_attendance_v2_ordinary_payroll_unissued_replacement')
 and has_function_privilege(a.role_name,p.oid,'EXECUTE')),
 'only protected maintenance may request a new case; no browser/service/MCP shortcut');
select ok(not exists(select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace
 where n.nspname='public' and t.relname='attendance_v2_ordinary_payroll_unissued_replacements'),
 'no new public relation');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname like '%ordinary_payroll_unissued%'),
 'no new public function');
select is(private.attendance_v2_ordinary_payroll_unissued_evidence(
 null::private.attendance_v2_ordinary_payroll_cases,null::uuid),null::jsonb,
 'unknown case/lineage never creates unissued evidence');
select is(private.record_attendance_v2_ordinary_payroll_unissued_replacement(
 null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null),null::uuid,
 'missing exact prior and admission inputs decline without creating a case');
select * from finish();
rollback;
