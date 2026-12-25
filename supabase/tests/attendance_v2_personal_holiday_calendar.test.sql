begin;
select plan(27);

select ok(private.attendance_v2_holiday_range_valid('2027-01-30','2027-02-02'),'arbitrary cross-month JST date range');
select ok(private.attendance_v2_holiday_range_valid('2028-02-28','2028-03-01'),'leap-day range');
select ok(not private.attendance_v2_holiday_range_valid('2027-01-01','2028-02-01'),'range too large');
select ok(not private.attendance_v2_holiday_range_valid('2027-02-01','2027-02-01'),'empty period cannot be a valid calendar');

create temporary table holiday_fixture(days jsonb, pair jsonb) on commit drop;
insert into holiday_fixture values(
 '[{"day":"2027-01-30","basis":"rule_designation","evidenceRef":"synthetic-a","statutoryHoliday":true,"scheduledHoliday":false,"publicHoliday":false,"officeHoliday":false,"specialPremiumDay":false},
   {"day":"2027-01-31","basis":"rule_designation","evidenceRef":"synthetic-b","statutoryHoliday":false,"scheduledHoliday":false,"publicHoliday":true,"officeHoliday":false,"specialPremiumDay":false},
   {"day":"2027-02-01","basis":"rule_designation","evidenceRef":"synthetic-c","statutoryHoliday":false,"scheduledHoliday":true,"publicHoliday":false,"officeHoliday":false,"specialPremiumDay":false}]',
 '[{"kind":"predesignated_substitute","originalDay":"2027-01-30","replacementDay":"2027-01-31","evidenceRef":"synthetic-pair"}]');
