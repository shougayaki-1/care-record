begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(2);
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(n)
 where has_function_privilege(n,'private.attendance_v2_connector_gross(uuid,uuid,uuid,bigint,bigint)','execute')),
 'connector source has no direct runtime grant');
select is(private.attendance_v2_connector_gross(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),1,1),
 null::jsonb,'no anonymous or browser shortcut');
select * from finish();
rollback;
