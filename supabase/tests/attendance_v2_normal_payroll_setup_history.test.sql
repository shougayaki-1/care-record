-- #510/#284. Cold boundary tests only; genuine later setup/terminal read
-- require approved, independent synthetic documents and browser sessions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(6);
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'private.attendance_v2_payroll_setup_current_signer(uuid,uuid,timestamptz,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege(r.role_name,
      'private.attendance_v2_payroll_setup_legacy_terminal_roles(private.attendance_v2_ordinary_payroll_setup_cases,timestamptz)','EXECUTE')),
  'later setup and terminal-history proof functions not directly exposed');
select is(private.attendance_v2_payroll_setup_current_signer(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',clock_timestamp(),true),
  null::jsonb,'unknown employer has no active independent signer');
select is(private.attendance_v2_payroll_setup_current_signer(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',null,false),
  null::jsonb,'missing time cannot issue a proof');
select is(public.read_attendance_v2_ordinary_payroll_setup(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000003','register'),
  '{"status":"denied"}'::jsonb,'unknown history receipt cannot be read');
select throws_ok($retired$select public.confirm_attendance_v2_ordinary_payroll_setup(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000003',
  '51000000-0000-4000-8000-000000000004',repeat('a',43))$retired$,'42883',null,'retired RPC unavailable · unverified actor cannot review');
select throws_ok($retired$select public.register_attendance_v2_ordinary_payroll_setup(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000003',
  '51000000-0000-4000-8000-000000000004',repeat('a',43))$retired$,'42883',null,'retired RPC unavailable · unverified actor cannot create payroll verification setup');
select * from finish();
rollback;
