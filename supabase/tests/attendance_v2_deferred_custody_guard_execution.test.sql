begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(6);
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='private.attendance_v2_office_source_offer_link_guard()'::regprocedure),'office linkage uses fixed-path definer at transaction end');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid='private.attendance_v2_worker_binding_reserved_link_guard()'::regprocedure),'worker binding linkage uses fixed-path definer at transaction end');
select ok(not has_function_privilege('authenticated','private.attendance_v2_office_source_offer_link_guard()','execute') and
 not has_function_privilege('service_role','private.attendance_v2_office_source_offer_link_guard()','execute') and
 not has_function_privilege('mcp_import','private.attendance_v2_office_source_offer_link_guard()','execute'),'office guard no caller capability');
select ok(not has_function_privilege('authenticated','private.attendance_v2_worker_binding_reserved_link_guard()','execute') and
 not has_function_privilege('service_role','private.attendance_v2_worker_binding_reserved_link_guard()','execute') and
 not has_function_privilege('mcp_import','private.attendance_v2_worker_binding_reserved_link_guard()','execute'),'worker guard no caller capability');
select ok(exists(select 1 from pg_trigger t where t.tgname='attendance_v2_office_source_offer_link_at_commit' and t.tgdeferrable and t.tginitdeferred
 and t.tgfoid='private.attendance_v2_office_source_offer_link_guard()'::regprocedure),'office guard still checks deferred linkage at commit');
select ok(exists(select 1 from pg_trigger t where t.tgname='attendance_v2_worker_binding_reserved_link' and t.tgdeferrable and t.tginitdeferred
 and t.tgfoid='private.attendance_v2_worker_binding_reserved_link_guard()'::regprocedure),'worker guard still checks deferred linkage at commit');
select * from finish();
rollback;
