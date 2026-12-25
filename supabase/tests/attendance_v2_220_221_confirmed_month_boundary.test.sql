-- Native empty-schema/access boundary. Positive origin→close scenarios run
-- separately with isolated authenticated actors; no seeded case or authority.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(17);
select is((select count(*) from private.attendance_v2_nonwork_cases),0::bigint,'no admitted non-work evidence is seeded');
select is((select count(*) from private.attendance_v2_nonwork_confirmations),0::bigint,'no zero is confirmed by deployment');
select is((select count(*) from private.attendance_v2_month_close_cases),0::bigint,'no reviewer or month close case is seeded');
select is((select count(*) from private.attendance_v2_month_close_artifacts),0::bigint,'no sealed artifact is manufactured');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) rt(role_name)
  where n.nspname='private' and c.relname in ('attendance_v2_nonwork_cases','attendance_v2_nonwork_confirmations',
    'attendance_v2_nonwork_withdrawals','attendance_v2_month_close_cases','attendance_v2_month_close_artifacts')
  and (not c.relrowsecurity or not c.relforcerowsecurity or pg_catalog.has_table_privilege(rt.role_name,c.oid,'select,insert,update,delete'))),
  'evidence, approvals, withdrawals and results are private, forced-RLS ledgers');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) rt(role_name)
  where pg_catalog.has_function_privilege(rt.role_name,
    'private.read_attendance_v2_confirmed_month_artifact(uuid,uuid,uuid,uuid,date,bigint)','EXECUTE')
  or pg_catalog.has_function_privilege(rt.role_name,
    'private.read_attendance_v2_confirmed_nonwork_day(uuid,uuid,uuid,uuid,date,bigint)','EXECUTE')
  or pg_catalog.has_function_privilege(rt.role_name,
    'private.attendance_v2_month_close_work_day(date,jsonb,bigint,bigint)','EXECUTE')
  or pg_catalog.has_function_privilege(rt.role_name,
    'private.record_attendance_v2_month_close_case(uuid,uuid,uuid,uuid,date,bigint,bigint,text,timestamptz)','EXECUTE')
  or pg_catalog.has_function_privilege(rt.role_name,
    'private.record_attendance_v2_nonwork_case(uuid,uuid,uuid,uuid,uuid,uuid,date,text,uuid,text,timestamptz)','EXECUTE')),
  'no ordinary browser, privileged client or connector can admit source or call the downstream reader');
select ok(pg_catalog.has_function_privilege('authenticated','public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text)','EXECUTE')
  and pg_catalog.has_function_privilege('authenticated','public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.confirm_attendance_v2_month_close_case(uuid,uuid,uuid,text,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text)','EXECUTE'),
  'public operations enter the exact authenticated human-session gates only');
select is(public.read_attendance_v2_nonwork_case('66022000-0000-4000-8000-000000000001','66022000-0000-4000-8000-000000000002'),
  null::jsonb,'unknown non-work case returns no name, date or evidence');
select is(public.read_attendance_v2_month_close_case('66022000-0000-4000-8000-000000000001','66022000-0000-4000-8000-000000000002'),
  null::jsonb,'unknown closing case returns no name, day count, or amount');
select is(public.confirm_attendance_v2_nonwork_case('66022000-0000-4000-8000-000000000001','66022000-0000-4000-8000-000000000002',
  '66022000-0000-4000-8000-000000000003',null),false,'an unknown unauthenticated non-work case never writes');
select is(public.confirm_attendance_v2_month_close_case('66022000-0000-4000-8000-000000000001','66022000-0000-4000-8000-000000000002',
  '66022000-0000-4000-8000-000000000003',repeat('a',64),null),false,'an unknown unauthenticated closing case never writes');
select is(private.read_attendance_v2_confirmed_month_artifact('66022000-0000-4000-8000-000000000001',
  '66022000-0000-4000-8000-000000000002','66022000-0000-4000-8000-000000000003',
  '66022000-0000-4000-8000-000000000004',date '2099-06-01',1),null::jsonb,'absent sealed evidence is not implicitly a zero month');
-- An approved producer row is not usable under different closing lineage,
-- even when its duration, day, and all other evidence are approved.
create temporary table month_close_approved_fixture as
select '{"status":"approved","workDate":"2026-06-01","approvalVersion":7,"sourceRevision":8,
  "selectionRevision":9,"selectionHeadVersion":10,"assignmentVersion":11,"employmentVersion":12,"workedSeconds":3600}'::jsonb as actual;
select is((select private.attendance_v2_month_close_work_day(date '2026-06-01',actual,11,12)
             from month_close_approved_fixture),
  '{"state":"work","day":"2026-06-01","approvedRevision":7,"sourceRevision":8,"settingRevision":9,
    "settingHeadVersion":10,"assignmentVersion":11,"employmentVersion":12,"confirmedWorkedSeconds":3600}'::jsonb,
  'matching approved work is emitted with the producer lineage and exact seconds');
select is((select private.attendance_v2_month_close_work_day(date '2026-06-01',actual,13,12)
             from month_close_approved_fixture),null::jsonb,'approved work under another assignment contributes no usable day');
select is((select private.attendance_v2_month_close_work_day(date '2026-06-01',actual,11,13)
             from month_close_approved_fixture),null::jsonb,'approved work under another employment contributes no usable day');
select is((select private.attendance_v2_month_close_work_day(date '2026-06-01',actual-'assignmentVersion',11,12)
             from month_close_approved_fixture),null::jsonb,'absent actual lineage is never stamped by the closing grant');
select is((select private.attendance_v2_month_close_work_day(date '2026-06-01',actual||'{"employmentVersion":"12"}'::jsonb,11,12)
             from month_close_approved_fixture),null::jsonb,'text cannot stand in for an approved native version');
select * from finish();
rollback;
