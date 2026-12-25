begin;
set search_path=public,extensions,pg_temp;
select plan(20);
-- Pure synthetic shape, never a business-source, grant, worker, or result.
create function pg_temp.item_fixture() returns jsonb language sql immutable as $$
 select '[{"itemId":"a0000000-0000-4000-8000-000000000001","economicKey":"a0000000-0000-4000-8000-000000000002","label":"合成基本給","kind":"base-pay","valuationUnit":"hour","basisTreatment":"include","basisRef":"a0000000-0000-4000-8000-000000000003","creditTreatment":"none","creditRef":null,"stackingMode":"not-applicable","stackingGroup":null,"stackingOrder":null,"rateRuleRef":"a0000000-0000-4000-8000-000000000004","sourceRef":"a0000000-0000-4000-8000-000000000005"},{"itemId":"a0000000-0000-4000-8000-000000000006","economicKey":"a0000000-0000-4000-8000-000000000007","label":"合成実費","kind":"expense","valuationUnit":"distance","basisTreatment":"not-applicable","basisRef":"a0000000-0000-4000-8000-000000000008","creditTreatment":"none","creditRef":null,"stackingMode":"not-applicable","stackingGroup":null,"stackingOrder":null,"rateRuleRef":"a0000000-0000-4000-8000-000000000009","sourceRef":"a0000000-0000-4000-8000-000000000010"}]'::jsonb;
$$;
create function pg_temp.no_round() returns jsonb language sql immutable as $$
 select '{"amountBasisId":null,"amountRuleRef":null,"amountMode":"none","stage":"final-total","timeMode":"none"}'::jsonb;
$$;
select ok(private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),pg_temp.no_round()),'explicit wage and expense classification');
select ok(not private.validate_attendance_v2_payroll_item_master(jsonb_set(pg_temp.item_fixture(),'{1,basisTreatment}','"include"'),pg_temp.no_round()),'expense cannot enter wage base');
select ok(not private.validate_attendance_v2_payroll_item_master(jsonb_set(pg_temp.item_fixture(),'{1,economicKey}',pg_temp.item_fixture()->0->'economicKey'),pg_temp.no_round()),'duplicate economic item denied');
select ok(not private.validate_attendance_v2_payroll_item_master(jsonb_set(pg_temp.item_fixture(),'{0,creditTreatment}','"eligible-with-basis"'),pg_temp.no_round()),'statutory credit needs separate evidence');
select ok(not private.validate_attendance_v2_payroll_item_master(jsonb_set(pg_temp.item_fixture(),'{0,basisTreatment}','"unknown"'),pg_temp.no_round()),'name cannot substitute explicit legal classification');
select ok(not private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),jsonb_set(pg_temp.no_round(),'{amountMode}','"floor"')),'free floor rejected');
select ok(not private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),jsonb_set(pg_temp.no_round(),'{timeMode}','"daily"')),'daily or intermediate rounding rejected');
select ok(private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),
 '{"amountBasisId":"a0000000-0000-4000-8000-000000000011","amountRuleRef":"a0000000-0000-4000-8000-000000000012","amountMode":"documented-final-held","stage":"final-total","timeMode":"none"}'::jsonb),'documented final rounding stored as HELD metadata only');
select ok(not private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),jsonb_set(pg_temp.no_round(),'{amountMode}','"documented-final-held"')),'missing final rounding evidence held');
select ok(not private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture()||jsonb_build_array((pg_temp.item_fixture()->0)-'basisRef'),pg_temp.no_round()),'unknown or missing inventory evidence refused');
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private'
 and c.relname in ('attendance_v2_payroll_item_master_offers','attendance_v2_payroll_item_master_evidence_keys','attendance_v2_payroll_item_master_proposals','attendance_v2_payroll_item_master_selections','attendance_v2_payroll_item_master_withdrawals')
 and c.relrowsecurity and c.relforcerowsecurity),5::bigint,'five ledgers force RLS');
select ok(not has_function_privilege('authenticated','private.admit_attendance_v2_payroll_item_master_offer(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,jsonb,jsonb,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz)','EXECUTE'),'protected admission not exposed');
select ok(not has_function_privilege('authenticated','private.resolve_attendance_v2_payroll_item_master(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)','EXECUTE'),'canonical master private only');
select is((select count(*) from pg_trigger where tgname='payroll_item_master_immutable' and not tgisinternal),5::bigint,'append-only');
select ok(position('attendance_v2_ordinary_grant_provenance' in pg_get_functiondef('private.attendance_v2_payroll_item_master_grant(private.attendance_v2_payroll_item_master_offers,bigint,text,timestamptz)'::regprocedure))>0,
 'actual dedicated shared grant provenance');
select ok(position('consume_attendance_v2_bound_reauth' in pg_get_functiondef('public.confirm_attendance_v2_payroll_item_master_stage(uuid,uuid,uuid,text,text)'::regprocedure))>0,
 'independent one-shot case-stage proof');
select ok(position('formalResultReady' in pg_get_functiondef('private.resolve_attendance_v2_payroll_item_master(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)'::regprocedure))>0,
 'master selection never proves formal result');
select is(public.read_attendance_v2_payroll_item_master_case(null,null),'{"status":"denied"}'::jsonb,'no authenticated scope denial');
select ok(position('attendance_v2_q11_binding_for_purpose(b.version,''payroll-item-master-read'',p_at)' in pg_get_functiondef('private.attendance_v2_payroll_item_master_scope(private.attendance_v2_payroll_item_master_offers,timestamptz)'::regprocedure))>0,
 'canonical resolver scope requires current verified payroll setup provenance');
select ok(position('attendance_v2_ordinary_grant_provenance(g.version,t)' in pg_get_functiondef('private.attendance_v2_payroll_item_master_case(uuid,uuid,boolean)'::regprocedure))>0
 and position('attendance_v2_ordinary_grant_provenance(g.version,t)' in pg_get_functiondef('private.attendance_v2_payroll_item_master_case(uuid,uuid,boolean)'::regprocedure))
 < position('for update' in pg_get_functiondef('private.attendance_v2_payroll_item_master_case(uuid,uuid,boolean)'::regprocedure)),
 'exact actor and stage-specific protected role prefilter before employer lock');
select * from finish();
rollback;
