begin;
select plan(9);

select ok(private.attendance_v2_holiday_needs_schedule('[{"day":"2027-01-31","basis":"shift_designation"},{"day":"2027-02-01","basis":"rule_designation"}]'),
 'mixed calendar requires genuine roster pin on shift-designated date');
select ok(not private.attendance_v2_holiday_needs_schedule('[{"day":"2027-01-31","basis":"fixed_weekday"},{"day":"2027-02-01","basis":"rule_designation"}]'),
 'fixed and rule designation remain independent of roster version');
select is(private.attendance_v2_holiday_schedule_link(
 jsonb_build_object('scheduleRevision',repeat('a',64),'versionPins','[{"day":"2027-01-31","version":3},{"day":"2027-02-01","version":4}]'::jsonb),
 '[{"day":"2027-01-31","basis":"shift_designation"},{"day":"2027-02-01","basis":"rule_designation"}]'),
 jsonb_build_object('scheduleRevision',repeat('a',64),'versionPins','[{"day":"2027-01-31","version":3}]'::jsonb),
 'exact approved shift-designated dependency subset and original complete roster receipt');
select is(private.attendance_v2_holiday_schedule_link(
 jsonb_build_object('scheduleRevision',repeat('a',64),'versionPins','[{"day":"2027-01-31","version":3}]'::jsonb),
 '[{"day":"2027-01-31","basis":"fixed_weekday"}]'),null::jsonb,'no invented roster dependency for fixed basis');
select ok(not private.attendance_v2_holiday_schedule_link_current(null,'2027-01-31','2027-02-02',
 '[{"day":"2027-01-31","basis":"shift_designation"}]'::jsonb,null),
 'old unpinned shift-designated approval is not current');
select ok(private.attendance_v2_holiday_schedule_link_current(null,'2027-01-31','2027-02-02',
 '[{"day":"2027-01-31","basis":"rule_designation"}]'::jsonb,null),
 'fixed/rule link absence independent; not a grant or rule approval');
select ok(not has_function_privilege('authenticated','private.attendance_v2_holiday_schedule_coverage(jsonb,date,date)','EXECUTE')
 and not has_function_privilege('authenticated','private.attendance_v2_holiday_propose_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)','EXECUTE'),
 'native roster helpers cannot be directly invoked by runtime roles');
select ok(has_function_privilege('authenticated','public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)','EXECUTE')
 and not has_function_privilege('anon','public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)','EXECUTE')
 and not has_function_privilege('mcp_import','public.propose_attendance_v2_holiday_calendar_with_schedule(uuid,date,date,bigint,text,jsonb,jsonb,text,text)','EXECUTE'),
 'browser-only new explicit source pin routine');
set local role authenticated;
select is(public.propose_attendance_v2_holiday_calendar_with_schedule('39500000-0000-4000-8000-000000000001','2027-01-31','2027-02-01',1,
 repeat('a',64),'[]','[]','synthetic',repeat('b',64)),'held','guessed grant and roster pin never writes');
reset role;
select * from finish();
rollback;
