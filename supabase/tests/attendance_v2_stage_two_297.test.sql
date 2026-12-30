begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(2);
select is(public.read_attendance_v2_punch_day(gen_random_uuid(),1,1,gen_random_uuid()),null::jsonb,'no anonymous receipt read');
select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r
 where has_function_privilege(r,'public.read_attendance_v2_punch_day(uuid,bigint,bigint,uuid)','EXECUTE')),'self session only');
select * from finish();
rollback;
