begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(12);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join unnest(array['attendance_v2_visit_revision_links','attendance_v2_report_observations','attendance_v2_report_impacts']) t
 where has_table_privilege(r,'private.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no direct observation or impact access');
select ok((select count(*)=3 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where relnamespace='private'::regnamespace
 and relname in ('attendance_v2_visit_revision_links','attendance_v2_report_observations','attendance_v2_report_impacts')),
 'forced RLS on attendance-only evidence');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 join pg_proc p on p.pronamespace='private'::regnamespace where p.proname in
 ('attendance_v2_raw_visit_meta','attendance_v2_visit_revision_view','attendance_v2_visit_duty_native_meta',
  'attendance_v2_report_shape','attendance_v2_sync_report_changes')
 and has_function_privilege(r,p.oid,'EXECUTE')),'no direct source evidence');
select is(public.read_attendance_v2_visit_revision(gen_random_uuid(),current_date-1),null::jsonb,'no unauthenticated view');
select is(private.attendance_v2_sync_report_changes(gen_random_uuid(),100),null::int,'OFF has no background reader');
create temp table report290 as select jsonb_build_object('report',jsonb_build_object('id',gen_random_uuid(),
 'client_id',gen_random_uuid(),'start_at','2028-05-01T09:00:00+09:00','end_at','2028-05-01T15:00:00+09:00'),
 'report_actual_staffs',jsonb_build_array(jsonb_build_object('staff_id',gen_random_uuid(),'id',gen_random_uuid())),
 'report_values',jsonb_build_object('notes','text','billing_minutes',300)) as a;
create function pg_temp.shape(x jsonb) returns jsonb language sql as $$select private.attendance_v2_report_shape(x)$$;
select is(pg_temp.shape(a),pg_temp.shape(jsonb_set(a,'{report_values,notes}','"corrected"')),'note correction is immaterial') from report290;
select is(pg_temp.shape(a),pg_temp.shape(jsonb_set(a,'{report_values,billing_minutes}','270')),'billing-only edit') from report290;
select is(pg_temp.shape(a),pg_temp.shape(jsonb_set(a,'{report_actual_staffs,0,id}',to_jsonb(gen_random_uuid()))),
 'ignore regenerated surrogate link') from report290;
select isnt(pg_temp.shape(a),pg_temp.shape(jsonb_set(a,'{report_actual_staffs,0,staff_id}',to_jsonb(gen_random_uuid()))),
 'staff reassignment is material') from report290;
select isnt(pg_temp.shape(a),pg_temp.shape(jsonb_set(a,'{report,end_at}','"2028-05-01T15:30:00+09:00"')),
 'service extension is material') from report290;
select is((select count(*) from report290,private.attendance_v2_visit_assignment_days(
 pg_temp.shape(jsonb_set(a,'{report_actual_staffs}',(a->'report_actual_staffs')||(a->'report_actual_staffs'))))),
 1::bigint,'repeated staff link counted once');
select is((select array_agg(work_day order by work_day) from report290,private.attendance_v2_visit_assignment_days(
 pg_temp.shape(jsonb_set(a,'{report,end_at}','"2028-05-02T00:00:01+09:00"')))),
 array['2028-05-01','2028-05-02']::date[],'every touched civil day including a one-second spill');
select * from finish();
rollback;
