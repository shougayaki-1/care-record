begin;
create extension if not exists pgtap with schema extensions;
set search_path=public,extensions;
select plan(9);

select is((select count(*) from pg_class c where c.relnamespace='private'::regnamespace
  and c.relname in ('attendance_v2_combined_payroll','attendance_v2_combined_allocations','attendance_v2_combined_withdrawals')
  and c.relrowsecurity and c.relforcerowsecurity),3::bigint,'employer authority, allocations and withdrawals force RLS');
select is((select count(*) from pg_class c cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
  where c.relnamespace='private'::regnamespace and c.relname like 'attendance_v2_combined_%' and c.relkind='r'
  and has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE')),0::bigint,'no direct access to employer authority');
select is((select count(*) from pg_proc p cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
  where p.pronamespace='private'::regnamespace and
    (p.proname like 'attendance_v2_combined_%' or p.proname in ('attendance_v2_interval_snapshot',
     'attendance_v2_local_paired_interval','attendance_v2_elapsed_day','attendance_v2_employer_day'))
  and has_function_privilege(r,p.oid,'execute')),0::bigint,'the private combined frame has no browser or service entry');
select is(public.request_attendance_v2_multi_office(gen_random_uuid(),gen_random_uuid(),date '2026-12-01'),false,
  'a session and assigned case remain mandatory');

-- Reuse #288 elapsed ranges. Deliberately choose non-minute boundaries.
create temp table example_293 as
with t as (select extract(epoch from timestamptz '2026-12-01 09:00:01+09')::bigint a)
select jsonb_build_object('allocationPending',false,'pin',repeat('b',64),'version',12345,'workedSeconds',32401,
  'spans',int8multirange(int8range(a,a+18000),int8range(a+19800,a+34201))::text) d from t;
select is(private.attendance_v2_combined_intervals(d,date '2026-12-01')->>'workedSeconds','32401',
  'second resolution and independently proven duties are preserved') from example_293;
select is(private.attendance_v2_combined_intervals(d,date '2026-12-01')#>>'{duties,0,evidence,1,kind}','between-duties',
  'a duty separation is not a break or work') from example_293;
select is(private.attendance_v2_combined_intervals(d||'{"allocationPending":true}'::jsonb,date '2026-12-01'),null::jsonb,
  'unresolved attribution holds pay') from example_293;
select is(private.attendance_v2_combined_intervals(d||'{"workedSeconds":32400}'::jsonb,date '2026-12-01'),null::jsonb,
  'a one-second mismatch cannot be rounded away') from example_293;
select is(private.attendance_v2_combined_intervals(d,date '2026-12-02'),null::jsonb,
  'an adjacent day cannot stand in for this day') from example_293;
select * from finish();
rollback;
