-- Production eligibility is not manufactured here. A full positive path
-- needs genuine #215 own issuance, #211 setting and native V1 report review.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);
select ok(pg_catalog.has_function_privilege('authenticated',
  'public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint)','EXECUTE'),
  'authenticated may attempt the bounded own-day read');
select ok(not exists(
  select 1 from (values ('anon'),('service_role'),('mcp_import')) r(name)
    where pg_catalog.has_function_privilege(r.name,
      'public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint)','EXECUTE')
), 'no anonymous, service or MCP read');
select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name)
    where pg_catalog.has_function_privilege(r.name,
      'private.attendance_v2_own_visit_reference_snapshot(uuid,date,timestamptz,jsonb)','EXECUTE')
), 'callers cannot supply scope or read native pins from the private snapshot');
select ok((select p.prosecdef and p.provolatile='v'
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  from pg_catalog.pg_proc p where p.oid=
    'public.read_attendance_v2_own_visit_reference_day(uuid,date,bigint,bigint)'::regprocedure),
  'public boundary is a fresh authorized read with fixed search path');
select ok((select not p.prosecdef and p.provolatile='v'
  from pg_catalog.pg_proc p where p.oid=
    'private.attendance_v2_own_visit_reference_snapshot(uuid,date,timestamptz,jsonb)'::regprocedure),
  'private native reader is not an extra privileged entry point');
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date '2026-06-01',1,1),null::jsonb,
  'without a browser claimant, return no result or indication of visits');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"28900000-0000-4000-8000-000000000002","session_id":"synthetic-reference-no-authority"}',true);
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date '2026-06-30',1,1),null::jsonb,
  'a supplied version without an active scoped session and protected current grant returns no fact');
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',null,1,1),null::jsonb,'cannot request all days');
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date 'infinity',1,1),null::jsonb,'reject a nonfinite date');
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date '9999-12-01',1,1),null::jsonb,
  'same upper bound as the month authority');
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date '2026-06-01',null,1),null::jsonb,'pin is required');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"28900000-0000-4000-8000-000000000002","session_id":"synthetic-reference-no-authority","client_id":"synthetic-oauth"}',true);
select is(public.read_attendance_v2_own_visit_reference_day(
  '28900000-0000-4000-8000-000000000001',date '2026-06-01',1,1),null::jsonb,'OAuth is not a browser session');
select * from finish();
rollback;
