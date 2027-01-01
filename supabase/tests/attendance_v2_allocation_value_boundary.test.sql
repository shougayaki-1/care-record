begin;
set search_path=public,extensions,pg_temp;
select plan(38);

-- Independent policy shape only, not a real actor, legal classification or
-- actual signed source. No payroll outcome or aggregate may be derived.
create function pg_temp.policy_item(k text,u text,b text,c text,s text)
returns jsonb language sql stable as $$
 select jsonb_build_object('kind',k,'valuationUnit',u,'basisTreatment',b,'creditTreatment',c,'stackingMode',s,
   'creditRef',null,'stackingGroup',null,'stackingOrder',null)
$$;
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','visit','include','none','coexist'),'per-unit','0'),'independently specified zero visit rate stays zero');
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','visit','include','none','coexist'),'per-unit','100.2000'),'exact visit rate raw precision supported');
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','distance','include','none','coexist'),'per-unit','20.000001'),'exact wage distance rate eligible as individual included component');
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit','20.2500'),'independently verified expense distance rate');
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','actual-cost','not-applicable','none','not-applicable'),'actual-cost-in-full',null),'explicit actual cost pass-through needs no fabricated rate');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','actual-cost','not-applicable','none','not-applicable'),'actual-cost-in-full','1'),'actual-cost policy never substitutes unit multiplier');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit',null),'missing distance rate not zero');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit','1e3'),'exponential rate denied');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit','0.0000001'),'unsupported precision held rather than truncate');
select ok(private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit','1000000.000000'),'explicit finite maximum');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit','1000000.000001'),'out of scope held not clamped');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','visit','exclude','none','coexist'),'per-unit','100'),'do not infer statutory basis exclusion');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','visit','include','eligible-with-basis','coexist'),'per-unit','100'),'compound credit outside narrow candidate');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','visit','include','none','max-fixed'),'per-unit','100'),'unknown stacking outside narrow candidate');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','visit','not-applicable','none','not-applicable'),'per-unit','100'),'visit wage never mislabelled reimbursement');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('allowance','actual-cost','include','none','coexist'),'actual-cost-in-full',null),'actual cost never mislabelled allowance');
select ok(not private.attendance_v2_allocation_value_policy_valid(pg_temp.policy_item('expense','distance','not-applicable','none','not-applicable'),'per-unit',' 1'),'whitespace and implicit coercion denied');
select ok(not private.attendance_v2_allocation_value_evidence_is_new(array[]::uuid[]) and not private.attendance_v2_allocation_value_evidence_is_new(array[null::uuid])
  and not private.attendance_v2_allocation_value_evidence_is_new(array['46000000-0000-4000-8000-000000000001'::uuid,'46000000-0000-4000-8000-000000000001'::uuid]),
 'empty, null, or repeated independent material identifiers denied');

select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname in
 ('attendance_v2_allocation_value_offers','attendance_v2_allocation_value_materials','attendance_v2_allocation_value_proposals','attendance_v2_allocation_value_confirmations',
  'attendance_v2_allocation_value_withdrawals','attendance_v2_allocation_value_reader_authorities','attendance_v2_allocation_value_reader_withdrawals')
 and c.relrowsecurity and c.relforcerowsecurity),7::bigint,'all seven policy and reader ledgers force RLS');
select is((select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname like 'attendance_v2_allocation_value_%' and t.tgname='allocation_value_immutable' and not t.tgisinternal),7::bigint,'all variable policy ledgers append only');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('private.attendance_v2_allocation_value_offers'),('private.attendance_v2_allocation_value_materials'),('private.attendance_v2_allocation_value_proposals'),
 ('private.attendance_v2_allocation_value_confirmations'),('private.attendance_v2_allocation_value_withdrawals'),('private.attendance_v2_allocation_value_reader_authorities'),
 ('private.attendance_v2_allocation_value_reader_withdrawals')) tbl(name)
 where pg_catalog.has_table_privilege(r.role_name::regrole::oid,tbl.name::regclass::oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no runtime table ACL');
select is((select count(*) from pg_constraint c where c.conrelid='private.attendance_v2_allocation_value_materials'::regclass and c.contype='p'
 and pg_get_constraintdef(c.oid)='PRIMARY KEY (evidence_id)'),1::bigint,'single common evidence UUID primary reservation');
select is((select count(*) from pg_constraint c where c.conrelid='private.attendance_v2_allocation_value_materials'::regclass
 and c.conname='allocation_value_material_reader_key' and c.contype='f'),1::bigint,'reader material composite owner foreign key');
select is((select count(*) from pg_indexes where schemaname='private' and tablename='attendance_v2_allocation_value_offers'
 and indexname in ('allocation_value_item_root','allocation_value_economic_root') and indexdef like 'CREATE UNIQUE INDEX%'),2::bigint,'item and economic policy roots reserved');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('private.attendance_v2_allocation_value_basis(private.attendance_v2_allocation_value_offers,timestamptz)'),
 ('private.resolve_attendance_v2_allocation_value_policy(private.attendance_v2_allocation_claim_offers)'),
 ('private.admit_attendance_v2_allocation_value_reader(uuid,uuid,text,bigint,bigint,uuid,uuid,text)'),
 ('private.withdraw_attendance_v2_allocation_value_reader(uuid,uuid,uuid)'),
 ('private.admit_attendance_v2_allocation_value_policy(bigint,bigint,date,uuid,uuid,uuid,text,text,uuid,text,uuid,uuid,uuid,uuid,bigint,bigint,timestamptz)')) f(sig)
 where pg_catalog.has_function_privilege(r.role_name,f.sig,'EXECUTE')),'custody, private basis and selected policy unavailable to runtime roles');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('public.read_attendance_v2_allocation_value_policy(uuid,uuid)'),('public.list_attendance_v2_allocation_value_policies(uuid,uuid)'),
 ('public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text)'),('public.list_attendance_v2_allocation_value_claims(uuid,uuid,uuid)'),
 ('public.read_attendance_v2_allocation_value_candidate(uuid,uuid,uuid)')) f(sig)
 where case when f.sig='public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text)'
      then to_regprocedure(f.sig) is not null
      else pg_catalog.has_function_privilege(r.role_name,f.sig,'EXECUTE') end),'new browser-only RPCs deny service/MCP/anon');
