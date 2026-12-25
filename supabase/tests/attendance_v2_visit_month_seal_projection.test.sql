begin;
select plan(14);
create temporary table v_fixture as
select '{"status":"confirmed","workDate":"2026-08-02","employerCoverage":"verified-single-office","sourcePin":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceKind":"visit-duty","sourceRevision":701,"approvalRevision":702,"assignmentVersion":10,"employmentVersion":20,"workedSeconds":16200,"explicitNonwork":false,"duties":[{"dutyId":"00000000-0000-4000-8000-000000000001","dutyVersion":"701:702","span":{"startSecond":1785627000,"endSecond":1785645000},"evidence":[{"reference":"701:702:1","kind":"confirmed-attendance","startSecond":1785627000,"endSecond":1785639600},{"reference":"701:702:2","kind":"confirmed-break","startSecond":1785639600,"endSecond":1785641400},{"reference":"701:702:3","kind":"confirmed-attendance","startSecond":1785641400,"endSecond":1785645000}]}]}'::jsonb actual,
 '{"status":"configured","sourceSelection":"care_records","selectionRevision":5,"headVersion":6}'::jsonb selection;
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual,selection,10,20)->>'sourceKind' from v_fixture),'visit-duty','new visit seal stays distinct');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual,selection,10,20)->>'confirmedWorkedSeconds' from v_fixture),'16200','approved precise work seconds');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual,selection,10,20)->>'sourcePin' from v_fixture),repeat('a',64),'pin of actual source retained');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual||'{"sourceKind":"confirmed-nonwork","explicitNonwork":true,"workedSeconds":0,"duties":[]}'::jsonb,selection,10,20)->>'nonworkKind' from v_fixture),'confirmed-visit-duty-no-work','explicit nonwork remains visit-sourced');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual||'{"status":"held"}'::jsonb,selection,10,20) from v_fixture),null::jsonb,'held is not counted');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual||'{"sourceKind":"manual"}'::jsonb,selection,10,20) from v_fixture),null::jsonb,'manual never disguised as visit');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual,selection||'{"sourceSelection":"manual"}'::jsonb,10,20) from v_fixture),null::jsonb,'unselected source held');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual||'{"approvalRevision":0}'::jsonb,selection,10,20) from v_fixture),null::jsonb,'absence of approval not accepted');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',actual||'{"workedSeconds":16201}'::jsonb,selection,10,20) from v_fixture),null::jsonb,'interval sum cannot be rounded or altered');
select is((select private.attendance_v2_visit_month_day_projection(date '2026-08-02',jsonb_set(actual,'{duties,0,evidence,1,reference}','"701:703:2"'),selection,10,20) from v_fixture),null::jsonb,'mixed source/approval pin rejected');
select ok(private.attendance_v2_legacy_ordinary_month_sources('[{"state":"work"},{"state":"confirmed-nonwork"}]'::jsonb),'old source schema still admitted by this narrow guard');
select is(private.attendance_v2_legacy_ordinary_month_sources('[{"state":"work"},{"state":"work","sourceKind":"visit-duty"}]'::jsonb),false,'mixed visit source disallowed in old monetary path');
select is(private.attendance_v2_legacy_ordinary_month_sources('[{"state":"confirmed-nonwork","sourceKind":"visit-duty"}]'::jsonb),false,'zero visit day also rejected by old monetary path');
select ok(not has_function_privilege('authenticated','private.attendance_v2_visit_month_day_projection(date,jsonb,jsonb,bigint,bigint)','EXECUTE')
 and not has_function_privilege('service_role','private.attendance_v2_visit_month_day_projection(date,jsonb,jsonb,bigint,bigint)','EXECUTE'),'projection not public runtime boundary');
select * from finish();
rollback;
