begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);
select ok(not has_function_privilege('anon','public.list_attendance_v2_rule_history_scopes(uuid,bigint)','execute'),'anonymous scope denied');
select ok(not has_function_privilege('service_role','public.list_attendance_v2_rule_history(uuid,bigint,date,date,timestamptz,bigint)','execute'),'service role cannot substitute reader');
select ok(not has_function_privilege('mcp_import','public.read_attendance_v2_rule_history_version(uuid,bigint,bigint)','execute'),'MCP does not gain rule reader');
select ok(not has_function_privilege('authenticated','private.attendance_v2_rule_history_scope(uuid,bigint)','execute'),'private current scope proof is not exported');
select ok(not has_function_privilege('authenticated','private.attendance_v2_rule_historical_grant(bigint,bigint,text,uuid,uuid,uuid,date,date,timestamptz)','execute'),'private historical grant proof not exported');
select ok(public.list_attendance_v2_rule_history_scopes(null,null) is null,'no scope without authenticated role');
select ok(public.list_attendance_v2_rule_history(null,null,null,null,null,null) is null,'no history without current scope');
select ok(public.read_attendance_v2_rule_history_version(null,null,null) is null,'no direct version read without current scope');
-- Structural invariant only; real historical overlapping employment fixture
-- separately checks the observed status and current holder privacy.
select ok(position('o.worker_id,o.employment_contract_id' in pg_get_functiondef('public.list_attendance_v2_rule_history(uuid,bigint,date,date,timestamptz,bigint)'::regprocedure))>0
 and position('s->>''contractId''' in pg_get_functiondef('public.list_attendance_v2_rule_history(uuid,bigint,date,date,timestamptz,bigint)'::regprocedure))>0,
 'history head/status count is dedicated employment-contract scope');
select * from finish();
rollback;
