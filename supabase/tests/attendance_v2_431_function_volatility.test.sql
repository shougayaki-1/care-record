begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
create temporary table volatility_expected(signature text primary key,kind text not null);
insert into volatility_expected values
 ('private.attendance_v2_schedule_grant(uuid,bigint,date,text,uuid,timestamptz)','v'),
 ('private.attendance_v2_schedule_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz)','v'),
 ('private.attendance_v2_schedule_grants(uuid,date,timestamptz)','v'),
 ('private.attendance_v2_schedule_absence_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz)','v'),
 ('private.resolve_attendance_v2_ordinary_rule_items(jsonb,uuid,uuid,date,date)','s'),
 ('private.attendance_v2_external_work_payload(text,jsonb)','s'),
 ('private.attendance_v2_holiday_days_valid(date,date,jsonb)','s'),
 ('private.attendance_v2_visit_duty_payload(text,jsonb,boolean)','s'),
 ('private.attendance_v2_visit_month_day_projection(date,jsonb,jsonb,bigint,bigint)','s'),
 ('private.attendance_v2_visit_payroll_seal_pin(jsonb,date,date,bigint,bigint)','s'),
 ('private.attendance_v2_payroll_evidence_matches_time_frame(jsonb,jsonb,text,text)','s');

select is((select count(*) from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature) and p.provolatile::text=e.kind),11::bigint,
 'all eleven existing signatures declare the correct volatility');
select is((select count(*) from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature) where not p.prosecdef
 and p.proconfig @> array['search_path=""']),11::bigint,
 'all validators/evaluators remain invoker-only with fixed empty search paths');
select ok(not exists(select 1 from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature)
 cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 where pg_catalog.has_function_privilege(r.role_name,p.oid,'execute'))
 and not exists(select 1 from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature),
 lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
 where a.grantee=0 and a.privilege_type='EXECUTE'),
 'metadata changes grant no execution to PUBLIC or any runtime role');
select ok(not exists(select 1 from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature)
 join pg_catalog.pg_depend d on d.refclassid='pg_catalog.pg_proc'::regclass and d.refobjid=p.oid),
 'changed routines do not back persisted indexes, constraints or other catalog dependents');
select ok((select bool_and(p.proisstrict) and count(*)=2 from volatility_expected e join pg_catalog.pg_proc p
 on p.oid=pg_catalog.to_regprocedure(e.signature)
 where p.proname in ('attendance_v2_visit_month_day_projection','attendance_v2_visit_payroll_seal_pin')),
 'existing strict null handling remains on both visit projection helpers');
select * from finish();
rollback;
