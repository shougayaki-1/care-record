begin;
set search_path=public,extensions,pg_temp;
select plan(14);

select is((select count(*) from pg_class t join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='private' and t.relname in ('attendance_v2_ordinary_payroll_revisions',
    'attendance_v2_ordinary_adjustment_releases','attendance_v2_ordinary_adjustment_issuances',
    'attendance_v2_ordinary_adjustment_retrievals')
  and t.relrowsecurity and t.relforcerowsecurity),4::bigint,'all revision and adjustment ledgers force RLS');
select ok(not exists(select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='private' and t.relname in ('attendance_v2_ordinary_payroll_revisions',
    'attendance_v2_ordinary_adjustment_releases','attendance_v2_ordinary_adjustment_issuances',
    'attendance_v2_ordinary_adjustment_retrievals')
  and has_table_privilege(a.role_name,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'runtime roles have no raw revision/delta ledger access');
select is((select count(distinct t.oid) from pg_trigger tr join pg_class t on t.oid=tr.tgrelid
  join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='private' and t.relname in ('attendance_v2_ordinary_payroll_revisions',
    'attendance_v2_ordinary_adjustment_releases','attendance_v2_ordinary_adjustment_issuances',
    'attendance_v2_ordinary_adjustment_retrievals') and not tr.tgisinternal
    and tr.tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure),4::bigint,'all adjustment evidence is immutable');
select is((select count(*) from pg_constraint where contype='f' and
  (conrelid,confrelid) in (
    ('private.attendance_v2_ordinary_adjustment_releases'::regclass,'private.attendance_v2_ordinary_payroll_revisions'::regclass),
    ('private.attendance_v2_ordinary_adjustment_issuances'::regclass,'private.attendance_v2_ordinary_adjustment_releases'::regclass),
    ('private.attendance_v2_ordinary_adjustment_retrievals'::regclass,'private.attendance_v2_ordinary_adjustment_issuances'::regclass)
  )),3::bigint,'adjustment is pinned to revision, separate approval, and issuance in order');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='private' and (p.proname like 'attendance_v2_ordinary_adjustment_%'
    or p.proname like 'record_attendance_v2_ordinary_payroll_%')
  and has_function_privilege(a.role_name,p.oid,'EXECUTE')),'helper and intake execution remain private');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('service_role'),('mcp_import')) a(role_name)
  where n.nspname='public' and p.proname in ('read_attendance_v2_ordinary_adjustment',
    'approve_attendance_v2_ordinary_adjustment','issue_attendance_v2_ordinary_adjustment_csv',
    'retrieve_attendance_v2_ordinary_adjustment_csv')
  and has_function_privilege(a.role_name,p.oid,'EXECUTE')),'no anon, raw service role or MCP execution');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('read_attendance_v2_ordinary_adjustment',
    'approve_attendance_v2_ordinary_adjustment','issue_attendance_v2_ordinary_adjustment_csv',
    'retrieve_attendance_v2_ordinary_adjustment_csv')
  and p.prosecdef and p.proconfig=array['search_path=""'] and
    has_function_privilege('authenticated',p.oid,'EXECUTE')),4::bigint,'only explicit hardened authenticated RPCs');
select ok(not exists(select 1 from private.attendance_v2_ordinary_adjustment_releases
  union all select 1 from private.attendance_v2_ordinary_adjustment_issuances
  union all select 1 from private.attendance_v2_ordinary_adjustment_retrievals),'no synthetic or real adjustments seeded by migration');
select is(public.read_attendance_v2_ordinary_adjustment(null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot read adjustment');
select is(public.approve_attendance_v2_ordinary_adjustment(null,null,null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot approve adjustment');
select is(public.issue_attendance_v2_ordinary_adjustment_csv(null,null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot issue adjustment');
select is(public.retrieve_attendance_v2_ordinary_adjustment_csv(null,null,null,null),'{"status":"denied"}'::jsonb,'no ambient actor cannot retrieve adjustment');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where
  n.nspname='public' and p.proname like '%ordinary%adjustment%payment%'),'no payroll payment RPC');
select ok(not exists(select 1 from pg_policy pol join pg_class t on t.oid=pol.polrelid join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='private' and t.relname in ('attendance_v2_ordinary_payroll_revisions',
    'attendance_v2_ordinary_adjustment_releases','attendance_v2_ordinary_adjustment_issuances',
    'attendance_v2_ordinary_adjustment_retrievals')),'no direct permission policy on the evidence ledgers');
select * from finish();
rollback;
