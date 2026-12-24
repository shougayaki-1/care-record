begin;
select plan(9);
select ok(exists(select 1 from pg_catalog.pg_constraint
  where conrelid='private.attendance_v2_ordinary_approval_cases'::regclass
    and conname='attendance_v2_ordinary_approval_cases_payroll_revoke_check' and convalidated
    and pg_catalog.pg_get_constraintdef(oid) like '%revoke-grant%'
    and pg_catalog.pg_get_constraintdef(oid) like '%protected_intake_required%'),
  'payroll cases allow only individual protected revoke');
select ok(exists(select 1 from pg_catalog.pg_constraint
  where conrelid='private.attendance_v2_ordinary_offers'::regclass
    and conname='attendance_v2_ordinary_offers_payroll_revoke_check' and convalidated
    and pg_catalog.pg_get_constraintdef(oid) like '%revoke-grant%'),
  'payroll issuance is blocked before a protected offer is admitted');
select is(private.attendance_v2_payroll_revoke_origin(null::bigint),null::jsonb,'missing native old grant stays held');
select is(private.attendance_v2_payroll_revoke_origin(9007199254740991,null),null::jsonb,
  'nonexistent payroll grant has no protected historical source');
select ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and p.proname in ('attendance_v2_payroll_revoke_origin','attendance_v2_payroll_offer_revoke_guard')
    and (p.prosecdef or has_function_privilege('anon',p.oid,'execute')
      or has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('service_role',p.oid,'execute')
      or has_function_privilege('mcp_import',p.oid,'execute'))), 'payroll proof and offer guards are private INVOKER functions');
select ok(exists(select 1 from pg_catalog.pg_trigger t
  where t.tgrelid='private.attendance_v2_ordinary_offers'::regclass and t.tgname='ordinary_payroll_revoke_offer'
    and t.tgenabled='O'), 'every payroll revoke offer derives from its authenticated native grant provenance');
select is((select count(*) from private.attendance_v2_ordinary_offers where operation like 'payroll-%'),0::bigint,
  'migration never creates a payroll action');
select ok(private.attendance_v2_privilege_use_kind('payroll-export-formal','other')
  and private.attendance_v2_privilege_use_kind('payroll-retrieve-output','other')
  and private.attendance_v2_privilege_use_kind('configure-office-settings','office')
  and private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','own'),
  'existing payroll, office and attendance capabilities are not rewritten');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_payroll_revoke_origin(bigint,uuid)'::regprocedure)
  like '%is not distinct from (e.operation,e.holder_actor_id::text,%e.holder_incident_version::text)%',
  'an exact participant with no incident version still matches the historical event (both null)');
select * from finish();
rollback;
