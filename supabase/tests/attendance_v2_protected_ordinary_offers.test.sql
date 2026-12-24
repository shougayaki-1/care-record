begin;
select plan(13);
select is((select count(*) from private.attendance_v2_ordinary_offers),0::bigint,'no authority offers are seeded');
select is((select count(*) from private.attendance_v2_ordinary_offer_starts),0::bigint,'no application case is started by migration');
select is((select count(*) from private.attendance_v2_ordinary_offer_withdrawals),0::bigint,'no source is withdrawn by migration');
select ok(not exists(
  select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname in ('attendance_v2_ordinary_offers','attendance_v2_ordinary_offer_starts',
    'attendance_v2_ordinary_offer_withdrawals')
    and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege('anon',c.oid,'select')
      or has_table_privilege('authenticated',c.oid,'select') or has_table_privilege('service_role',c.oid,'insert')
      or has_table_privilege('mcp_import',c.oid,'select'))
), 'all custody, application starts and withdrawals remain private and use force RLS');
select is((select count(*) from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
  where c.relname in ('attendance_v2_ordinary_offers','attendance_v2_ordinary_offer_starts','attendance_v2_ordinary_offer_withdrawals')
    and t.tgname in ('ordinary_offers_immutable','ordinary_offer_starts_immutable','ordinary_offer_withdrawals_immutable')),
  3::bigint,'admission, start and source withdrawal are append-only');
select ok(not exists(
  select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in ('admit_attendance_v2_ordinary_offer','withdraw_attendance_v2_ordinary_offer',
    'attendance_v2_ordinary_offer_state','attendance_v2_ordinary_custody_current')
    and (p.prosecdef or has_function_privilege('anon',p.oid,'execute')
      or has_function_privilege('authenticated',p.oid,'execute')
      or has_function_privilege('service_role',p.oid,'execute')
      or has_function_privilege('mcp_import',p.oid,'execute'))
), 'browser, runtime service role and MCP cannot directly admit or withdraw a protected offer');
select ok(has_function_privilege('authenticated','public.list_attendance_v2_ordinary_approval_tasks(uuid)','execute')
  and not has_function_privilege('anon','public.list_attendance_v2_ordinary_approval_tasks(uuid)','execute')
  and not has_function_privilege('service_role','public.list_attendance_v2_ordinary_approval_tasks(uuid)','execute')
  and not has_function_privilege('mcp_import','public.list_attendance_v2_ordinary_approval_tasks(uuid)','execute'),
  'the list RPC is browser role only');
select ok(has_function_privilege('authenticated','public.start_attendance_v2_ordinary_offer(uuid,uuid)','execute')
  and not has_function_privilege('anon','public.start_attendance_v2_ordinary_offer(uuid,uuid)','execute')
  and not has_function_privilege('service_role','public.start_attendance_v2_ordinary_offer(uuid,uuid)','execute')
  and not has_function_privilege('mcp_import','public.start_attendance_v2_ordinary_offer(uuid,uuid)','execute'),
  'the browser can select only an existing opaque offer in its active workspace');
select is(public.list_attendance_v2_ordinary_approval_tasks('23300000-0000-4000-8000-000000000001'),
  '{"status":"denied"}'::jsonb,'absent role and scope do not imply the task queue is empty');
select is(public.start_attendance_v2_ordinary_offer(
  '23300000-0000-4000-8000-000000000001','23300000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'caller parameters cannot create a case without a trusted offer');
select is(private.withdraw_attendance_v2_ordinary_offer(
  '23300000-0000-4000-8000-000000000001','23300000-0000-4000-8000-000000000002','23300000-0000-4000-8000-000000000003'),
  false,'missing offer cannot acquire withdrawal evidence');
select ok(private.attendance_v2_ordinary_custody_current(
  pg_catalog.jsonb_populate_record(null::private.attendance_v2_ordinary_approval_cases,'{"protected_intake_required":false}'),
  pg_catalog.clock_timestamp()),'previously staged case keeps original bounded behavior upon upgrade');
select ok(not private.attendance_v2_ordinary_custody_current(
  pg_catalog.jsonb_populate_record(null::private.attendance_v2_ordinary_approval_cases,'{"protected_intake_required":true}'),
  pg_catalog.clock_timestamp()),'new ordinary case without an atomic sealed offer start is not current');
select * from finish();
rollback;