select is(public.list_attendance_v2_allocation_value_policies(null,null),'{"status":"denied"}'::jsonb,'no actor no policy list');
select is(public.read_attendance_v2_allocation_value_policy(null,null),'{"status":"denied"}'::jsonb,'no actor no policy detail');
select throws_ok($retired$select public.confirm_attendance_v2_allocation_value_policy_stage(null,null,null,'propose',null)$retired$,'42883',null,'retired RPC unavailable · no bare stage operation');
select is(public.list_attendance_v2_allocation_value_claims(null,null,null),'{"status":"denied"}'::jsonb,'no actor no candidate list');
select is(public.read_attendance_v2_allocation_value_candidate(null,null,null),'{"status":"denied"}'::jsonb,'no actor no individual amount');
select ok(private.attendance_v2_allocation_value_historical_grant(null::private.attendance_v2_allocation_value_offers,1,'payroll-ordinary-value-confirm',
 '46000000-0000-4000-8000-000000000011','46000000-0000-4000-8000-000000000012','46000000-0000-4000-8000-000000000013','synthetic-unissued-session',
 '46000000-0000-4000-8000-000000000014',clock_timestamp()) is distinct from true,'fabricated old grant/action/audit never authentic');
-- Isolated scope-shape seam, not live claimant/payroll permissions.
create function pg_temp.fixture_allocation_claim() returns private.attendance_v2_allocation_claim_offers language sql as $$
 select jsonb_populate_record(null::private.attendance_v2_allocation_claim_offers,
 '{"offer_id":"46000000-0000-4000-8000-000000000001","employer_id":"46000000-0000-4000-8000-000000000002","office_id":"46000000-0000-4000-8000-000000000003","worker_id":"46000000-0000-4000-8000-000000000004","contract_id":"46000000-0000-4000-8000-000000000005","payroll_version":11,"payroll_binding":12,"worker_binding":13,"assignment_version":14,"employment_version":15,"mode_version":16,"period_from":"2026-09-01","period_until":"2026-10-01"}'::jsonb)
$$;
create function pg_temp.fixture_candidate_context() returns jsonb language sql as $$
 select '{"employerId":"46000000-0000-4000-8000-000000000002","officeId":"46000000-0000-4000-8000-000000000003","staffId":"46000000-0000-4000-8000-000000000004","contractId":"46000000-0000-4000-8000-000000000005","payrollVersion":11,"bindingVersion":12,"workProof":{"bindingVersion":13,"assignmentVersion":14,"employmentVersion":15},"proof":{"modeVersion":16},"periodStart":"2026-09-01","periodEndExclusive":"2026-10-01"}'::jsonb
$$;
select ok(private.attendance_v2_allocation_candidate_scope(pg_temp.fixture_allocation_claim(),pg_temp.fixture_candidate_context()),'exact independent scope shape matches; not actual authority');
select ok(not private.attendance_v2_allocation_candidate_scope(pg_temp.fixture_allocation_claim(),jsonb_set(pg_temp.fixture_candidate_context(),'{workProof,bindingVersion}','999'::jsonb)),'different nonpayroll binding rejected');
select ok(not private.attendance_v2_allocation_candidate_scope(pg_temp.fixture_allocation_claim(),jsonb_set(pg_temp.fixture_candidate_context(),'{periodStart}','"2026-08-01"'::jsonb)),'different payroll month rejected');
select ok((private.attendance_v2_allocation_value_reader_authority(null::private.attendance_v2_allocation_value_offers,'candidate-read',1,2,clock_timestamp())).authority_id is null,'no explicit variable authority never implies dual reader');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"46000000-0000-4000-8000-000000000011","session_id":"synthetic-unissued-session"}',true);
select is(public.read_attendance_v2_allocation_value_policy('46000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000002'),
 '{"status":"denied"}'::jsonb,'guessed policy no live purpose or explicit reader');
select is(public.read_attendance_v2_allocation_value_candidate('46000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000002','46000000-0000-4000-8000-000000000003'),
 '{"status":"denied"}'::jsonb,'guessed claim no live dual role or variable reader authority');
select * from finish();
rollback;
