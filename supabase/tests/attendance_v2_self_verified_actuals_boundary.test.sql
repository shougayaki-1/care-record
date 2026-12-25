-- Empty schema/ACL and negative admissions for #288/#306. The genuine
-- protected #215 issuance and actual pass are exercised in the isolated
-- Browser → API → DB scenario, not manufactured as positive authority here.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(10);

select ok(
  has_function_privilege('authenticated','public.read_attendance_v2_self_verified_actuals_admission(uuid,date)','EXECUTE')
  and has_function_privilege('authenticated','public.read_attendance_v2_self_verified_actuals(uuid,date,bigint,bigint,date)','EXECUTE'),
  'both bounded public reads are available to the authenticated caller');
select ok(not exists(
  select 1
  from (values ('anon'),('service_role'),('mcp_import')) as roles(role_name)
  cross join (values ('public.read_attendance_v2_self_verified_actuals_admission(uuid,date)'),
    ('public.read_attendance_v2_self_verified_actuals(uuid,date,bigint,bigint,date)')) as endpoint(signature)
  where pg_catalog.has_function_privilege(roles.role_name,endpoint.signature,'EXECUTE')
), 'anonymous, service and MCP roles cannot invoke the personal reads');
select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) as roles(role_name)
  cross join (values ('private.attendance_v2_self_verified_day(uuid,uuid,uuid,uuid,uuid,date,timestamptz,bigint,boolean)'),
    ('private.attendance_v2_self_verified_projection(uuid,uuid,uuid,uuid,uuid,date,date,date,timestamptz,bigint)'),
    ('private.attendance_v2_self_verified_authority(uuid,date)')) as f(signature)
  where pg_catalog.has_function_privilege(roles.role_name,f.signature,'EXECUTE')
), 'private readers cannot be invoked using supplied scope, worker or time');

select ok((select count(*)=2 and bool_and(p.prosecdef and p.provolatile='v'
    and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path=']))
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on p.pronamespace=n.oid
  where n.nspname='public' and p.proname in
    ('read_attendance_v2_self_verified_actuals_admission','read_attendance_v2_self_verified_actuals')
), 'public read boundaries require fresh scoped checks and an empty search path');
select is((select count(*) from private.attendance_v2_privilege_events
  where operation='attendance-view-own' and kind='grant'),0::bigint,
  'deployment synthesizes no positive own-view grant');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000240","session_id":"synthetic-empty-self-verified"}', true);
select is(public.read_attendance_v2_self_verified_actuals_admission('00000000-0000-4000-8000-000000000241'),
  null::jsonb,'no active current session, selected office, canonical own grant or protected receipt means no admission');
select is(public.read_attendance_v2_self_verified_actuals('00000000-0000-4000-8000-000000000241','2026-06-01',1,1),
  null::jsonb,'caller-supplied mode and grant version do not authorize month results');
select is(public.read_attendance_v2_self_verified_actuals('00000000-0000-4000-8000-000000000241','2026-06-01',1,1,'2026-07-01'),
  null::jsonb,'out-of-month day never reads a neighboring day');
select is(public.read_attendance_v2_self_verified_actuals('00000000-0000-4000-8000-000000000241','2026-06-02',1,1),
  null::jsonb,'non-month start is denied');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000240","session_id":"synthetic-empty-self-verified","client_id":"synthetic-oauth-client"}', true);
select is(public.read_attendance_v2_self_verified_actuals_admission('00000000-0000-4000-8000-000000000241','2026-06-01'),
  null::jsonb,'OAuth claims cannot access the personal month boundary');
select * from finish();
rollback;
