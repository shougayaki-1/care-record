begin;
select plan(8);
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.attendance_v2_sealed_rule_evidence'::regclass),
 'N07 sealed origins have mandatory RLS');
select ok(not exists(select from unnest(array['anon','authenticated','mcp_import','service_role']) r
 where has_table_privilege(r,'private.attendance_v2_sealed_rule_evidence','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'N07 no raw origin receipts for runtime roles');
select ok(not exists(select from unnest(array['anon','authenticated','mcp_import','service_role']) r
 where has_function_privilege(r,'private.read_attendance_v2_sealed_rule(uuid,uuid,uuid,uuid,bigint)','execute')
 or has_function_privilege(r,'private.attendance_v2_capture_sealed_rule()','execute')
 or has_function_privilege(r,'private.attendance_v2_sealed_rule_basis(bigint,bigint)','execute')
 or has_function_privilege(r,'private.compare_attendance_v2_sealed_rule_items(uuid,uuid,uuid,uuid,bigint,jsonb,text[])','execute')
 or has_function_privilege(r,'public.read_attendance_v2_rule_history_evidence(uuid,bigint,bigint)','execute')
  is distinct from (r='authenticated')),'N07 no expansion of the history grant or direct calculation permissions');
select is(public.read_attendance_v2_rule_history_evidence(gen_random_uuid(),1,1),null::jsonb,
 'N07 no history without a scoped session');
select is(private.read_attendance_v2_sealed_rule(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),1),
 null::jsonb,'N07 no implicit backfill for an unavailable time seal');
select is(private.compare_attendance_v2_sealed_rule_items(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 1,'[]','{}'),null::jsonb,'N08 a missing seal cannot become a successful replay');
select throws_ok('update private.attendance_v2_sealed_rule_evidence set snapshot_pin=null where false',
 '55000','attendance privilege evidence is append-only','N07 original proof is immutable');
select throws_ok('truncate private.attendance_v2_sealed_rule_evidence',
 '55000','attendance privilege evidence is append-only','N08 replay cannot clear proof');
select * from finish();
rollback;
