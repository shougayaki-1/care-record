-- #292. Test the change set separately from genuine user authorization.
-- No synthetic actor is granted a right here.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(18);

select ok((select relrowsecurity and relforcerowsecurity from pg_class
  where oid='private.attendance_v2_month_reopen_additional_days'::regclass),'additional days have forced RLS');
select ok(not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
  where has_table_privilege(r.actor,'private.attendance_v2_month_reopen_additional_days',
    'select,insert,update,delete,truncate,references,trigger')),'no runtime access to decision rows');
select ok(exists(select from pg_trigger where tgrelid='private.attendance_v2_month_reopen_additional_days'::regclass
  and tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure and tgenabled='O' and tgtype=58),
  'additional days are append only');
select ok((select count(*)=5 and bool_and(not p.prosecdef
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  and not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_function_privilege(r.actor,p.oid,'EXECUTE')))
  from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in
  ('attendance_v2_reseal_changes','attendance_v2_reseal_changes_match','attendance_v2_reseal_decision',
   'attendance_v2_reseal_summary','attendance_v2_reseal_legacy_reserved')),'private helpers have no runtime entry point');

create temp table months as
with days as (
  select jsonb_agg(jsonb_build_object('day',date '2028-02-01'+i,'state','work',
    'sourceRevision',100+i,'approvedRevision',200+i,'confirmedWorkedSeconds',28800,
    'assignmentVersion',1,'employmentVersion',2,'settingRevision',3,'settingHeadVersion',4,
    'sourceKind','visit-duty','sourcePin',repeat('a',64)) order by i) old_days
  from generate_series(0,28) g(i)
), first_change as (
  select old_days,jsonb_set(old_days,'{2}',(old_days->2)||jsonb_build_object(
    'state','confirmed-nonwork','sourceRevision',301,'approvedRevision',302,
    'confirmedWorkedSeconds',0,'sourcePin',repeat('b',64))) one_day from days
)
select old_days,one_day,jsonb_set(one_day,'{28}',(one_day->28)||jsonb_build_object(
  'sourceRevision',303,'approvedRevision',304,'sourcePin',repeat('c',64))) two_days,
  jsonb_populate_record(null::private.attendance_v2_month_reopen_events,jsonb_build_object(
    'reference_id',gen_random_uuid(),'visit_approval_version',302,'visit_source_pin',repeat('b',64),
    'corrected_work_date','2028-02-03','period_end_exclusive','2028-03-01')) event
  from first_change;

select is((select private.attendance_v2_reseal_summary(private.attendance_v2_reseal_changes(old_days,two_days))
  from months),'[{"workDate":"2028-02-03","approvalVersion":302,"oldSeconds":28800,"newSeconds":0},
  {"workDate":"2028-02-29","approvalVersion":304,"oldSeconds":28800,"newSeconds":28800}]'::jsonb,
  'all corrections, including zero and unchanged duration, are reviewed in calendar order');
select is((select private.attendance_v2_single_reseal_day(old_days,two_days) from months),null::jsonb,
  'legacy payroll still requires one correction');
select is((select private.attendance_v2_reseal_changes(old_days,old_days) from months),null::jsonb,'no-op rejected');
select ok((select private.attendance_v2_reseal_changes_match(private.attendance_v2_reseal_changes(old_days,one_day),event)
  from months),'original one-day event is still valid');
select is((select private.attendance_v2_reseal_changes_match(private.attendance_v2_reseal_changes(old_days,two_days),event)
  from months),false,'a second day not covered by the decision cannot be resealed');
select is((select private.attendance_v2_reseal_changes(old_days,two_days-28) from months),null::jsonb,'missing leap day');
select is((select private.attendance_v2_reseal_changes(old_days-28,two_days-28) from months),null::jsonb,
  'a shortened month on both sides is not a valid comparison');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{28,day}','"2028-02-28"')) from months),
  null::jsonb,'a duplicate date invalidates the whole set');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{28,sourcePin}',to_jsonb(repeat('a',64))))
  from months),null::jsonb,'unchanged visit pin invalidates the whole set');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{28,approvedRevision}','228'))
  from months),null::jsonb,'old approval of final day invalidates the whole set');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{28,employmentVersion}','9'))
  from months),null::jsonb,'employment change does not count as a routine correction');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{28,settingHeadVersion}','7'))
  from months),null::jsonb,'changed source setting on one day holds all changes');
select is((select private.attendance_v2_reseal_changes(old_days,two_days#-'{28,sourceKind}')
  from months),null::jsonb,'cannot switch the last date to manual work');
select is((select private.attendance_v2_reseal_changes(old_days,jsonb_set(two_days,'{6,confirmedWorkedSeconds}','1'))
  from months),null::jsonb,'an unrelated edit cannot be hidden behind two approvals');
select * from finish();
rollback;
