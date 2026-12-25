-- Empty database boundary assertions: the populated scenario is tested
-- against the existing authentic #214 submission and later #330 binding.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values
    ('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'),
    ('private.attendance_v2_manual_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)')) f(signature)
  where pg_catalog.has_function_privilege(r.role_name,f.signature,'execute'))
  and not exists(select 1 from pg_catalog.pg_proc p, lateral pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
    where p.oid='private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure
    and a.grantee=0 and a.privilege_type='EXECUTE'),'new and original predicates have no runtime or PUBLIC execution');
select ok(exists(select 1 from pg_catalog.pg_proc p
  where p.oid='private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure
    and not p.prosecdef and p.proconfig @> array['search_path=""'] and p.provolatile='v'),
  'new predicate has an empty fixed search path and fresh invoker reads');
select is(private.attendance_v2_manual_independent_review_binding_matches(
  null::private.attendance_v2_manual_initial_submissions,2,clock_timestamp()),false,'missing source cannot bridge bindings');
select is(private.attendance_v2_manual_independent_review_binding_matches(
  jsonb_populate_record(null::private.attendance_v2_manual_initial_submissions,'{"revision":1,"binding_version":1}'),1,clock_timestamp()),
  false,'same binding uses the previous predicate, not the new path');
select is(private.attendance_v2_manual_independent_review_binding_matches(
  jsonb_populate_record(null::private.attendance_v2_manual_initial_submissions,'{"revision":1,"binding_version":1}'),2,null),
  false,'missing evaluation time is rejected');
select is(private.attendance_v2_manual_independent_review_binding_matches(
  jsonb_populate_record(null::private.attendance_v2_manual_initial_submissions,'{"revision":1,"binding_version":1}'),2,'infinity'::timestamptz),
  false,'infinite evaluation time is rejected');
select is(private.attendance_v2_manual_independent_review_binding_matches(
  jsonb_populate_record(null::private.attendance_v2_manual_initial_submissions,'{"revision":1,"binding_version":1}'),2,clock_timestamp()),
  false,'arbitrary versions do not create current independent identity');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
  like '%original.revision=s.revision and original is not distinct from s%attendance_v2_privilege_binding_is_current(s.binding_version,p_at)%attendance_v2_independent_worker_binding_current(p_binding,p_at)%attendance_v2_manual_binding_equivalent(s.binding_version,p_binding)%attendance_v2_manual_initial_origin(s)%'
  and pg_catalog.pg_get_functiondef('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
  like '%s.work_date>=greatest(a.valid_from,b.valid_from)%s.work_date<least(a.valid_until,b.valid_until)%c.worker_actor_id,c.worker_person_id%c.assignment_version,c.employment_version,c.mode_version,c.action%',
  'both current exact binding lineages, original evidence and actual day scope are mandatory');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
  like '%not private.attendance_v2_manual_initial_reviewed(s)%private.attendance_v2_manual_initial_origin_live(s,p_at)%'
  and pg_catalog.pg_get_functiondef('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
  like '%c.worker_account_pin%accountVersion%actorAuthorityVersion%incidentVersion%',
  'unreviewed source retains original live grant and exact account generation');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_independent_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
  like '%d.actor_id<>s.actor_id and d.actor_person_id<>w.person_id%v.binding_version%attendance-view-detail%other%a.binding_version%attendance-approve%other%',
  'decided readback must pin both exact other-person grants and must not self-confirm');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_review_grants(uuid,uuid,bigint,date,bigint)'::regprocedure)
  like '%if n<>2%bind_low is distinct from bind_high%attendance_v2_privilege_read_candidate%attendance-view-detail%other%attendance_v2_privilege_read_candidate%attendance-approve%other%',
  'existing current paired independent authorizations and ambiguity denial still apply');
select is(public.read_attendance_v2_manual_review_day('66043000-0000-4000-8000-000000000001','66043000-0000-4000-8000-000000000002'),
  '{"status":"denied"}'::jsonb,'unknown receipt and unauthenticated requester cannot use the new binding');
select * from finish();
rollback;
