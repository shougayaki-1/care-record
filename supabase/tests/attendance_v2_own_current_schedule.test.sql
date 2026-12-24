-- #294 / #240. Actual authority and source fixtures are exercised separately
-- with the existing authenticated operator workflow; none are seeded here.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);

select ok(has_function_privilege('authenticated','public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint)','EXECUTE'),
  'authenticated Web session can request its own schedule under the native gate');
select ok(not exists(
  select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role_name)
  cross join (values ('public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint)'),
    ('private.attendance_v2_own_schedule_staff(uuid,date,bigint,bigint)')) f(signature)
  where has_function_privilege(r.role_name,f.signature,'EXECUTE')
), 'anonymous, service and MCP DB roles have no schedule RPC access');
select ok((select not p.prosecdef and p.provolatile='v'
    and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  from pg_proc p where p.oid='public.read_attendance_v2_own_current_schedule(uuid,date,bigint,bigint)'::regprocedure),
  'the data read runs as the real caller with RLS; only the canonical identity bridge is a definer');
select ok((select p.prosecdef and p.provolatile='v'
    and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  from pg_proc p where p.oid='private.attendance_v2_own_schedule_staff(uuid,date,bigint,bigint)'::regprocedure),
  'the private helper freshly resolves only the admitted own staff mapping');

select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000300","session_id":"synthetic-empty-schedule"}',true);
select is(public.read_attendance_v2_own_current_schedule(
  '00000000-0000-4000-8000-000000000301','2026-06-01',1,1),null::jsonb,
  'caller version hints do not create an active canonical own grant');
select is(public.read_attendance_v2_own_current_schedule(
  '00000000-0000-4000-8000-000000000301','2026-06-02',1,1),null::jsonb,'only exact month starts are accepted');
select is(public.read_attendance_v2_own_current_schedule(
  '00000000-0000-4000-8000-000000000301','9999-12-01',1,1),null::jsonb,'months past the product bound are rejected');
select is(private.attendance_v2_own_schedule_staff(
  '00000000-0000-4000-8000-000000000301','2026-06-01',1,1),null::uuid,'there is no own staff lookup without the full gate');
select set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-000000000300","session_id":"synthetic-empty-schedule","client_id":"synthetic-oauth"}',true);
select is(public.read_attendance_v2_own_current_schedule(
  '00000000-0000-4000-8000-000000000301','2026-06-01',1,1),null::jsonb,'OAuth context cannot select personal Web plans');
select * from finish();
rollback;
