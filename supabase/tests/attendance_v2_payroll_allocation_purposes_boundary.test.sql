-- Scope-only boundary tests; no grants, identities, allocations, authority
-- records or formal payroll results are fabricated. Genuine operational
-- binding, independent protected custody and revocations belong to
-- separate isolated business acceptance after the allocation provider.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(16);

select ok(private.attendance_v2_privilege_use_kind('payroll-allocation-submit-own','own')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-submit-own','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-submit-own','office')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-submit-own',null),'allocation submit is strictly own');
select ok(private.attendance_v2_privilege_use_kind('payroll-allocation-view-own','own')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-view-own','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-view-own','office')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-view-own',null),'allocation self read is a separate own purpose');
select ok(private.attendance_v2_privilege_use_kind('payroll-allocation-confirm','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-confirm','own')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-confirm','office')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-confirm',null),'allocation independent confirmation is other only');
select ok(private.attendance_v2_privilege_use_kind('payroll-allocation-read','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-read','own')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-read','office')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-read',null),'confirmed allocation read is independent other only');
select ok(not private.attendance_v2_privilege_use_kind('payroll-allocation-export','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation-finalize','other')
 and not private.attendance_v2_privilege_use_kind('payroll-allocation', 'own'),'no open prefix or formal completion purpose inferred');
select ok(not exists(select 1 from (values ('payroll-allocation-submit-own'),('payroll-allocation-view-own'),('payroll-allocation-confirm'),('payroll-allocation-read')) x(op)
 where private.attendance_v2_q11_binding_for_purpose(9007199254740991,x.op,clock_timestamp())
    or private.attendance_v2_q11_binding_for_purpose(null,x.op,clock_timestamp())), 'cannot mint authority on missing independently protected worker scope');
select ok((select count(*)=3 and bool_and(convalidated
 and pg_catalog.pg_get_constraintdef(oid) like all(array['%payroll-allocation-submit-own%','%payroll-allocation-view-own%','%payroll-allocation-confirm%','%payroll-allocation-read%']))
 from pg_catalog.pg_constraint where (conrelid,conname) in (
 ('private.attendance_v2_privilege_decisions'::regclass,'attendance_v2_privilege_decisions_operation_check'),
 ('private.attendance_v2_ordinary_approval_cases'::regclass,'attendance_v2_ordinary_approval_cases_operation_check'),
 ('private.attendance_v2_ordinary_offers'::regclass,'attendance_v2_ordinary_offers_operation_check'))),
 'all three protected operation allowlists are exact and validated');
select ok((select convalidated and pg_catalog.pg_get_constraintdef(oid) like all(array['%payroll-allocation-submit-own%','%payroll-allocation-view-own%','%payroll-allocation-confirm%','%payroll-allocation-read%','%own%','%other%'])
 from pg_catalog.pg_constraint where conrelid='private.attendance_v2_privilege_decisions'::regclass and conname='attendance_v2_privilege_decisions_q11_relation_check'),
 'allocation decisions storage preserves distinct own and other relations');
select ok((select convalidated and pg_catalog.pg_get_constraintdef(oid) like all(array['%payroll-allocation-submit-own%','%payroll-allocation-view-own%','%payroll-allocation-confirm%','%payroll-allocation-read%','%protected_intake_required%'])
 from pg_catalog.pg_constraint where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass and conname='attendance_v2_ordinary_q11_intake_check'),
 'all allocation cases require protected intake');
select ok((select convalidated and pg_catalog.pg_get_constraintdef(oid) like all(array['%attendance-visit-duty-submit-own%','%payroll-allocation-submit-own%','%payroll-allocation-view-own%','%worker_id%','%target_staff_id%','%worker_person_id%','%target_pin%'])
 from pg_catalog.pg_constraint where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass and conname='attendance_v2_ordinary_q11_own_check')
 and (select convalidated and pg_catalog.pg_get_constraintdef(oid) like all(array['%payroll-allocation-confirm%','%payroll-allocation-read%','%worker_person_id%','%target_pin%','%IS DISTINCT FROM%'])
 from pg_catalog.pg_constraint where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass and conname='attendance_v2_ordinary_allocation_other_check'),
 'own canonical subject and other independent canonical person enforced on case storage');
select ok((select count(*)=9 and bool_and(not p.prosecdef and
 not exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE')
 and not pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
 and not pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE')
 and not pg_catalog.has_function_privilege('service_role',p.oid,'EXECUTE')
 and not pg_catalog.has_function_privilege('mcp_import',p.oid,'EXECUTE'))
 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.proname in ('attendance_v2_q11_binding_for_purpose','attendance_v2_privilege_use_kind',
 'record_attendance_v2_ordinary_approval_case','attendance_v2_ordinary_approval_case_step','attendance_v2_q11_offer_guard',
 'attendance_v2_ordinary_grant_provenance','admit_attendance_v2_ordinary_offer','attendance_v2_ordinary_offer_state','attendance_v2_ordinary_approval_case_state')),
 'all nine exact helper boundaries remain invoker-only and private');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) roles(r)
 cross join (values('private.attendance_v2_privilege_decisions'),('private.attendance_v2_ordinary_approval_cases'),('private.attendance_v2_ordinary_offers')) tables(t)
 where pg_catalog.has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'no runtime ACL is added to protected underlying storage');
select ok(private.attendance_v2_privilege_use_kind('attendance-visit-duty-submit-own','own')
 and private.attendance_v2_privilege_use_kind('attendance-external-work-confirm','other')
 and private.attendance_v2_privilege_use_kind('payroll-item-master-read','other')
 and private.attendance_v2_privilege_use_kind('payroll-ordinary-candidate-read','other')
 and not private.attendance_v2_privilege_use_kind('attendance-visit-duty-submit-own','other'),
 'earlier own, confirmed evidence and money permissions stay separate');
select ok(not exists(select 1 from private.attendance_v2_ordinary_approval_cases c where c.operation like 'payroll-allocation-%')
 and not exists(select 1 from private.attendance_v2_ordinary_offers o where o.operation like 'payroll-allocation-%')
 and not exists(select 1 from private.attendance_v2_privilege_decisions d where d.operation like 'payroll-allocation-%'),
 'additive schema does not seed grants or custody records');
select ok(not exists(
 select from unnest(array['payroll-allocation-submit-own','payroll-allocation-view-own','payroll-allocation-confirm',
   'payroll-allocation-read','payroll-allocation-other','payroll-ordinary-candidate-read','payroll-finalize']) op
 cross join unnest(array['own','other']) rel
 where private.attendance_v2_allocation_grant_scope(jsonb_populate_record(null::private.attendance_v2_privilege_events,
   jsonb_build_object('operation',op,'relation',rel,'kind','grant','active',true,'decision_id',gen_random_uuid())),clock_timestamp())
),'no grant without its own exact confirmed worker scope or for another purpose');
select ok(not exists (select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_allocation_grant_scope(private.attendance_v2_privilege_events,timestamptz)','execute')),
 'the transition guard cannot be called directly by clients or an importer');
select * from finish();
rollback;
