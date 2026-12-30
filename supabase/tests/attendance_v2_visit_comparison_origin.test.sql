begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(8);
select ok((select relrowsecurity and relforcerowsecurity from pg_class
 where oid='private.attendance_v2_visit_comparison_retirements'::regclass),'forced RLS on the reason for retiring an attestation');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_visit_comparison_retirements','select,insert,update,delete,truncate')),
 'retirements have no business role access');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join pg_proc p where p.pronamespace='private'::regnamespace and p.proname in
 ('attendance_v2_visit_provision_current','attendance_v2_workflow_authorized','attendance_v2_workflow_current',
  'attendance_v2_retire_changed_visits','read_attendance_v2_published_comparison')
 and has_function_privilege(r,p.oid,'execute')),'the previous reader and all helpers remain private');
select ok(has_function_privilege('authenticated','public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)','execute')
 and not exists(select from unnest(array['anon','service_role','mcp_import']) r
 where has_function_privilege(r,'public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)','execute')),
 'the original RPC is session-only');
select is(public.read_attendance_v2_published_comparison(gen_random_uuid(),1,2,gen_random_uuid()),null::jsonb,'unauthenticated read');
select is(private.attendance_v2_visit_provision_current(gen_random_uuid(),gen_random_uuid(),1,current_date,gen_random_uuid(),5400),
 false,'a reference with no approval is not a provision');
select ok(exists(select from pg_trigger t where t.tgrelid='private.attendance_v2_report_observations'::regclass
 and t.tgfoid='private.attendance_v2_retire_changed_visits()'::regprocedure and t.tgenabled='O'),
 'only the existing V2 report sweep runs the additional processing');
select ok(not exists(select from pg_trigger t where t.tgrelid in ('public.reports'::regclass,'public.record_versions'::regclass)
 and t.tgfoid='private.attendance_v2_retire_changed_visits()'::regprocedure),
 'no work on V1 submit');
select * from finish();
rollback;
