begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(2);
select ok(not exists(select from unnest(array['private.attendance_v2_visit_comparison_sources','private.attendance_v2_extension_review_queue','private.attendance_v2_comparison_intakes','private.attendance_v2_comparison_cancellations']) t
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'protected input and history');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
 where oid in (select t::regclass from unnest(array['private.attendance_v2_visit_comparison_sources','private.attendance_v2_extension_review_queue','private.attendance_v2_comparison_intakes','private.attendance_v2_comparison_cancellations']) t)),'forced RLS');
select * from finish();
rollback;
