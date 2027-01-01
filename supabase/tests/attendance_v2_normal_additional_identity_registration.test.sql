-- #509 ordinary registration. Positive native browser verification needs
-- real independently signed records and actors; no protected source is seeded.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(7);
select ok(not exists(
  select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'private.attendance_v2_additional_identity_current_signer(uuid,uuid,timestamptz,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege(r.role_name,
      'private.attendance_v2_additional_identity_source_signer(private.attendance_v2_additional_identity_sources,timestamptz)','EXECUTE')),
  'operation-specific current signer proofs are not runtime privileges');
select is(private.attendance_v2_additional_identity_current_signer(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000002',clock_timestamp(),true),
  null::jsonb,'unknown employer cannot obtain protected current signer');
select is(private.attendance_v2_additional_identity_current_signer(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000002',null,false),
  null::jsonb,'missing time does not resolve authority');
select throws_ok($retired$select public.prepare_attendance_v2_additional_identity_case(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000003',1)$retired$,'42883',null,'retired RPC unavailable · unknown protected source cannot prepare');
select is(public.read_attendance_v2_additional_identity_case(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000003','sign'),
  null::jsonb,'unknown sign case cannot expose identity');
select throws_ok($retired$select public.confirm_attendance_v2_additional_identity_case(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000003','review',1,repeat('a',43))$retired$,'42883',null,'retired RPC unavailable · unverified review cannot create identity decision');
select throws_ok($retired$select public.apply_attendance_v2_identity_setup_decision(
  '50900000-0000-4000-8000-000000000001','50900000-0000-4000-8000-000000000003',1,repeat('a',43))$retired$,'42883',null,'retired RPC unavailable · unverified operator cannot publish account');
select * from finish();
rollback;
