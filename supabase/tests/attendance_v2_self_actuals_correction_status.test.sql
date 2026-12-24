-- The correction receipt is only a private component of the already
-- authorized employee projection. No synthetic grant or approval is seeded.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(3);

select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) roles(role_name)
  where has_function_privilege(roles.role_name,
    'private.attendance_v2_self_correction_receipt(private.attendance_v2_manual_initial_submissions,private.attendance_v2_manual_initial_reviews,timestamptz)','execute')
), 'pending correction receipt cannot be invoked directly with fabricated source evidence');
select is(private.attendance_v2_self_correction_receipt(null::private.attendance_v2_manual_initial_submissions,
  null::private.attendance_v2_manual_initial_reviews,clock_timestamp()),'{"status":"held"}'::jsonb,
  'no authentic employee or original immutable receipt cannot disclose correction evidence');
select is(public.read_attendance_v2_self_verified_actuals('26300000-0000-4000-8000-000000000001','2026-06-01',1,1),
  null::jsonb,'correction projection does not bypass the dedicated current own-view admission');

select * from finish();
rollback;
