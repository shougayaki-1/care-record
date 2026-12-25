-- Pure compatibility and ACL tests only; no synthetic grant or actual
-- month close write. Signed Web/DB business acceptance remains separate.
begin;
select plan(10);
create temporary table visit_reseal_examples as
with days as (
 select jsonb_agg(jsonb_build_object('day',date '2026-08-01'+i,'state','work','approvedRevision',700+i,
  'sourceRevision',100+i,'confirmedWorkedSeconds',16200,'assignmentVersion',10,'employmentVersion',20,
  'settingRevision',5,'settingHeadVersion',6,'sourceKind','visit-duty','sourcePin',repeat('a',64)) order by i) old_visit
 from generate_series(0,30) q(i)
), manual as (
 select old_visit,
 (select jsonb_agg(x.v-'sourceKind'-'sourcePin' order by x.k) from jsonb_array_elements(old_visit) with ordinality x(v,k)) old_manual from days
)
select old_visit,old_manual,
 jsonb_set(old_visit,'{1}',(old_visit->1)||jsonb_build_object('approvedRevision',801,'sourceRevision',802,'sourcePin',repeat('b',64),
   'state','confirmed-nonwork','confirmedWorkedSeconds',0,'nonworkKind','confirmed-visit-duty-no-work')) changed_visit,
 jsonb_set(old_manual,'{1}',(old_manual->1)||jsonb_build_object('approvedRevision',901,'sourceRevision',902)) changed_manual
from manual;
select is((select private.attendance_v2_single_reseal_day(old_visit,changed_visit)->'current'->>'day' from visit_reseal_examples),
 '2026-08-02','one visit correction, including explicit no-work, remains actionable');
select is((select private.attendance_v2_single_reseal_day(old_manual,changed_manual)->'current'->>'approvedRevision' from visit_reseal_examples),
 '901','old manual one-day correction remains actionable');
select is((select private.attendance_v2_single_reseal_day(old_visit,jsonb_set(changed_visit,'{1,settingRevision}','7')) from visit_reseal_examples),
 null::jsonb,'changed selection revision cannot masquerade as routine correction');
select is((select private.attendance_v2_single_reseal_day(old_visit,jsonb_set(changed_visit,'{1,sourcePin}',to_jsonb(repeat('a',64)))) from visit_reseal_examples),
 null::jsonb,'unchanged source pin cannot become new visit close');
select is((select private.attendance_v2_single_reseal_day(old_visit,jsonb_set(changed_visit,'{1}',(changed_visit->1)-'sourceKind')) from visit_reseal_examples),
 null::jsonb,'cross-source conversion is not a one-day correction');
select is((select private.attendance_v2_single_reseal_day(old_visit,jsonb_set(changed_visit,'{3,approvedRevision}','1001')) from visit_reseal_examples),
 null::jsonb,'second altered day prevents reseal');
select ok((select private.attendance_v2_reseal_matches_event(private.attendance_v2_single_reseal_day(old_visit,changed_visit),
 jsonb_populate_record(null::private.attendance_v2_month_reopen_events,jsonb_build_object('visit_approval_version',801,
 'visit_source_pin',repeat('b',64),'corrected_work_date','2026-08-02'))) from visit_reseal_examples),'visit event pins match exact revision and source');
select is((select private.attendance_v2_reseal_matches_event(private.attendance_v2_single_reseal_day(old_visit,changed_visit),
 jsonb_populate_record(null::private.attendance_v2_month_reopen_events,jsonb_build_object('approval_version',801,'corrected_work_date','2026-08-02'))) from visit_reseal_examples),
 false,'identical numeric manual approval cannot adopt visit revision');
select is((select private.attendance_v2_reseal_matches_event(private.attendance_v2_single_reseal_day(old_visit,changed_visit),
 jsonb_populate_record(null::private.attendance_v2_month_reopen_events,jsonb_build_object('visit_approval_version',801,'visit_source_pin',repeat('c',64),
 'corrected_work_date','2026-08-02'))) from visit_reseal_examples),false,'a second source revision never silently adopted');
select ok(not has_function_privilege('authenticated','private.attendance_v2_reseal_matches_event(jsonb,private.attendance_v2_month_reopen_events)','execute')
 and not has_function_privilege('service_role','private.attendance_v2_reseal_matches_event(jsonb,private.attendance_v2_month_reopen_events)','execute'),'helper remains private');
select * from finish();
rollback;
