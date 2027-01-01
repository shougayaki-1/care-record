begin;
set search_path=public,extensions,pg_temp;
select plan(22);

-- Strict lexical operands, not actual source/monetary approval.
select ok(private.attendance_v2_allocation_operand('visit','0') and private.attendance_v2_allocation_operand('visit','1'),'one protected occurrence explicitly submitted zero/one');
select ok(not private.attendance_v2_allocation_operand('visit','2') and not private.attendance_v2_allocation_operand('visit','1.0'),'no invented visit aggregation');
select ok(private.attendance_v2_allocation_operand('distance','0.000001') and private.attendance_v2_allocation_operand('distance','10.2000'),'raw decimal distance retained');
select ok(not private.attendance_v2_allocation_operand('distance','0.0000001') and not private.attendance_v2_allocation_operand('distance','1e3'),'unsupported precision and notation held');
select ok(not private.attendance_v2_allocation_operand('distance','01') and not private.attendance_v2_allocation_operand('distance','1'||chr(10)),'ambiguous literal rejected');
select ok(private.attendance_v2_allocation_operand('actual-cost','0') and private.attendance_v2_allocation_operand('actual-cost','500.000100'),'explicit zero and original expense decimal');
select ok(private.attendance_v2_allocation_operand('actual-cost','100000000.000000') and not private.attendance_v2_allocation_operand('actual-cost','100000000.000001'),'finite amount bound, no clamping');
select ok(not private.attendance_v2_allocation_operand('actual-cost',null) and not private.attendance_v2_allocation_operand('other','0'),'missing and unsupported value are not zero');
select ok(not private.attendance_v2_allocation_operand('actual-cost','-1') and not private.attendance_v2_allocation_operand('actual-cost','0 '),'negative/whitespace rejected');

select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private'
 and c.relname in ('attendance_v2_allocation_claim_offers','attendance_v2_allocation_claim_materials','attendance_v2_allocation_claim_submissions','attendance_v2_allocation_claim_reviews','attendance_v2_allocation_claim_withdrawals')
 and c.relrowsecurity and c.relforcerowsecurity),5::bigint,'all claim ledgers force RLS');
select is((select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid
 join pg_namespace n on n.oid=c.relnamespace where n.nspname='private'
 and c.relname in ('attendance_v2_allocation_claim_offers','attendance_v2_allocation_claim_materials','attendance_v2_allocation_claim_submissions','attendance_v2_allocation_claim_reviews','attendance_v2_allocation_claim_withdrawals')
 and t.tgname='allocation_claim_immutable' and not t.tgisinternal),5::bigint,'all claim ledgers append only');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('private.attendance_v2_allocation_claim_offers'),('private.attendance_v2_allocation_claim_materials'),('private.attendance_v2_allocation_claim_submissions'),('private.attendance_v2_allocation_claim_reviews'),('private.attendance_v2_allocation_claim_withdrawals')) tbl(name)
 where pg_catalog.has_table_privilege(r.role_name::regrole::oid,tbl.name::regclass::oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no runtime raw economic claim ledger access');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('private.admit_attendance_v2_allocation_claim(bigint,bigint,date,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz)'),
 ('private.withdraw_attendance_v2_allocation_claim(uuid,uuid,uuid)'),('private.attendance_v2_allocation_claim_basis(private.attendance_v2_allocation_claim_offers,timestamptz)'),
 ('private.attendance_v2_allocation_claim_visit_evidence(private.attendance_v2_allocation_claim_offers,timestamptz)'),
 ('private.attendance_v2_allocation_claim_source_and_master(private.attendance_v2_allocation_claim_offers,timestamptz)')) f(sig)
 where pg_catalog.has_function_privilege(r.role_name,f.sig,'EXECUTE')),'custody intake, withdrawal and raw basis private only');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('public.read_attendance_v2_allocation_claim(uuid,uuid)'),('public.list_attendance_v2_allocation_claims(uuid,uuid)'),
 ('public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text)')) f(sig)
 where pg_catalog.has_function_privilege(r.role_name,f.sig,'EXECUTE')),'browser RPCs deny service/MCP/anon');
select ok(has_function_privilege('authenticated','public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text)','EXECUTE'),'authenticated entry point checks scoped authority');
select is((select count(*) from pg_indexes where schemaname='private' and tablename='attendance_v2_allocation_claim_offers' and
 indexname in ('allocation_claim_economic_root','allocation_claim_occurrence_root','allocation_claim_report_root','allocation_claim_occurrence_item_root','allocation_claim_report_item_root')
 and indexdef like 'CREATE UNIQUE INDEX%'),5::bigint,'immutable economic, occurrence/report item and independent economic-key reservations');
select is(public.read_attendance_v2_allocation_claim(null,null),'{"status":"denied"}'::jsonb,'no browser identity denial');
select is(public.list_attendance_v2_allocation_claims(null,null),'{"status":"denied"}'::jsonb,'no browser identity reveals no inbox');
select is(public.act_attendance_v2_allocation_claim(null,null,null,'submit','0',null,null),'{"status":"held"}'::jsonb,'no valid stage scope');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"45000000-0000-4000-8000-000000000002","session_id":"synthetic-no-session"}',true);
select is(public.read_attendance_v2_allocation_claim('45000000-0000-4000-8000-000000000001','45000000-0000-4000-8000-000000000003'),'{"status":"denied"}'::jsonb,'claimed actor, no live session or grant denied');
select is(public.list_attendance_v2_allocation_claims('45000000-0000-4000-8000-000000000001','45000000-0000-4000-8000-000000000003'),'{"status":"denied"}'::jsonb,'guessed cursor no live authorized list');
select is(public.act_attendance_v2_allocation_claim('45000000-0000-4000-8000-000000000001','45000000-0000-4000-8000-000000000003','45000000-0000-4000-8000-000000000004',
 'confirm','100','confirmed','synthetic-invalid'),'{"status":"held"}'::jsonb,'review cannot substitute the employee operand');
select * from finish();
rollback;
