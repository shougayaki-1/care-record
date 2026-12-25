begin;
set search_path=public,extensions,pg_temp;
select plan(15);
select is((select count(*) from pg_class c join pg_namespace n on c.relnamespace=n.oid where n.nspname='private'
 and c.relname in ('attendance_v2_payroll_source_offers','attendance_v2_payroll_source_evidence_keys','attendance_v2_payroll_source_proposals','attendance_v2_payroll_source_selections','attendance_v2_payroll_source_withdrawals')
 and c.relrowsecurity and c.relforcerowsecurity),5::bigint,'source ledgers force RLS');
select is((select count(*) from pg_class c join pg_namespace n on c.relnamespace=n.oid where n.nspname='private'
 and c.relname in ('attendance_v2_payroll_source_offers','attendance_v2_payroll_source_evidence_keys','attendance_v2_payroll_source_proposals','attendance_v2_payroll_source_selections','attendance_v2_payroll_source_withdrawals') and
 not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')),5::bigint,'authenticated has no protected ledger access');
select ok(not has_function_privilege('authenticated','private.admit_attendance_v2_payroll_source_offer(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,text,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz)','EXECUTE'),'no public protected intake');
select ok(not has_function_privilege('authenticated','private.resolve_attendance_v2_payroll_contract_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)','EXECUTE'),'no public canonical selector');
select ok(not has_function_privilege('service_role','private.withdraw_attendance_v2_payroll_source_offer(uuid,uuid,uuid)','EXECUTE'),'no service role withdrawal');
select ok(has_function_privilege('authenticated','public.confirm_attendance_v2_payroll_source_stage(uuid,uuid,uuid,text,text)','EXECUTE')
 and not has_function_privilege('anon','public.confirm_attendance_v2_payroll_source_stage(uuid,uuid,uuid,text,text)','EXECUTE'),'only authenticated stage entry');
select ok(position('attendance_v2_ordinary_grant_provenance' in pg_get_functiondef('private.attendance_v2_payroll_source_grant(private.attendance_v2_payroll_source_offers,bigint,text,timestamptz)'::regprocedure))>0,
 'exact shared protected role provenance required');
select ok(position('attendance_v2_privilege_read_candidate' in pg_get_functiondef('private.attendance_v2_payroll_source_browser_grant(private.attendance_v2_payroll_source_offers,text,bigint,timestamptz)'::regprocedure))>0,
 'live exact browser authorization required');
select ok(position('consume_attendance_v2_bound_reauth' in pg_get_functiondef('public.confirm_attendance_v2_payroll_source_stage(uuid,uuid,uuid,text,text)'::regprocedure))>0,
 'case and exact stage one-shot proof');
select is((select count(*) from pg_trigger where tgname='payroll_source_immutable' and not tgisinternal),5::bigint,'all five protected ledgers append only');
select ok(position('formalResultReady' in pg_get_functiondef('private.resolve_attendance_v2_payroll_contract_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)'::regprocedure))>0
 and position('too_many_rows' in pg_get_functiondef('private.resolve_attendance_v2_payroll_contract_source(uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,uuid)'::regprocedure))>0,'unknown or competing selection holds; source selection never proves formal result');
select ok(position('from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share'
 in pg_get_functiondef('private.attendance_v2_payroll_source_case(uuid,uuid,boolean)'::regprocedure))>0,
 'current saved workspace locked before protected operation');
select is(public.read_attendance_v2_payroll_source_case(null,null),'{"status":"denied"}'::jsonb,'no scope or authenticated session cannot resolve stage');
select ok(position('attendance_v2_q11_binding_for_purpose(b.version,''payroll-source-read'',p_at)' in pg_get_functiondef('private.attendance_v2_payroll_source_scope(private.attendance_v2_payroll_source_offers,timestamptz)'::regprocedure))>0,
 'canonical resolver scope requires current verified payroll setup provenance');
select ok(position('attendance_v2_ordinary_grant_provenance(g.version,t)' in pg_get_functiondef('private.attendance_v2_payroll_source_case(uuid,uuid,boolean)'::regprocedure))>0
 and position('attendance_v2_ordinary_grant_provenance(g.version,t)' in pg_get_functiondef('private.attendance_v2_payroll_source_case(uuid,uuid,boolean)'::regprocedure))
 < position('for update' in pg_get_functiondef('private.attendance_v2_payroll_source_case(uuid,uuid,boolean)'::regprocedure)),
 'exact actor and stage-specific protected role prefilter before employer lock');
select * from finish();
rollback;
