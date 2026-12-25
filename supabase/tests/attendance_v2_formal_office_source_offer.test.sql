begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions,pg_temp;
select plan(7);
select ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private'
 and c.relname in ('attendance_v2_office_source_offers','attendance_v2_office_source_offer_starts','attendance_v2_office_source_offer_withdrawals')
 and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))),'sealed custody append tables are not browser-writable/readable');
select ok(has_function_privilege('authenticated','public.list_attendance_v2_office_source_tasks(uuid,uuid,text)','execute')
 and has_function_privilege('authenticated','public.start_attendance_v2_office_source_offer(uuid,uuid)','execute')
 and not has_function_privilege('authenticated','private.admit_attendance_v2_office_source_offer(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,text,timestamptz,timestamptz,text,text,date,date,bigint,bigint)','execute'),'browser may only list and start an existing verified offer');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role)
 where has_function_privilege(r.role,'public.list_attendance_v2_office_source_tasks(uuid,uuid,text)','execute')
 or has_function_privilege(r.role,'public.start_attendance_v2_office_source_offer(uuid,uuid)','execute')),'no ambient/service/MCP');
select ok(exists(select 1 from pg_trigger t where t.tgrelid='private.attendance_v2_office_source_decisions'::regclass and
 t.tgname='attendance_v2_office_source_offer_link_at_commit' and t.tgdeferrable and t.tginitdeferred),'reserved basis requires exact offer/decision link by commit');
select is(public.list_attendance_v2_office_source_tasks(null),null::jsonb,'no anonymous list');
select is(public.start_attendance_v2_office_source_offer(null,null),'{"status":"held"}'::jsonb,'no anonymous start');
select is(public.list_attendance_v2_office_source_tasks('28400000-0000-4000-8000-000000000001',null,'start'),null::jsonb,'unpaired cursor held');
select * from finish();
rollback;
