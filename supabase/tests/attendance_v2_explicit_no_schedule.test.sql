begin;
select plan(17);
select is(private.attendance_v2_schedule_projection('{"kind":"no-schedule","sources":[],"reason":"synthetic"}'::jsonb),
  '{"kind":"no-schedule","intervals":[]}'::jsonb,'explicit no-assignment version projection excludes confirmation reason');
select is(private.attendance_v2_schedule_projection('{"kind":"cancelled","sources":[]}'::jsonb),
  '{"kind":"cancelled","intervals":[]}'::jsonb,'cancelled is not no-schedule');
select is(private.attendance_v2_schedule_projection(null::jsonb),null::jsonb,'missing source remains missing');
select is(private.attendance_v2_schedule_absence_source('38100000-0000-4000-8000-000000000001',null,'2027-01-31'),
 null::jsonb,'no subject grant means no absence candidate');
select ok(not has_function_privilege('authenticated','private.attendance_v2_schedule_source_canonical(uuid,uuid,date,boolean)','EXECUTE'),
 'private V1 source canonical evaluation not callable at runtime');
select ok(not has_function_privilege('authenticated','private.resolve_attendance_v2_confirmed_schedule_range(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,jsonb)','EXECUTE'),
 'complete-range provider not a public RPC');
select ok(has_function_privilege('authenticated','public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid)','EXECUTE')
 and has_function_privilege('authenticated','public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text)','EXECUTE'),
 'dedicated proposal and confirm browser boundaries');
select ok(not has_function_privilege('anon','public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid)','EXECUTE')
 and not has_function_privilege('mcp_import','public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text)','EXECUTE')
 and not has_function_privilege('service_role','public.read_attendance_v2_schedule_no_assignment_day(uuid,date)','EXECUTE'),
 'no anon/service/MCP browser privileges');
select ok(not has_table_privilege('authenticated','private.attendance_v2_schedule_proposals',pg_catalog.concat_ws(',', 'SELECT','INSERT','UPDATE','DELETE','TRUNCATE'))
 and not has_table_privilege('authenticated','private.attendance_v2_schedule_versions',pg_catalog.concat_ws(',', 'SELECT','INSERT','UPDATE','DELETE','TRUNCATE')),
 'no raw immutable plan ledger rights');
select is(private.attendance_v2_complete_schedule_snapshot('38100000-0000-4000-8000-000000000001',
 '38100000-0000-4000-8000-000000000002','38100000-0000-4000-8000-000000000003','38100000-0000-4000-8000-000000000004',
 '38100000-0000-4000-8000-000000000005',1,1,'38100000-0000-4000-8000-000000000006','2027-01-31','2027-02-02',1),
 null::jsonb,'empty range without explicit independently confirmed versions is held; no synthetic revision');

select ok(private.attendance_v2_schedule_interval_touches_day('2027-01-31T09:00:00+09','2027-01-31T10:00:00+09','2027-01-31'),
 'assigned segment itself touches selected day');
select ok(private.attendance_v2_schedule_segment_conflict('2027-02-01T09:00:00+09','2027-02-01T10:00:00+09',
 '2027-01-31T09:00:00+09','2027-01-31T10:00:00+09','2027-01-31'),
 'segment on selected day under parent outside date is conflicting, not missing or no-schedule');
select ok(not private.attendance_v2_schedule_segment_conflict('2027-01-31T09:00:00+09','2027-01-31T12:00:00+09',
 '2027-01-31T09:00:00+09','2027-01-31T10:00:00+09','2027-01-31'),
 'valid contained interval retains ordinary source semantics');

set local role authenticated;
select is(public.read_attendance_v2_schedule_no_assignment_day('38100000-0000-4000-8000-000000000001','2027-01-31'),
 null::jsonb,'no session or grant, no workbench');
select is(public.propose_attendance_v2_schedule_no_assignment('38100000-0000-4000-8000-000000000001','2027-01-31',1,
 repeat('a',64),'synthetic evidence',null), 'held','guessed proposal cannot write');
select is(public.confirm_attendance_v2_schedule_no_assignment('38100000-0000-4000-8000-000000000001',
 '38100000-0000-4000-8000-000000000002','38100000-0000-4000-8000-000000000003',1,'no-proof'), 'held','guessed confirmation held');
reset role;
select is((select count(*)::int from private.attendance_v2_schedule_proposals where organization_id='38100000-0000-4000-8000-000000000001'),0,
 'unauthorized operations left no proposal');
select * from finish();
rollback;
