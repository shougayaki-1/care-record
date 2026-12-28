begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
select is((select count(*) from pg_class c where c.relnamespace='private'::regnamespace and c.relname in
 ('attendance_v2_external_payroll_results','attendance_v2_external_payroll_materials','attendance_v2_external_payroll_events')
 and c.relrowsecurity and c.relforcerowsecurity),3::bigint,'protected external ledgers force RLS');
select ok(not exists(select 1 from pg_class c cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where c.relnamespace='private'::regnamespace and c.relname like 'attendance_v2_external_payroll_%' and c.relkind='r'
 and has_table_privilege(a.r,c.oid,'select,insert,update,delete,truncate')),'no runtime access to external result custody');
select ok(not exists(select 1 from pg_proc f cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where f.pronamespace='private'::regnamespace and f.proname like '%attendance_v2_external_payroll%'
 and has_function_privilege(a.r,f.oid,'execute')),'no runtime protected intake or unscoped resolver');
select is((select count(*) from pg_trigger where tgname='external_payroll_immutable' and not tgisinternal),3::bigint,'all external ledgers immutable');
select ok(not exists(select 1 from pg_proc f cross join unnest(array['anon','authenticated','service_role','mcp_import']) a(r)
 where f.oid in ('public.read_attendance_v2_external_payroll_result(uuid,uuid)'::regprocedure,
 'public.apply_attendance_v2_external_payroll_result(uuid,uuid,text,text,uuid,text)'::regprocedure)
 and (has_function_privilege(a.r,f.oid,'execute')<>(a.r='authenticated') or not f.prosecdef)),'only authenticated can enter guarded external workflow');
select is(public.read_attendance_v2_external_payroll_result(gen_random_uuid(),gen_random_uuid()),'{"status":"denied"}'::jsonb,'unknown external result denied');
select is(public.apply_attendance_v2_external_payroll_result(gen_random_uuid(),gen_random_uuid(),'retrieve',repeat('a',64),gen_random_uuid(),''),
 '{"status":"held"}'::jsonb,'unknown result cannot issue or disclose');
select is(private.admit_attendance_v2_external_payroll_result(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 repeat('b',64),36000,17800,array[gen_random_uuid()],clock_timestamp()+interval '5 minutes'),null::uuid,'no actual approved source/value cannot admit');
select is(private.withdraw_attendance_v2_external_payroll_result(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()),false,'missing target cannot withdraw');
select is((select count(*) from pg_trigger where tgname='prevent_external_payroll_overlap' and not tgisinternal),4::bigint,'source switching, legacy offer/case and internal verification guarded');
select is((select count(*) from pg_trigger where tgname='prevent_external_payroll_material_reuse' and not tgisinternal),10::bigint,'cross-ledger protected material reuse guarded including multirate');
select ok(exists(select 1 from pg_trigger t where t.tgname='prevent_external_payroll_material_reuse'
 and t.tgrelid='private.attendance_v2_multirate_materials'::regclass and t.tgfoid='private.attendance_v2_guard_external_payroll_material()'::regprocedure
 and t.tgenabled='O' and t.tgtype=7),'same native trigger attached to multirate material insert');
select ok(position('pg_try_advisory_xact_lock' in pg_get_functiondef('private.attendance_v2_guard_external_payroll_material()'::regprocedure))>0,
 'shared lock is nonblocking to avoid cross-employer lock-order inversion');
-- Integration native scope test: an event with unchanged arithmetic must
-- change the actor-independent dependency pin. This does not claim actual
-- external workflow authorization; that requires enrolled #231 actors.
select ok(position('attendance_v2_dependency_snapshot' in pg_get_functiondef('private.attendance_v2_external_payroll_case(uuid,uuid,boolean)'::regprocedure))
 < position('read_attendance_v2_ordinary_payroll_candidate_case' in pg_get_functiondef('private.attendance_v2_external_payroll_case(uuid,uuid,boolean)'::regprocedure)),
 'snapshot acquired before native candidate');
select ok(position('dependencyPin' in pg_get_functiondef('private.attendance_v2_external_payroll_case(uuid,uuid,boolean)'::regprocedure))>0
 and position('attendance_v2_dependency_lock' in pg_get_functiondef('private.attendance_v2_external_payroll_case(uuid,uuid,boolean)'::regprocedure))>0,
 'same dependency pin included in private stage snapshot and shared write lock');