select ok(private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',days),'all explicit day rows valid') from holiday_fixture;
select ok(not private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',days-1),'missing date denied') from holiday_fixture;
select ok(not private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',jsonb_set(days,'{1,day}','"2027-01-30"')),'duplicate day denied') from holiday_fixture;
select ok(not private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',jsonb_set(days,'{1,statutoryHoliday}','null')),'unknown classification is not false') from holiday_fixture;
select ok(not private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',jsonb_set(days,'{1,evidenceRef}','""')),'missing evidence denied') from holiday_fixture;
select ok(not private.attendance_v2_holiday_days_valid('2027-01-30','2027-02-02',jsonb_set(days,'{1,approved}','true')),'caller supplied approval denied') from holiday_fixture;
select ok(private.attendance_v2_holiday_adjustments_valid(days,pair),'paired prospective substitution input structurally valid; not approval') from holiday_fixture;
select ok(not private.attendance_v2_holiday_adjustments_valid(days,jsonb_set(pair,'{0,replacementDay}','"2027-02-02"')),'pair outside range denied') from holiday_fixture;
select ok(not private.attendance_v2_holiday_adjustments_valid(days,jsonb_set(pair,'{0,replacementDay}','"2027-02-01"')),'replacement already scheduled holiday denied for supported transfer') from holiday_fixture;
select ok(not private.attendance_v2_holiday_adjustments_valid(days,pair||pair),'duplicate adjustment denied') from holiday_fixture;
select ok(private.attendance_v2_holiday_adjustments_valid(days,jsonb_set(pair,'{0,kind}','"retroactive_rest"')),'compensatory rest has separate input kind; native duty evidence required later') from holiday_fixture;

select is((select count(*)::int from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname in ('attendance_v2_holiday_calendar_proposals','attendance_v2_holiday_calendar_versions','attendance_v2_holiday_calendar_days')
    and c.relrowsecurity and c.relforcerowsecurity),3,'all ledgers forced RLS');
select ok(not has_table_privilege('authenticated','private.attendance_v2_holiday_calendar_proposals','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('authenticated','private.attendance_v2_holiday_calendar_days','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('service_role','private.attendance_v2_holiday_calendar_versions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),'no raw runtime table access');
select ok(not has_function_privilege('anon','public.read_attendance_v2_holiday_calendar(uuid,date,date)','EXECUTE')
  and not has_function_privilege('mcp_import','public.read_attendance_v2_own_holiday_calendar(uuid,date,bigint,bigint)','EXECUTE')
  and not has_function_privilege('service_role','public.confirm_attendance_v2_holiday_calendar(uuid,uuid,uuid,bigint,text)','EXECUTE'),'no extra public runtime privilege');
select ok(not has_function_privilege('authenticated','private.resolve_attendance_v2_holiday_calendar(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,jsonb)','EXECUTE'),'internal canonical provider is not public');
select ok(has_function_privilege('authenticated','public.read_attendance_v2_holiday_calendar(uuid,date,date)','EXECUTE')
  and has_function_privilege('authenticated','public.propose_attendance_v2_holiday_calendar(uuid,date,date,bigint,text,jsonb,jsonb,text)','EXECUTE'),'authorized browser entry executables alone');

-- Mask pairing dates outside the read range; own user does not receive
-- evidence refs or unseen-month dates. No source/role fixture is fabricated.
select is(private.attendance_v2_holiday_project_heads(
 '[{"day":"2027-01-30","version":7,"row":{"day":"2027-01-30","evidenceRef":"hidden"},
 "adjustments":[{"originalDay":"2027-01-30","replacementDay":"2027-01-31","decidedAt":"2027-01-01T00:00:00Z",
 "input":{"kind":"predesignated_substitute","originalDay":"2027-01-30","replacementDay":"2027-01-31","evidenceRef":"hidden-pair"}}]}]',false)
  ->0->'adjustment'->>'role','original','authorized day retains explicit adjustment role');
select ok(not (private.attendance_v2_holiday_project_heads(
 '[{"day":"2027-01-30","version":7,"row":{"day":"2027-01-30","evidenceRef":"hidden"},
 "adjustments":[{"originalDay":"2027-01-30","replacementDay":"2027-01-31","decidedAt":"2027-01-01T00:00:00Z",
 "input":{"kind":"predesignated_substitute","originalDay":"2027-01-30","replacementDay":"2027-01-31","evidenceRef":"hidden-pair"}}]}]',false)
  ->0->'adjustment' ? 'replacementDay'),'outside-range counterpart date withheld');

select is(private.attendance_v2_holiday_project_heads(
 '[{"day":"2027-01-30","version":7,"row":{"day":"2027-01-30","evidenceRef":"hidden"},
 "adjustments":[{"originalDay":"2027-01-30","replacementDay":"2027-01-31","decidedAt":"2027-01-01T00:00:00Z",
 "input":{"kind":"predesignated_substitute","originalDay":"2027-01-30","replacementDay":"2027-01-31","evidenceRef":"hidden-pair"}}]},
 {"day":"2027-01-31","version":7,"row":{"day":"2027-01-31","evidenceRef":"hidden"}}]',true)
  ->0->'adjustment','{"kind":"predesignated_substitute","decidedAt":"2027-01-01T00:00:00Z","role":"original"}'::jsonb,
  'own full pair still returns exact masked shape');
select is(private.attendance_v2_holiday_project_heads(
 '[{"day":"2027-01-30","version":7,"row":{"day":"2027-01-30","evidenceRef":"hidden"},
 "adjustments":[{"originalDay":"2027-01-30","replacementDay":"2027-01-31","decidedAt":"2027-01-01T00:00:00Z",
 "input":{"kind":"predesignated_substitute","originalDay":"2027-01-30","replacementDay":"2027-01-31","evidenceRef":"hidden-pair"}}]},
 {"day":"2027-01-31","version":7,"row":{"day":"2027-01-31","evidenceRef":"hidden"}}]',false)
  ->0->'adjustment'->>'replacementDay','2027-01-31','admin pair dates only within full authorized range');

set local role authenticated;
select is(public.read_attendance_v2_holiday_calendar_admission('35000000-0000-4000-8000-000000000001'),null::jsonb,'unauthenticated actor with runtime role has no admission');
select is(public.read_attendance_v2_holiday_calendar('35000000-0000-4000-8000-000000000001','2027-01-30','2027-02-02'),null::jsonb,'no unauthorized workbench');
select is(public.confirm_attendance_v2_holiday_calendar('35000000-0000-4000-8000-000000000001',
  '35000000-0000-4000-8000-000000000002','35000000-0000-4000-8000-000000000003',1,'no-proof'),'held','guessed confirmation denied');
reset role;
select * from finish();
rollback;
