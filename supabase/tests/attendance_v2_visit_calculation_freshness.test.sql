-- Pure exact comparison and consumer wiring; the genuine cross-boundary
-- mutation/role test requires a real isolated browser fixture, never fake grants.
begin;
select plan(9);
create temp table visit_calculation_samples as select
 '{"person":"fixture","personPins":{"assignment":1,"employment":2},"selection":{"status":"configured","sourceSelection":"care_records","settingRevision":7}}'::jsonb as scope,
 jsonb_build_object('status','confirmed','workDate','2026-07-01','sourcePin',repeat('a',64),
  'workedSeconds',3600,'approvalRevision',21,'duties',jsonb_build_array(jsonb_build_object('span',jsonb_build_array(1,3601)))) as actual;
select ok(private.attendance_v2_visit_calculation_sample_matches(scope,actual,scope,actual),'identical current boundary-day source passes') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,actual,scope,jsonb_set(actual,'{sourcePin}',to_jsonb(repeat('b',64)))),'same seconds with changed V1 fingerprint cannot pass') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,actual,jsonb_set(scope,'{selection,settingRevision}','8'),actual),'changed selected source version cannot pass') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,actual,scope,jsonb_set(actual,'{approvalRevision}','22')),'changed visit judgment cannot pass') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,actual,scope,'{"status":"held"}'::jsonb),'new or changed report requiring reconfirmation held') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,actual,null,actual),'missing scope held') from visit_calculation_samples;
select ok(not private.attendance_v2_visit_calculation_sample_matches(scope,'{"status":"held"}'::jsonb,scope,'{"status":"held"}'::jsonb),'two held outcomes never authorize a frame') from visit_calculation_samples;
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) r(role_name)
 where has_function_privilege(r.role_name,'private.attendance_v2_visit_calculation_sample_matches(jsonb,jsonb,jsonb,jsonb)','execute')),'sample equality stays private');
select ok(position('visit_samples:=visit_samples||' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('for visit_sample in select x.v' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>
 position('out_frame:=raw' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))
 and position('fresh_actual:=private.attendance_v2_visit_duty_approved_snapshot' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>
 position('for visit_sample in select x.v' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))
 and position('private.attendance_v2_visit_calculation_sample_matches(visit_sample' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>0
 and position('No result, including a held response' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure))>
 position('fresh_actual:=private.attendance_v2_visit_duty_approved_snapshot' in pg_get_functiondef('private.attendance_v2_ordinary_calculation_frame(uuid,uuid)'::regprocedure)),
 'full-window visit samples are freshly compared after frame construction before final authority');
select * from finish();
rollback;
