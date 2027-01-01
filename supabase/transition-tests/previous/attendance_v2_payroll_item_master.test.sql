begin;
set search_path=public,extensions,pg_temp;
select plan(31);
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
-- #650. The master resolver separately requires the protected selection.
-- This fixture exercises the exact projection, including withheld cases.
create function pg_temp.terminal_master() returns jsonb language sql stable as $$
 select jsonb_build_object('masterVersion','30000000-0000-4000-8000-000000000001',
   'contractId','30000000-0000-4000-8000-000000000002','sourceId','30000000-0000-4000-8000-000000000003',
   'sourceFingerprint',repeat('a',64),'effectiveFrom','2027-11-01','effectiveUntil','2027-12-01',
   'independentBasisId','30000000-0000-4000-8000-000000000004','policyBasisId','30000000-0000-4000-8000-000000000005',
   'items',pg_temp.item_fixture(),'formalResultReady',false,'rounding',
   jsonb_build_object('amountMode','confirmed-final-yen-ceiling','timeMode','none','stage','final-total',
     'amountRuleRef','30000000-0000-4000-8000-000000000005','amountBasisId','30000000-0000-4000-8000-000000000004'));
$$;
create function pg_temp.rounding_view(m jsonb) returns jsonb language sql stable as $$
 select private.attendance_v2_ordinary_rounding_projection(m,'internal');
$$;
select ok(private.validate_attendance_v2_payroll_item_master(pg_temp.item_fixture(),pg_temp.terminal_master()->'rounding'),
 'a complete explicit final policy can enter an independent review');
select is(pg_temp.rounding_view(jsonb_set(pg_temp.terminal_master(),'{rounding}',pg_temp.no_round())),
 '{"roundingMode":"none"}'::jsonb,'legacy no-rounding output has no extra key');
select ok(pg_temp.rounding_view(jsonb_set(pg_temp.terminal_master(),'{rounding,amountMode}','"documented-final-held"')) is null,
 'a documented policy reference by itself stays held');
select ok(private.attendance_v2_ordinary_rounding_projection(pg_temp.terminal_master(),'external-confirmed') is null,
 'an internal rounding policy cannot apply to an external source');
with projection as (select pg_temp.rounding_view(pg_temp.terminal_master()) p)
select ok(p-'roundingPin'='{"roundingMode":"confirmed-final-yen-ceiling"}'::jsonb
 and (p->>'roundingPin')~'^[0-9a-f]{64}$','only a mode and an opaque pin leave the projection') from projection;
select ok(not exists(select 1 from (values ('stage','day'),('timeMode','floor'),('amountMode','floor'),
 ('amountMode','half-up'),('amountRuleRef','30000000-0000-4000-8000-000000000004'),('amountBasisId',''),
 ('amountRuleRef','30000000-0000-4000-8000-000000000099'),('amountBasisId','30000000-0000-4000-8000-000000000099'),
 ('grossYen','13817')) x(k,v)
 where pg_temp.rounding_view(jsonb_set(pg_temp.terminal_master(),array['rounding',x.k],to_jsonb(x.v))) is not null),
 'reject daily, time, arbitrary, substituted and precomputed inputs');
select ok(not exists(select 1 from unnest(array['sourceId','sourceFingerprint','policyBasisId','independentBasisId',
 'effectiveFrom','effectiveUntil','masterVersion','contractId','items','rounding','formalResultReady']) x(k)
 where pg_temp.rounding_view(pg_temp.terminal_master()-x.k) is not null),'no pin with missing master evidence');
select ok(not exists(select 1 from (values ('effectiveUntil','2027-11-01'),('effectiveFrom','today'),
 ('sourceFingerprint','invalid'),('effectiveUntil','2027-11-31'),('sourceId','30000000-0000-4000-8000-000000000005')) x(k,v)
 where pg_temp.rounding_view(jsonb_set(pg_temp.terminal_master(),array[x.k],to_jsonb(x.v))) is not null),
 'reject empty or malformed periods and reused evidence');
select ok(bool_and(result is not null and result<>pg_temp.rounding_view(pg_temp.terminal_master())),'a new version, period or source changes the pin')
 from (select pg_temp.rounding_view(jsonb_set(pg_temp.terminal_master(),array[k],to_jsonb(v))) result
   from (values ('effectiveUntil','2028-01-01'),('masterVersion','30000000-0000-4000-8000-000000000099'),
     ('sourceFingerprint',repeat('b',64))) x(k,v)) changed;
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 where has_function_privilege(r.role_name,'private.attendance_v2_ordinary_rounding_projection(jsonb,text)','EXECUTE')),
 'policy projection is private');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role_name)
 where has_function_privilege(r.role_name,'public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)','EXECUTE'))
 and has_function_privilege('authenticated','public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)','EXECUTE'),
 'public candidate remains authenticated only');
select * from finish();
rollback;
