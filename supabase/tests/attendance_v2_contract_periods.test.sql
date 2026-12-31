begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(11);
select is((select daterange(starts,ends) from private.attendance_v2_period_bounds('2026-11-16','2026-12-15',1,1)),
 daterange('2026-11-16','2026-12-16'),'November work belongs to same payroll as first half of December');
select is((select starts from private.attendance_v2_period_bounds('2026-11-16','2026-12-16',1,1)),
 date '2026-12-16','exclusive end switches to next period');
select is((select daterange(lo,hi) from private.attendance_v2_period_bounds('2026-11-16','2026-12-15',1,1)),
 daterange('2026-10-26','2027-01-04'),'full premium months and adjoining weeks');
select is((select daterange(lo,hi) from private.attendance_v2_period_bounds('2026-11-16','2026-12-15',1,16)),
 daterange('2026-11-16','2026-12-21'),'aligned premium boundary needs no additional month');
select is((select daterange(starts,ends) from private.attendance_v2_period_bounds('2028-01-31','2028-03-01',0,1)),
 daterange('2028-02-29','2028-03-31'),'leap month does not shift March payroll');
select is_empty($$select * from private.attendance_v2_period_bounds('2026-11-16','2026-11-15',1,1)$$,'before launch');
select is_empty($$select * from private.attendance_v2_period_bounds('2026-11-16','2026-11-16',null,1)$$,'unknown week');
select is_empty($$select * from private.attendance_v2_period_bounds('2026-11-16','2026-11-16',1,29)$$,'unconfirmed premium rule');
select is(private.attendance_v2_register_contract_period(gen_random_uuid(),current_date),null::uuid,'no fabricated authority');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.attendance_v2_contract_periods'::regclass),'forced RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_contract_periods','SELECT,INSERT,UPDATE,DELETE')
 or has_function_privilege(r,'private.attendance_v2_register_contract_period(uuid,date)','EXECUTE')), 'no client supplied dates or targets');
select * from finish();
rollback;
