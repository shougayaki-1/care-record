begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(4);
select ok(not exists(select from unnest(array['private.attendance_v2_multi_office_tasks']) t
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'protected input and history');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
 where oid in (select t::regclass from unnest(array['private.attendance_v2_multi_office_tasks']) t)),'forced RLS');
select is(public.review_attendance_v2_multi_office(gen_random_uuid(),gen_random_uuid(),'allow','1'),null::jsonb,'no unauthenticated decision');
select is(public.list_attendance_v2_multi_office_tasks(gen_random_uuid()),null::jsonb,'no anonymous task list');
select * from finish();
rollback;
