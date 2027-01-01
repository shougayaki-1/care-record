begin;
select plan(12);

select is((select count(*) from private.attendance_v2_formal_mode_decisions),0::bigint,'formal control does not auto-admit any evidence');
select is((select count(*) from private.attendance_v2_formal_mode_confirmations),0::bigint,'formal control does not auto-confirm any decision');
select is((select count(*) from private.attendance_v2_formal_mode_applications),0::bigint,'formal control is default OFF absent application');
select ok(not exists(select 1 from pg_catalog.pg_class r join pg_catalog.pg_namespace n on n.oid=r.relnamespace
  where n.nspname='private' and r.relname in ('attendance_v2_formal_mode_decisions','attendance_v2_formal_mode_confirmations',
    'attendance_v2_formal_mode_applications')
    and (not r.relrowsecurity or not r.relforcerowsecurity or has_table_privilege('authenticated',r.oid,'INSERT')
      or has_table_privilege('service_role',r.oid,'INSERT') or has_table_privilege('mcp_import',r.oid,'SELECT'))),
  'protected intake, confirmation and application are private append-only tables');
select ok(not has_function_privilege('authenticated',
  'private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamptz)', 'execute')
  and not has_function_privilege('service_role',
  'private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamptz)', 'execute'),
  'a browser or generic service role cannot fabricate formal custody evidence');
select ok(not has_function_privilege('authenticated','private.consume_attendance_v2_formal_mode_reauth(uuid,uuid,bigint,uuid,text)','execute'),
  'bound token only consumed by dedicated protected operators');
select ok(has_function_privilege('authenticated','public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','execute')
  and has_function_privilege('authenticated','public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','execute')
  and not has_function_privilege('anon','public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','execute')
  and not has_function_privilege('mcp_import','public.confirm_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)','execute'),
  'the two browser stages remain disjoint and unavailable to connector/anon');
select is(public.review_attendance_v2_formal_mode_confirmation(
  '87000000-0000-4000-8000-000000000001','87000000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'unbound role receives no confirmation ticket');
select is(public.review_attendance_v2_formal_mode_decision(
  '87000000-0000-4000-8000-000000000001','87000000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'unbound role receives no application ticket');
select is(public.apply_attendance_v2_formal_mode_decision(
  '87000000-0000-4000-8000-000000000001','87000000-0000-4000-8000-000000000002','87000000-0000-4000-8000-000000000003',null),
  '{"status":"denied"}'::jsonb,'a proposed case cannot move the control state without authority');
select ok(not private.attendance_v2_formal_mode_prior(
  '87000000-0000-4000-8000-000000000001','87000000-0000-4000-8000-000000000002','87000000-0000-4000-8000-000000000003',1,
  '87000000-0000-4000-8000-000000000004'),'a prior activation reference is not accepted without protected history');
select ok(not private.attendance_v2_initial_formal_ready(
  '87000000-0000-4000-8000-000000000001','87000000-0000-4000-8000-000000000002','87000000-0000-4000-8000-000000000003',1,
  '87000000-0000-4000-8000-000000000004',2),'missing 209 setup completion and 208 responsibility cannot activate');

select * from finish();
rollback;
