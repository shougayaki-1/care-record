begin;
select plan(11);

select ok(private.attendance_v2_privilege_use_kind('attendance-view-own','own')
  and not private.attendance_v2_privilege_use_kind('attendance-view-own','other')
  and not private.attendance_v2_privilege_use_kind('attendance-view-own','office'),
  'employee own read is never another worker or office authority');
select ok(private.attendance_v2_privilege_use_kind('attendance-request-own-correction','own')
  and not private.attendance_v2_privilege_use_kind('attendance-request-own-correction','other')
  and not private.attendance_v2_privilege_use_kind('attendance-request-own-correction','office'),
  'employee own correction request is scoped separately from other operations');
select ok(private.attendance_v2_privilege_use_kind('attendance-reopen','other')
  and not private.attendance_v2_privilege_use_kind('attendance-reopen','own')
  and not private.attendance_v2_privilege_use_kind('attendance-reopen','office')
  and not private.attendance_v2_privilege_use_kind('attendance-reopen',null),
  'reopening is an explicit independent other-person permission');
select ok(private.attendance_v2_privilege_use_kind('attendance-finalize','other')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','other')
  and not private.attendance_v2_privilege_use_kind('attendance-view-detail','own')
  and not private.attendance_v2_privilege_use_kind(null,'other'),
  'new grants do not reinterpret existing issue, approve, submit and close verbs');
select ok(private.attendance_v2_privilege_use_kind('configure-office-settings','office')
  and not private.attendance_v2_privilege_use_kind('configure-office-settings','own')
  and not private.attendance_v2_privilege_use_kind('configure-office-settings','other')
  and private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','own')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','other')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','office'),
  'office setting and initial submission relations from earlier migrations stay accepted exactly');
select ok(exists(
  select 1 from pg_catalog.pg_constraint
  where conrelid='private.attendance_v2_privilege_decisions'::regclass
    and conname='attendance_v2_privilege_decisions_operation_check' and convalidated
    and pg_catalog.pg_get_constraintdef(oid) like '%configure-office-settings%'
    and pg_catalog.pg_get_constraintdef(oid) like '%attendance-submit-own-initial%'
), 'existing settings and submission decision rows still pass the validated operation constraint');
select ok(exists(
  select 1 from pg_catalog.pg_constraint
  where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass
    and conname='attendance_v2_ordinary_approval_cases_own_subject_check'
    and convalidated
), 'ordinary-case storage enforces that own subject is the canonical recipient');
select ok(exists(
  select 1 from pg_catalog.pg_constraint
  where conrelid='private.attendance_v2_privilege_decisions'::regclass
    and conname='attendance_v2_privilege_decisions_reopen_other_check'
    and convalidated
), 'append-only decision storage also requires an independent other-person reopening');
select is((select count(*) from private.attendance_v2_ordinary_approval_cases
  where operation in ('attendance-view-own','attendance-request-own-correction','attendance-reopen')),
  0::bigint,'the migration does not publish any of the three grants');
select ok(not exists(
  select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in ('attendance_v2_privilege_use_kind',
      'record_attendance_v2_ordinary_approval_case','attendance_v2_ordinary_approval_case_step')
    and (p.prosecdef or has_function_privilege('anon',p.oid,'execute')
      or has_function_privilege('authenticated',p.oid,'execute')
      or has_function_privilege('service_role',p.oid,'execute')
      or has_function_privilege('mcp_import',p.oid,'execute'))
), 'intake, step and relation classification remain internal without direct runtime privileges');
select is(public.read_attendance_v2_ordinary_approval_case(
  '23200000-0000-4000-8000-000000000001','23200000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'the existing browser contract denies an unbound caller');

select * from finish();
rollback;
