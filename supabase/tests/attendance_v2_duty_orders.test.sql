begin;
select plan(12);
select is((select count(*) from pg_class join pg_namespace n on n.oid=relnamespace
  where n.nspname='private' and relname in ('attendance_v2_duty_orders','attendance_v2_duty_signatures','attendance_v2_duty_executions')
    and relrowsecurity and relforcerowsecurity),3::bigint,'orders, signed terms and executions require RLS');
select ok(not exists(
  select from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
  where n.nspname='private' and relname in ('attendance_v2_duty_orders','attendance_v2_duty_signatures','attendance_v2_duty_executions')
    and has_table_privilege(r,c.oid,'select,insert,update,delete,truncate')
),'no runtime table access');
select ok(not exists(
 select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where n.nspname='private' and p.proname in ('attendance_v2_apply_duty_order','attendance_v2_retry_duty_orders',
  'attendance_v2_recalc_sweep','attendance_v2_sweep_before_duty_retry','attendance_v2_duty_signer')
  and has_function_privilege(r,p.oid,'execute')
),'no direct task execution');
select ok((select bool_and(has_function_privilege(r,p.oid,'execute')=(r='authenticated'))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where n.nspname='public' and p.proname in ('list_attendance_v2_duty_orders','review_attendance_v2_duty_order')),
 'only web role can request a card or sign');
select is(public.list_attendance_v2_duty_orders(gen_random_uuid(),current_date),null::jsonb,'absent session is not an empty queue');
select is(public.review_attendance_v2_duty_order(gen_random_uuid(),gen_random_uuid(),'sign',1,gen_random_uuid()),
 '{"status":"unavailable"}'::jsonb,'a request key does not sign an order');
select is(private.attendance_v2_apply_duty_order(1,gen_random_uuid(),'job'),'held','no implied automatic decision');
select is(private.attendance_v2_apply_duty_order(1,gen_random_uuid(),'independent-review'),'held','job never signs a second step');
select is(private.attendance_v2_retry_duty_orders(gen_random_uuid(),21),0,'batch is bounded');
select is(private.attendance_v2_retry_duty_orders(gen_random_uuid(),1),0,'no defaults for an unknown employer');
select is((select count(*) from private.attendance_v2_duty_executions),0::bigint,'no decision was made');
select is((select count(*) from pg_trigger t join pg_class c on t.tgrelid=c.oid
 where t.tgname='immutable_duty_order' and c.relname in ('attendance_v2_duty_orders','attendance_v2_duty_signatures','attendance_v2_duty_executions')
 and t.tgenabled='O'),3::bigint,'signed and executed evidence is append-only');
select * from finish();
rollback;
