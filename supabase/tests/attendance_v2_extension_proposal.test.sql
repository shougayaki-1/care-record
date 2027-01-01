begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(4);
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_extension_proposals','SELECT,INSERT,UPDATE,DELETE')),
 'no direct extension changes or reads');
select ok(to_regprocedure('public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text)') is null,
 'the retired proposal cannot append a reason');
select ok((select relrowsecurity and relforcerowsecurity from pg_class
 where oid='private.attendance_v2_extension_proposals'::regclass),'extension evidence remains under forced RLS');
select throws_ok('update private.attendance_v2_extension_proposals set reason=''other'' where false',
 '55000','attendance privilege evidence is append-only','proposals cannot overwrite originals');
select * from finish();
rollback;
