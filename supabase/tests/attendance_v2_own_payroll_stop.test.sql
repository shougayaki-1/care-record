begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
select ok((select relrowsecurity and relforcerowsecurity from pg_class
 where oid='private.attendance_v2_own_payroll_visibility'::regclass),'forced RLS');
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(n)
 where has_table_privilege(n,'private.attendance_v2_own_payroll_visibility','select,insert,update,delete,truncate')
 or has_function_privilege(n,'private.attendance_v2_record_own_payroll_visibility()','execute')),'internal only');
insert into public.organizations(id,name) values ('30100000-0000-4000-8000-000000000091','Synthetic');
insert into private.attendance_v2_office_controls(organization_id,mode) values('30100000-0000-4000-8000-000000000091','formal');
insert into private.attendance_v2_own_payroll_visibility(organization_id,basis_id,enabled)
 values('30100000-0000-4000-8000-000000000091',gen_random_uuid(),false);
select is((select count(*) from public.audit_events where organization_id='30100000-0000-4000-8000-000000000091'
 and action_type='attendance_v2.payroll.stop'),1::bigint,'stop audited');
select throws_ok($$update private.attendance_v2_own_payroll_visibility set enabled=true$$);
select is((select count(*) from private.attendance_v2_published_comparisons where organization_id='30100000-0000-4000-8000-000000000091'),
 0::bigint,'does not publish');
select * from finish();
rollback;
