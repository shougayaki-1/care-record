begin;
select plan(6);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_month_recalculation_status(uuid,text)','execute')
 or has_function_privilege(r,'public.read_attendance_v2_own_month_progress(uuid,date,bigint,bigint)','execute')
   is distinct from (r='authenticated')),'only signed in workers may request their own progress, no direct queue reads');
select is(public.read_attendance_v2_own_month_progress(gen_random_uuid(),'2027-01-01',1,1),null::jsonb,
 'an unverified session cannot see the result or the worker state');
select is(private.attendance_v2_month_recalculation_status(null,'time'),'unknown','missing sealed case is never treated as ready');
select is(private.attendance_v2_month_recalculation_status(gen_random_uuid(),'time'),'unknown','missing dependency has no time result');
select is(private.attendance_v2_month_recalculation_status(gen_random_uuid(),'payroll'),'unknown','a missing payroll job is not settled');
select is(private.attendance_v2_month_recalculation_status(gen_random_uuid(),'other'),'unknown','unrecognized effects stay out of the read model');
select * from finish();
rollback;
