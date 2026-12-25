begin;
set search_path=public,extensions,pg_temp;
select plan(13);
select ok(not has_function_privilege('authenticated','private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date)','EXECUTE')
 and not has_function_privilege('authenticated','private.attendance_v2_ordinary_calculation_frame(uuid,uuid)','EXECUTE'),'private native provider not directly callable');
select ok(has_function_privilege('authenticated','public.read_attendance_v2_ordinary_calculation_case(uuid,uuid)','EXECUTE')
 and not has_function_privilege('anon','public.read_attendance_v2_ordinary_calculation_case(uuid,uuid)','EXECUTE')
 and not has_function_privilege('mcp_import','public.list_attendance_v2_ordinary_calculation_cases(uuid)','EXECUTE'),'authenticated read-only surface');
select is(public.read_attendance_v2_ordinary_calculation_case(null,null),'{"status":"denied"}'::jsonb,'missing scope/case not a held disclosure');
select is(public.list_attendance_v2_ordinary_calculation_cases(null),'{"status":"denied"}'::jsonb,'unselected scope denied');
select ok(position('attendance-ordinary-calculation-read' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date)'::regprocedure))>0
 and position('attendance_v2_ordinary_grant_provenance' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date)'::regprocedure))>0,
 'specific protected current purpose, not ordinary view or payroll grant');
select ok(position('read_attendance_v2_confirmed_month_artifact' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('read_attendance_v2_approved_actual_day' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'actual current sealed result plus each independently approved day');
select ok(position('read_attendance_v2_external_work_confirmed_day' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('no-external-work' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'absence/unconfirmed external does not become zero');
select ok(position('resolve_attendance_v2_ordinary_rule_version' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('resolve_attendance_v2_holiday_calendar' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('resolve_attendance_v2_confirmed_schedule_range' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'current rule, independent calendar and complete schedule all needed');
select ok(position('sourcePin' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('framePin' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'exact native source and complete frame version pins');
select ok(position('decidedAtEpochMicroseconds' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('originalDutyEndedAtEpochMicroseconds' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'protected timestamp chronology uses exact microsecond decimal projection, not rounded minutes');
select ok(position('shift_designation' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0,
 'no approval-time roster link presumed from current schedule');
select ok(position('last_organization_id=p_org' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_sealed_case(uuid,uuid)'::regprocedure))
 < position('for share' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_sealed_case(uuid,uuid)'::regprocedure))
 and position('attendance-ordinary-calculation-read' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_sealed_case(uuid,uuid)'::regprocedure))
 < position('for share' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_sealed_case(uuid,uuid)'::regprocedure)),
 'coarse selected-workspace and actual purpose prefilter before employer lock');
select ok(position('attendance_v2_worker_binding_case_applications' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date)'::regprocedure))>0
 and position('g.holder_actor_id,i.holder_actor_id,subject_actor' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_grant(private.attendance_v2_month_close_artifacts,text,date,date)'::regprocedure))>0,
 'lock the subject of the proven independent binding and current principals');
select * from finish();
rollback;
