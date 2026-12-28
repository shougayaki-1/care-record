-- These are negative boundary checks. Positive evidence requires the real
-- browser, private issuances and independent approvals in an isolated DB.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(15);
with rpc(name) as (values
  ('public.list_attendance_v2_assigned_close_cases(uuid,uuid,text,boolean)'),
  ('public.read_attendance_v2_own_visit_month(uuid,date,bigint,bigint)'))
select ok(pg_catalog.has_function_privilege('authenticated',name,'EXECUTE')
  and not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(actor)
    where pg_catalog.has_function_privilege(r.actor,name,'EXECUTE'))
  and (select p.prosecdef and p.provolatile='v'
      and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
    from pg_catalog.pg_proc p where p.oid=name::regprocedure),
  name||' is an authenticated-only read boundary with a fixed search path')
from rpc;
with helper(name) as (values
  ('private.attendance_v2_assigned_close_case(uuid,text,uuid)'),
  ('private.attendance_v2_own_visit_month_day(uuid,date,jsonb)'))
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where pg_catalog.has_function_privilege(r.actor,name,'EXECUTE'))
  and (select not p.prosecdef and p.provolatile='v' from pg_catalog.pg_proc p where p.oid=name::regprocedure),
  name||' cannot be called directly to supply authority or retrieve internal pins')
from helper;
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001'),
  null::jsonb,'no browser session cannot discover a ticket');
select is(public.read_attendance_v2_own_visit_month('29100000-0000-4000-8000-000000000001','2026-04-01',1,1),
  null::jsonb,'no browser session cannot discover a visit day');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"29100000-0000-4000-8000-000000000002","session_id":"synthetic-without-authority"}',true);
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001',null,null,true),
  null::jsonb,'a supplied actor without an active grant cannot probe for the entry point');
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001',null,'month',false),
  null::jsonb,'a partial cursor is rejected');
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001',
  '29100000-0000-4000-8000-000000000003','nonwork',true),
  null::jsonb,'a cursor cannot be used for the entry probe');
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001',
  '29100000-0000-4000-8000-000000000003','month',false),
  null::jsonb,'a guessed ticket is not authority');
select is(public.read_attendance_v2_own_visit_month('29100000-0000-4000-8000-000000000001','2026-04-01',1,1),
  null::jsonb,'a supplied mode and grant version is insufficient');
select is(public.read_attendance_v2_own_visit_month('29100000-0000-4000-8000-000000000001','2026-04-02',1,1),
  null::jsonb,'requires the first of a calendar month');
select is(public.read_attendance_v2_own_visit_month('29100000-0000-4000-8000-000000000001','infinity',1,1),
  null::jsonb,'a non-finite period is rejected');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"29100000-0000-4000-8000-000000000002","session_id":"synthetic-without-authority","client_id":"synthetic-oauth"}',true);
select is(public.list_attendance_v2_assigned_close_cases('29100000-0000-4000-8000-000000000001'),
  null::jsonb,'OAuth is not a browser session for a close ticket');
select is(public.read_attendance_v2_own_visit_month('29100000-0000-4000-8000-000000000001','2026-04-01',1,1),
  null::jsonb,'OAuth is not a browser session for the visit month');
select * from finish();
rollback;
