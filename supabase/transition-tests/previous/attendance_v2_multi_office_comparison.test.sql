begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(32);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r where
 has_function_privilege(r,'private.attendance_v2_limit_reference_start(private.attendance_v2_work_agreements)','EXECUTE')
 or has_function_privilege(r,'private.attendance_v2_limit_local_audience(private.attendance_v2_work_agreements,uuid,boolean)','EXECUTE')
 or has_function_privilege(r,'private.attendance_v2_limit_audience(private.attendance_v2_work_agreements,uuid,boolean)','EXECUTE')),
 'no direct access to warning audience, local grants or aggregation period');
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
select is(private.attendance_v2_multi_office_visit(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 1,1,'2026-12-14',1,clock_timestamp()),null::jsonb,'unknown assignments cannot supply a service interval');
select is(private.attendance_v2_local_visit_scope(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 1,1,'2026-12-14',1,clock_timestamp()),null::jsonb,'no implicit office scope');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.attendance_v2_duty_estimates'::regclass),
 'partial estimate runs under forced RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r where
 has_table_privilege(r,'private.attendance_v2_duty_estimates','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 or has_function_privilege(r,'private.attendance_v2_duty_estimate_baseline(uuid,date)','EXECUTE')
 or has_function_privilege(r,'private.attendance_v2_local_visit_scope(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz)','EXECUTE')),
 'no direct access to estimates or authority');
select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r where
 has_function_privilege(r,'public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean)','EXECUTE'))
 and has_function_privilege('authenticated','public.review_attendance_v2_duty_estimate(uuid,date,text,text,uuid,integer,integer,boolean)','EXECUTE'),
 'estimate API restricted to authenticated browser sessions');
select is(public.review_attendance_v2_duty_estimate(gen_random_uuid(),'2026-12-14','read'),null::jsonb,'no session, no estimate');
select is(public.review_attendance_v2_duty_estimate(gen_random_uuid(),'2026-12-14','record',repeat('1',64),
 gen_random_uuid(),54000,61200,true),null::jsonb,'a request alone cannot create a two-hour forecast');
select throws_ok('update private.attendance_v2_duty_estimates set start_second=1 where false','55000',
 'attendance privilege evidence is append-only','withdrawal does not overwrite the original estimate');
-- A gap is not an approved zero, even when all the other offices have
-- verified intervals. #220 and #289 have distinct confirmation receipts.
create function pg_temp.rest(o int) returns jsonb language sql as $$
 select jsonb_build_object('office',md5('office'||o)::uuid,'receipt',md5('receipt'||o)::uuid,'origin','nonwork',
   'actual',jsonb_build_object('workDate','2026-12-14','status','approved','assignmentVersion',o,'employmentVersion',5,
    'approvalVersion',2,'selectionRevision',1,'selectionHeadVersion',1,'workedSeconds',0,'intervals','[]'::jsonb,
    'explicitNonwork',true,'nonworkKind','confirmed-no-work'))
$$;
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.sample(1,8,5),pg_temp.rest(2))),
 18000,'a verified day off at B is not a missing day');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.rest(1),pg_temp.rest(2))),
 0,'all assignments require separate confirmation');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.rest(1),pg_temp.rest(2)#-'{actual,approvalVersion}')),
 null::int,'zero without approval is missing');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.rest(1),pg_temp.rest(2)#-'{actual,explicitNonwork}')),
 null::int,'zero without a nonwork flag is missing');
select is(private.attendance_v2_multi_office_seconds('2026-12-15',jsonb_build_array(pg_temp.rest(1),pg_temp.rest(2))),
 null::int,'another date cannot fill missing rest evidence');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.rest(1),
 jsonb_set(pg_temp.rest(2),'{actual,intervals}',pg_temp.sample(2,9,3)#>'{actual,intervals}'))),
 null::int,'worked intervals cannot be hidden by a zero');
select is(private.attendance_v2_multi_office_seconds('2026-12-14',jsonb_build_array(pg_temp.rest(1),jsonb_set(
 pg_temp.rest(2)||jsonb_build_object('origin','care_records','sourcePin',repeat('b',64),'review',gen_random_uuid()),
 '{actual}',(pg_temp.rest(2)->'actual')||'{"sourceRevision":4,"nonworkKind":"confirmed-visit-duty-no-work"}'))),
 0,'a confirmed visit no-work day carries review and source pins');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join pg_proc p where p.pronamespace='private'::regnamespace and p.proname='attendance_v2_nonwork_signer'
 and has_function_privilege(r,p.oid,'EXECUTE')),'the exact secondary nonwork signer cannot be read directly');
select * from finish();
rollback;
