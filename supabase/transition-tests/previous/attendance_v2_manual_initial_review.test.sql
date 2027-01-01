begin;
select plan(15);

select is((select count(*) from private.attendance_v2_ordinary_approval_cases),0::bigint,'no ordinary authority independently seeded');
select is((select count(*) from private.attendance_v2_ordinary_approval_policies),0::bigint,'no ordinary policy implied');
select is((select count(*) from private.attendance_v2_manual_initial_reviews),0::bigint,'no initial approvals implied');
select ok(not exists(
  select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname in ('attendance_v2_ordinary_approval_cases','attendance_v2_ordinary_approval_confirmations',
    'attendance_v2_ordinary_approval_policies','attendance_v2_manual_initial_reviews')
    and (not c.relrowsecurity or not c.relforcerowsecurity
      or has_table_privilege('anon',c.oid,'select')
      or has_table_privilege('authenticated',c.oid,'select')
      or has_table_privilege('service_role',c.oid,'insert')
      or has_table_privilege('mcp_import',c.oid,'select'))
), 'private RLS and writer ACL cover cases, confirmations, policy and results');
select ok(not exists(
  select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in ('record_attendance_v2_ordinary_approval_case',
    'read_attendance_v2_approved_manual_day','has_attendance_v2_manual_day_evidence','attendance_v2_manual_review_grants')
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')
      or has_function_privilege('service_role',p.oid,'execute') or has_function_privilege('mcp_import',p.oid,'execute'))
), 'runtime cannot invoke protected intake, evidence or approved result reads directly');
select ok(not has_function_privilege('mcp_import','public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text)','execute')
  and not has_function_privilege('anon','public.list_attendance_v2_manual_review_queue(uuid,date)','execute')
  and has_function_privilege('authenticated','public.read_attendance_v2_manual_review_day(uuid,uuid)','execute'),
  'review endpoints admit authenticated browser role only');
select is(private.attendance_v2_ordinary_approval_policy(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002',
  '87100000-0000-4000-8000-000000000003',date '2026-06-15',1),null::bigint,'missing office policy is a hold');
select is(private.read_attendance_v2_approved_manual_day(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002',
  '87100000-0000-4000-8000-000000000003','87100000-0000-4000-8000-000000000004',date '2026-06-15',1),
  '{"status":"held"}'::jsonb,'missing source is held without seconds');
select ok(private.has_attendance_v2_manual_day_evidence(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002',
  '87100000-0000-4000-8000-000000000003','87100000-0000-4000-8000-000000000004',date '2026-06-15',1),
  'unconfigured employer or office cannot confirm evidence absence');
select is(public.read_attendance_v2_ordinary_approval_case(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'an unverified case identifier is not proof');
select is(public.read_attendance_v2_manual_review_day(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'unknown case has no access');
select is(public.list_attendance_v2_manual_review_queue(
  '87100000-0000-4000-8000-000000000001',date '2026-06-15'),
  '{"status":"denied"}'::jsonb,'no workspace grant is not an empty queue');
select is(public.write_attendance_v2_manual_review_day(
  '87100000-0000-4000-8000-000000000001','87100000-0000-4000-8000-000000000002',1,2,3,4,5,
  '87100000-0000-4000-8000-000000000003','approve'),
  '{"status":"denied"}'::jsonb,'public version/operation parameters cannot manufacture authority');
select ok(not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','other')
  and not private.attendance_v2_privilege_use_kind('attendance-view-detail','own'),
  'own submit and independent review are not interchangeable');
select ok(exists(select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
  where c.relname='attendance_v2_manual_initial_reviews' and t.tgname='attendance_v2_manual_initial_reviews_immutable'),
  'initial decision versions remain append-only');

select * from finish();
rollback;
