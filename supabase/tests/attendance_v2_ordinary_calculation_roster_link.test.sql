begin;
set search_path=public,extensions,pg_temp;
select plan(3);
select ok(position('scheduleApprovalPins' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('scheduleApprovalPins' in pg_get_functiondef('private.resolve_attendance_v2_holiday_calendar(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,jsonb)'::regprocedure))>0,
 'native producer and consumer share actual approval-time roster pin contract');
select ok(position('shift_pins' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('versionPins' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'exact shift-only subset of current roster required');
select ok(not has_function_privilege('authenticated','private.attendance_v2_ordinary_calculation_frame(uuid,uuid)','EXECUTE'),
 'same private ACL after provider replacement');
select * from finish();
rollback;
