begin;
set search_path=public,extensions,pg_temp;
select plan(10);
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('attendance_v2_ordinary_payroll_offers','attendance_v2_ordinary_payroll_offer_evidence_keys','attendance_v2_ordinary_payroll_offer_starts','attendance_v2_ordinary_payroll_offer_withdrawals')
 and c.relrowsecurity and c.relforcerowsecurity),4::bigint,'all offer ledgers force RLS');
select ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name)
 where n.nspname='private' and c.relname in ('attendance_v2_ordinary_payroll_offers','attendance_v2_ordinary_payroll_offer_evidence_keys','attendance_v2_ordinary_payroll_offer_starts','attendance_v2_ordinary_payroll_offer_withdrawals')
 and has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'runtime has no direct ledger access');
select is((select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('attendance_v2_ordinary_payroll_offers','attendance_v2_ordinary_payroll_offer_evidence_keys','attendance_v2_ordinary_payroll_offer_starts','attendance_v2_ordinary_payroll_offer_withdrawals')
 and t.tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure and not t.tgisinternal),4::bigint,'all ledgers immutable');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name)
 where n.nspname='private' and p.proname in ('attendance_v2_ordinary_payroll_offer_case','attendance_v2_ordinary_payroll_offer_evidence',
  'admit_attendance_v2_ordinary_payroll_offer','attendance_v2_ordinary_payroll_offer_state','withdraw_attendance_v2_ordinary_payroll_offer','attendance_v2_ordinary_payroll_offer_custody_current')
 and has_function_privilege(r.name,p.oid,'EXECUTE')),'protected custody not public intake or grant');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
 and p.proname in ('list_attendance_v2_ordinary_payroll_offers','start_attendance_v2_ordinary_payroll_offer')
 and p.prosecdef and p.proconfig=array['search_path=""'] and has_function_privilege('authenticated',p.oid,'EXECUTE')),2::bigint,'only hardened authenticated offer list/start');
select is(public.list_attendance_v2_ordinary_payroll_offers(null,date '2026-06-01'),'{"status":"denied"}'::jsonb,'no ambient actor list');
select is(public.start_attendance_v2_ordinary_payroll_offer(null,null),'{"status":"denied"}'::jsonb,'no ambient actor start');
select ok(private.attendance_v2_ordinary_payroll_offer_custody_current(null::private.attendance_v2_ordinary_payroll_cases),
 'compatibility: legacy cases without a new protected offer keep prior source guard');
select ok(exists(select 1 from pg_constraint c where c.conrelid='private.attendance_v2_ordinary_payroll_offer_evidence_keys'::regclass
 and c.contype='p' and pg_get_constraintdef(c.oid)='PRIMARY KEY (evidence_id)'),'all custody and withdrawal evidence IDs globally one use');
select ok(not exists(select 1 from pg_constraint c where c.conrelid='private.attendance_v2_ordinary_payroll_offers'::regclass
 and c.contype='u' and pg_get_constraintdef(c.oid) like '%period_start%'),'expired unstarted scopes do not permanently block fresh protected intake');
select * from finish();
rollback;