-- Numeric fragment only, does not create an authorized real workflow.
create function pg_temp.external_compare_frame() returns jsonb language sql as $$
 with dates as (select date '2026-11-29'+i d, i from generate_series(0,34) i),
 rows as (select d,i,extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint m,d=date '2026-12-14' work from dates)
 select jsonb_build_object('periodStart','2026-12-01','periodEndExclusive','2027-01-01','sealedWorkedSeconds',36000,
 'rule','{"regime":"ordinary","ruleVersion":1,"dailyLimitSeconds":28800,"weekStartsOn":0,"weeklyLimitSeconds":144000,"nightWindow":{"startSecond":79200,"endSecond":18000},"monthlyOvertimePeriod":{"startDay":1}}'::jsonb,
 'calendar',jsonb_build_object('scope','{"ruleRevision":"1"}'::jsonb,'state','approved','adjustments','[]'::jsonb,
 'days',jsonb_agg(jsonb_build_object('dateJst',d,'statutoryHoliday',i%7=0,'scheduledHoliday',i%7=6) order by i)),
 'window',jsonb_build_object('startSecond',extract(epoch from '2026-11-29 00:00:00+09'::timestamptz)::bigint,
 'endSecond',extract(epoch from '2027-01-03 00:00:00+09'::timestamptz)::bigint),
 'actualDays',jsonb_agg(jsonb_build_object('workDate',d,'sourceKind',case when work then 'manual' else 'confirmed-nonwork' end,
 'workedSeconds',case when work then 36000 else 0 end,'explicitNonwork',not work,'duties',case when work then jsonb_build_array(jsonb_build_object(
 'span',jsonb_build_object('startSecond',m+32400,'endSecond',m+72000),
 'evidence',jsonb_build_array(jsonb_build_object('kind','confirmed-attendance','startSecond',m+32400,'endSecond',m+50400),
 jsonb_build_object('kind','confirmed-break','startSecond',m+50400,'endSecond',m+54000),
 jsonb_build_object('kind','confirmed-attendance','startSecond',m+54000,'endSecond',m+72000)))) else '[]'::jsonb end) order by i),
 'externalDays',jsonb_agg(jsonb_build_object('workDate',d,'kind','no-external-work') order by i)) from rows
$$;
create function pg_temp.external_compare_money() returns jsonb language sql as $$
 select '{"sourceKind":"external-confirmed","sourceFamily":"legacy-manual","hourlyYen":"1600","roundingMode":"none",
 "statutory":[{"category":"ordinary-overtime","requiredBps":2500,"proposedBps":2500},{"category":"over60","requiredBps":5000,"proposedBps":5000},
 {"category":"holiday","requiredBps":3500,"proposedBps":3500},{"category":"night","requiredBps":2500,"proposedBps":2500}],
 "allowances":[{"label":"Synthetic confirmed allowance","amountYen":"1000","creditCategory":null,"stackingMode":"coexist","stackingGroup":null}],"expenses":[]}'::jsonb
$$;
select ok(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame(),pg_temp.external_compare_money(),36000,17800),'external amount matches independent comparison T03 exact total');
select is(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame(),pg_temp.external_compare_money(),36000,17801),false,'different external gross held');
select is(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame(),pg_temp.external_compare_money(),36001,17800),false,'different external seconds held');
select is(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame(),pg_temp.external_compare_money()||'{"sourceKind":"internal"}',36000,17800),false,'internal source cannot be admitted as external');
select is(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame(),pg_temp.external_compare_money()||'{"roundingMode":"confirmed-final-yen-ceiling"}',36000,17800),false,'unverified external rounding held');
select is(private.attendance_v2_external_payroll_comparison(pg_temp.external_compare_frame()-'externalDays',pg_temp.external_compare_money(),36000,17800),false,'missing time evidence held');
select is(private.attendance_v2_verify_payroll_amount(pg_temp.external_compare_frame(),pg_temp.external_compare_money()),null::jsonb,'existing formal internal verifier still rejects external kind');
select * from finish();
rollback;
