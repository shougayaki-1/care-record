begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(4);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_extension_proposals','SELECT,INSERT,UPDATE,DELETE')),
 'no direct extension changes or reads');
select ok(not exists(select from unnest(array['anon','service_role','mcp_import']) r
 where has_function_privilege(r,'public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text)','EXECUTE')),
 'no anonymous, service or import route');
select is(public.attendance_v2_own_extension_proposal(gen_random_uuid(),1,1,gen_random_uuid(),'ancillary_work'),
 null::jsonb,'unassigned reason is not stored');
select throws_ok('update private.attendance_v2_extension_proposals set reason=''other'' where false',
 '55000','attendance privilege evidence is append-only','proposals cannot overwrite originals');
select * from finish();
rollback;
