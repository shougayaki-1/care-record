begin;
select plan(16);

select ok(private.attendance_v2_privilege_use_kind('attendance-schedule-propose','other')
  and not private.attendance_v2_privilege_use_kind('attendance-schedule-propose','own')
  and not private.attendance_v2_privilege_use_kind('attendance-schedule-propose','office'),
  'proposal requires only the distinct other-worker relation');
select ok(private.attendance_v2_privilege_use_kind('attendance-schedule-confirm','other')
  and not private.attendance_v2_privilege_use_kind('attendance-schedule-confirm','own')
  and not private.attendance_v2_privilege_use_kind('attendance-schedule-confirm','office'),
  'confirmation requires its own distinct other-worker relation');
select ok(exists(select 1 from pg_constraint where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass
  and conname='attendance_v2_ordinary_approval_cases_schedule_intake_check' and convalidated)
  and exists(select 1 from pg_constraint where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass
  and conname='attendance_v2_ordinary_approval_cases_payroll_revoke_check' and convalidated)
  and exists(select 1 from pg_constraint where conrelid='private.attendance_v2_ordinary_offers'::regclass
  and conname='attendance_v2_ordinary_offers_payroll_revoke_check' and convalidated),
  'both new operations require protected intake without relaxing existing payroll revocation');
select is((select count(*) from private.attendance_v2_ordinary_approval_cases c
  where c.operation in ('attendance-schedule-propose','attendance-schedule-confirm')),0::bigint,'no new operation is granted by migration');
select is((select count(*) from private.attendance_v2_schedule_versions),0::bigint,'no schedule is confirmed by migration');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname in ('attendance_v2_schedule_proposals','attendance_v2_schedule_versions')
    and c.relrowsecurity and c.relforcerowsecurity and not exists(
      select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
      where has_table_privilege(a.role_name,c.oid,'select,insert,update,delete,truncate'))),2::bigint,
  'the append-only ledger remains private under force RLS');
select is((select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid
  join pg_namespace n on n.oid=c.relnamespace where n.nspname='private'
  and c.relname in ('attendance_v2_schedule_proposals','attendance_v2_schedule_versions')
  and t.tgname in ('attendance_v2_schedule_proposals_immutable','attendance_v2_schedule_versions_immutable')),2::bigint,
  'both proposals and confirmations have immutable statement guards');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
  and p.proname in ('read_attendance_v2_schedule_admission','read_attendance_v2_schedule_day',
    'propose_attendance_v2_schedule','confirm_attendance_v2_schedule','read_attendance_v2_own_confirmed_schedule')
  and p.prosecdef and has_function_privilege('authenticated',p.oid,'execute')
  and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute')
  and not has_function_privilege('mcp_import',p.oid,'execute')),5::bigint,'native routes are specifically browser-only');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname like 'attendance_v2_schedule_%'
  and (p.prosecdef or has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')
       or has_function_privilege('service_role',p.oid,'execute') or has_function_privilege('mcp_import',p.oid,'execute'))),
  'scope/builder/ledger helpers cannot be called directly');
select is(private.attendance_v2_schedule_projection('{"kind":"scheduled","sources":[
  {"published":true,"shift":"private","segment":"private","originRows":["7","8"],"startSecond":32400,"endSecond":36000},
  {"published":false,"shift":"private","segment":"private","startSecond":40000,"endSecond":42000}]}'),
  '{"kind":"scheduled","intervals":[{"startSecond":32400,"endSecond":36000}]}'::jsonb,
  'only active assigned intervals reach the displayed snapshot, with no private IDs, generations or cancelled intervals');
select is(private.attendance_v2_schedule_projection('{"kind":"cancelled","sources":[
  {"published":false,"startSecond":32400,"endSecond":36000}]}'),
  '{"kind":"cancelled","intervals":[]}'::jsonb,'authoritative cancellation is never a planned work interval');
select is(public.read_attendance_v2_schedule_admission('30100000-0000-4000-8000-000000000001'),
  null::jsonb,'no operator admission without the live browser workspace and protected grant');
select is(public.read_attendance_v2_schedule_day('30100000-0000-4000-8000-000000000001',date '2026-06-20'),
  null::jsonb,'no workbench disclosure to an unauthenticated role');
select is(public.propose_attendance_v2_schedule('30100000-0000-4000-8000-000000000001',date '2026-06-20',1,repeat('a',64)),
  'held'::text,'externally supplied snapshots cannot create a proposal');
select is(public.confirm_attendance_v2_schedule('30100000-0000-4000-8000-000000000001',
  '30100000-0000-4000-8000-000000000002','30100000-0000-4000-8000-000000000003',2,repeat('b',43)),
  'held'::text,'unbound confirmation is held without touching the ledger');
select is(public.read_attendance_v2_own_confirmed_schedule('30100000-0000-4000-8000-000000000001',date '2026-06-01',1,2),
  null::jsonb,'employee view requires the same exact #240 current formal grant as other self attendance');

select * from finish();
rollback;
