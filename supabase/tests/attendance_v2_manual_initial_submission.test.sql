-- #288. Synthetic guards only, separate from the reviewed settings/identity
-- integration fixture which calls the actual browser grant/submit APIs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.manual_atom(p_kind text,p_from integer,p_until integer)
returns jsonb language sql stable as $$
  select pg_catalog.jsonb_build_object('kind',p_kind,
    'startSecond',extract(epoch from timestamptz '2026-12-14 00:00:00+09:00')::bigint+p_from,
    'endSecond',extract(epoch from timestamptz '2026-12-14 00:00:00+09:00')::bigint+p_until);
$$;
create function pg_temp.manual_seconds(intervals jsonb) returns integer language sql stable as $$
  select private.attendance_v2_manual_initial_interval_seconds(date '2026-12-14',intervals);
$$;

select is((select count(*) from private.attendance_v2_manual_initial_submissions),0::bigint,'no manual source data is seeded');
select is((select count(*) from private.attendance_v2_manual_grant_cases),0::bigint,'no manual grant proposal is seeded');
select ok(pg_catalog.has_function_privilege('authenticated',
  'public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon',
  'public.submit_attendance_v2_manual_initial_day(uuid,date,bigint,bigint,bigint,bigint,bigint,uuid,jsonb,boolean)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.read_attendance_v2_manual_initial_day(uuid,date)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.read_attendance_v2_manual_initial_day(uuid,date)','EXECUTE'),
  'only authenticated browsers can attempt an initial submission');
select ok(not pg_catalog.has_function_privilege('authenticated',
  'private.read_attendance_v2_manual_pending_candidate(uuid,uuid,uuid,date,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.record_attendance_v2_manual_grant_case(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bigint,date,date,text,uuid,text,text,timestamptz)','EXECUTE'),
  'new runtime roles cannot read protected proposals or mint employer decisions');
select ok(not pg_catalog.has_function_privilege('authenticated',
  'private.attendance_v2_manual_initial_session_at(timestamptz)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.attendance_v2_manual_initial_session_at(timestamptz)','EXECUTE'),
  'the live Auth and session veto is not a new runtime endpoint');
select ok(not exists(select 1 from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
  cross join (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and t.relname in ('attendance_v2_manual_grant_cases','attendance_v2_manual_grant_reviews',
    'attendance_v2_manual_initial_submissions') and (not t.relrowsecurity or not t.relforcerowsecurity
    or pg_catalog.has_table_privilege(r.role_name,t.oid,'select,insert,update,delete'))),
  'new durable data has forced RLS and no runtime table permission');
select ok(private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','own')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','other')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','office'),
  'initial manual submission is an own-only verb');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',100,248),pg_temp.manual_atom('break',248,263),
  pg_temp.manual_atom('work',263,622))),507,'explicit lined-up intervals exclude rest exactly once down to the second');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',86399,86400))),1,'24:00 is an exclusive end');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',0,86401))),null::int,'overnight is not silently split');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',10,24),pg_temp.manual_atom('work',25,53))),
  null::int,'unexplained gap is not a break');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',10,24),pg_temp.manual_atom('break',20,30),
  pg_temp.manual_atom('work',30,53))),null::int,'overlapping work and rest are not automatically subtracted');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('break',5,10),pg_temp.manual_atom('work',10,24))),
  null::int,'leading rest cannot silently define the shift start');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',5,10),pg_temp.manual_atom('break',10,24))),
  null::int,'trailing rest cannot silently define the shift end');
select is(pg_temp.manual_seconds('[]'::jsonb),null::int,'empty intervals are not a confirmed zero-day');
select is(pg_temp.manual_seconds('[null]'::jsonb),null::int,'unknown intervals have no duration');
select is(pg_temp.manual_seconds('{"kind":"work"}'::jsonb),null::int,'unknown payload shapes are held');
select is(pg_temp.manual_seconds(jsonb_build_array(pg_temp.manual_atom('work',1,2)||'{"name":"fixture"}'::jsonb)),null::int,
  'unknown fields cannot be included in the persisted contract');
select is(pg_temp.manual_seconds((select jsonb_agg(pg_temp.manual_atom('work',n,n+1) order by n) from generate_series(1,33) n)),
  null::int,'oversized input is rejected, not truncated');
select is(public.read_attendance_v2_manual_initial_day('28800000-5000-4000-8000-000000000011',date '2026-12-14'),
  '{"status":"denied"}'::jsonb,'unverified sessions do not learn a business status');

select * from finish();
rollback;
