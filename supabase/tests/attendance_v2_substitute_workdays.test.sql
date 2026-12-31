begin;
select plan(11);
create temp table calendar_pairs(early jsonb,late jsonb) on commit drop;
with example as (select '{
 "status":"approved","ruleVersion":23,"days":[
  {"day":"2028-02-29","statutoryHoliday":true,"scheduledHoliday":false,"version":7},
  {"day":"2028-03-01","statutoryHoliday":false,"scheduledHoliday":false,"version":7}],
 "adjustments":[{"originalDay":"2028-02-29","originalVersion":7,"replacementDay":"2028-03-01","replacementVersion":7,
 "kind":"predesignated_substitute","decidedAt":"2028-02-28T14:59:59.999999Z"}]}'::jsonb c)
insert into calendar_pairs select c,jsonb_set(c,'{adjustments,0}',(c#>'{adjustments,0}')||
 '{"kind":"retroactive_rest","originalDutyEndedAt":"2028-02-29T09:00:00Z","decidedAt":"2028-02-29T10:00:00Z"}')
 from example;
select is(private.attendance_v2_classify_holiday_day(early,'2028-02-29')->>'statutoryHoliday','false',
 'one microsecond before JST midnight moves the holiday off the original leap day') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(early,'2028-03-01')->>'statutoryHoliday','true',
 'replacement is a statutory holiday, also across the month boundary') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(
 jsonb_set(early,'{adjustments,0,decidedAt}','"2028-02-28T15:00:00Z"'),'2028-02-29'),null::jsonb,
 'same-day designation is too late') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(jsonb_set(early,'{days,1,version}','8'),'2028-02-29'),null::jsonb,
 'superseding only the partner invalidates the pair') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(early#-'{days,1}','2028-02-29'),null::jsonb,
 'absent partner never implies a workday') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(late,'2028-02-29')->>'statutoryHoliday','true',
 'compensatory rest does not change the worked statutory holiday') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(late,'2028-03-01')->>'statutoryHoliday','false',
 'compensatory rest does not create another statutory holiday') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(late#-'{adjustments,0,originalDutyEndedAt}','2028-03-01'),null::jsonb,
 'rest requires a verified duty end') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(jsonb_set(late,'{adjustments,0,originalDutyEndedAt}',
 '"2028-02-29T10:00:00.000001Z"'),'2028-02-29'),null::jsonb,'decision cannot precede duty end') from calendar_pairs;
select is(private.attendance_v2_classify_holiday_day(early||'{"status":"held"}','2028-02-29'),null::jsonb,
 'unapproved input held') from calendar_pairs;
select ok(bool_and(not has_function_privilege(r,'private.attendance_v2_classify_holiday_day(jsonb,date)','EXECUTE')
 and not has_function_privilege(r,'private.attendance_v2_effective_holiday_day(private.attendance_v2_privilege_bindings,date,bigint)','EXECUTE')),
 'runtime roles have no new raw date or classification access') from unnest(array['anon','authenticated','service_role','mcp_import']) r;
select * from finish();
rollback;
