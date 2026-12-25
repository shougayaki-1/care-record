begin;
select plan(15);
create temp table visit_payroll_seal_fixture as
select jsonb_build_object(
 'periodStart','2026-06-01','periodEndExclusive','2026-07-01','modeVersion',1,'headVersion',90,'resultVersion',91,
 'confirmedWorkedSeconds',28800,
 'days',(select jsonb_agg(jsonb_build_object('day',date '2026-06-01'+i,
  'assignmentVersion',10,'employmentVersion',11,'approvedRevision',100+i,'settingRevision',20,'settingHeadVersion',21,
  'state',case when i=0 then 'work' else 'confirmed-nonwork' end,
  'confirmedWorkedSeconds',case when i=0 then 28800 else 0 end)
  ||case when i=0 then jsonb_build_object('sourceKind','visit-duty','sourceRevision',200,'sourcePin',repeat('a',64))
   when i=1 then jsonb_build_object('sourceKind','visit-duty','sourceRevision',201,'sourcePin',repeat('b',64),'nonworkKind','confirmed-visit-duty-no-work')
   else jsonb_build_object('nonworkKind','confirmed-no-work') end order by i)
  from generate_series(0,29) i)
) sealed;
select is(private.attendance_v2_visit_payroll_seal_pin(sealed,'2026-06-01','2026-07-01',10,11),
 private.attendance_v2_month_close_hash(sealed),'visit work and explicit no-work mixed with legacy no-work require exact sealed data')
from visit_payroll_seal_fixture;
select isnt(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{days,0,sourcePin}',to_jsonb(repeat('c',64))),'2026-06-01','2026-07-01',10,11),
 private.attendance_v2_visit_payroll_seal_pin(sealed,'2026-06-01','2026-07-01',10,11),
 'changed visit source cannot reuse pinned evidence')
from visit_payroll_seal_fixture;
select isnt(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{resultVersion}','92'),'2026-06-01','2026-07-01',10,11),
 private.attendance_v2_visit_payroll_seal_pin(sealed,'2026-06-01','2026-07-01',10,11),
 'even an otherwise identical re-seal has a new result pin')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{days,1,nonworkKind}','"confirmed-no-work"'),'2026-06-01','2026-07-01',10,11),null::text,
 'visit no-work is not legacy no-work') from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 sealed #- '{days,0,sourcePin}','2026-06-01','2026-07-01',10,11),null::text,'missing visit proof is held')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 sealed #- '{days,1,sourceRevision}','2026-06-01','2026-07-01',10,11),null::text,'missing independent no-work revision held')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{days,0,sourceKind}','null'),'2026-06-01','2026-07-01',10,11),null::text,'unknown tag held')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{days,1,day}','"2026-06-01"'),'2026-06-01','2026-07-01',10,11),null::text,'duplicate date held')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 sealed,'2026-06-01','2026-07-01',20,11),null::text,'different employment assignment held')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(sealed,'{confirmedWorkedSeconds}','0'),'2026-06-01','2026-07-01',10,11),null::text,'zero is not a substitute for work')
from visit_payroll_seal_fixture;
select is(private.attendance_v2_visit_payroll_seal_pin(
 jsonb_set(jsonb_set(sealed #- '{days,0,sourceKind}' #- '{days,1,sourceKind}','{days,1,nonworkKind}','"confirmed-no-work"'),
 '{days,0,sourceRevision}','200'),'2026-06-01','2026-07-01',10,11),null::text,'legacy-only month does not get a visit pin')
from visit_payroll_seal_fixture;
select ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r(role)
 where n.nspname='private' and p.proname in ('attendance_v2_visit_payroll_seal_pin',
  'admit_attendance_v2_payroll_value_offer_for_family','admit_attendance_v2_payroll_visit_value_offer',
  'admit_attendance_v2_payroll_ordinary_value_offer')
 and pg_catalog.has_function_privilege(r.role,p.oid,'execute')),'no application role can create visit attestation');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r(role)
 where n.nspname='private' and c.relname='attendance_v2_payroll_ordinary_value_offers'
 and pg_catalog.has_table_privilege(r.role,c.oid,'select,insert,update,delete,truncate')),'sealed attestation column is private');
select ok(not private.attendance_v2_legacy_ordinary_month_sources(sealed->'days'),'legacy hourly payroll rejects visit month')
from visit_payroll_seal_fixture;
select ok(private.attendance_v2_legacy_ordinary_month_sources('[{"state":"work"}]'),'legacy untagged guard remains compatible');

select * from finish();
rollback;
