begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(15);
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x
 where has_table_privilege(x,'private.attendance_v2_multi_office_days','SELECT,INSERT,UPDATE,DELETE')
 or exists(select from pg_proc p where p.pronamespace='private'::regnamespace and p.proname like 'attendance_v2_%multi_office%'
   and has_function_privilege(x,p.oid,'EXECUTE'))),'internal storage and functions not directly callable');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.attendance_v2_multi_office_days'::regclass),'forced RLS');
create function pg_temp.sample(o integer,h integer,length_hours integer) returns jsonb language sql as $$
 select jsonb_build_object('office',md5('office'||o)::uuid,'receipt',md5('receipt'||o)::uuid,
 'actual',jsonb_build_object('workDate','2026-12-14','status','approved','assignmentVersion',o,'employmentVersion',5,
 'approvalVersion',2,'sourceRevision',1,'selectionRevision',1,'selectionHeadVersion',1,'workedSeconds',length_hours*3600,
 'intervals',jsonb_build_array(jsonb_build_object('kind','work','startSecond',s,'endSecond',s+length_hours*3600))))
 from (select extract(epoch from '2026-12-14 00:00:00+09'::timestamptz)::bigint + h*3600 s) t
$$;
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.sample(2,14,4))),32400,'A03 gap excluded');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.sample(2,11,5))),28800,'A19 overlap counted once');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.sample(1,11,5))),null::integer,'duplicated office');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.sample(2,19,5))),null::integer,'midnight boundary');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.sample(2,11,5)#-'{actual,approvalVersion}')),null::integer,'approval missing');
select is(private.attendance_v2_multi_office_sources(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'2026-12-14'),null::jsonb,'no unrelated sources');
select is(private.attendance_v2_refresh_multi_office_day(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'2026-12-14',null,'[]'),null::bigint,'no caller-supplied total');
select throws_ok('update private.attendance_v2_multi_office_days set worked_seconds=1 where false','55000','attendance privilege evidence is append-only','immutable history');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),jsonb_set(pg_temp.sample(2,14,4),'{receipt}',pg_temp.sample(1,8,5)->'receipt'))),null::integer,'one original cannot serve two offices');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join unnest(array['private.attendance_v2_multi_office_permits','private.attendance_v2_multi_office_revocations']) t
 where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'runtime cannot create or revoke decisions');
select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r
 where has_function_privilege(r,'public.read_attendance_v2_multi_office_totals(uuid,uuid)','EXECUTE'))
 and has_function_privilege('authenticated','public.read_attendance_v2_multi_office_totals(uuid,uuid)','EXECUTE'),
 'only authenticated RPC access');
select is(public.read_attendance_v2_multi_office_totals(gen_random_uuid(),gen_random_uuid()),null::jsonb,'no session');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in
 ('private.attendance_v2_multi_office_permits'::regclass,'private.attendance_v2_multi_office_revocations'::regclass)),
 'RLS forced on decisions');
select * from finish();
rollback;
