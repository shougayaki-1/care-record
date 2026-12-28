-- #292. Reusing statement plans must not expose private evidence or turn
-- a current authorization check into a cached answer. Populated positive
-- cases are exercised separately against real authenticated sessions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(33);

with checks(name,volatility) as (values
  ('attendance_v2_identity_live_revisions','s'),
  ('attendance_v2_identity_actor_account','s'),
  ('attendance_v2_identity_incident_state','s'),
  ('attendance_v2_identity_actor_version','s'),
  ('resolve_attendance_v2_identity_person_at','s'),
  ('attendance_v2_privilege_actor_is_current','v'),
  ('attendance_v2_actual_source_person_day','s'),
  ('attendance_v2_visit_duty_historical_grant','s'),
  ('attendance_v2_privilege_binding_is_current','s'),
  ('attendance_v2_ordinary_active_member','s'),
  ('attendance_v2_ordinary_custody_current','s'),
  ('attendance_v2_manual_initial_origin','s'),
  ('attendance_v2_independent_worker_binding_current','v'),
  ('attendance_v2_visit_duty_native_meta','s'),
  ('attendance_v2_ordinary_grant_provenance','v'),
  ('attendance_v2_office_grant_reviewer','s'),
  ('attendance_v2_privilege_current_event','s'),
  ('attendance_v2_privilege_session_at','v'),
  ('attendance_v2_privilege_bootstrap_assignment','v'),
  ('attendance_v2_manual_initial_session_at','v'),
  ('attendance_v2_manual_independent_reseal_matches','v'),
  ('attendance_v2_manual_resubmission_matches','v'),
  ('attendance_v2_month_reopen_state','v')
)
select ok(coalesce(p.provolatile::text=c.volatility and not p.prosecdef
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  and not exists (select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where pg_catalog.has_function_privilege(r.actor,p.oid,'EXECUTE')),false),
  c.name||' preserves private, invoker-only execution and observation semantics')
from checks c left join pg_catalog.pg_proc p
  on p.pronamespace='private'::regnamespace and p.proname=c.name;

select ok(not private.attendance_v2_privilege_session_at(now())
  and not private.attendance_v2_manual_initial_session_at(now()),
  'a database connection does not establish either authenticated session');
select ok((private.attendance_v2_privilege_current_event(-1,now())).version is null
  and not private.attendance_v2_independent_worker_binding_current(-1,now()),
  'unknown versions cannot designate the current grant or independent binding');
select ok(private.attendance_v2_ordinary_grant_provenance(-1,now()) is not true,
  'an absent approval chain cannot establish provenance');
select ok(not exists (select 1 from private.attendance_v2_actual_source_person_day(
  gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),current_date,now())),
  'missing canonical assignment returns no worker or version pins');
select is(private.attendance_v2_manual_independent_reseal_matches(null,null,now()),false,
  'missing evidence cannot authorize reopening');
select is(private.attendance_v2_manual_independent_reseal_matches(
  '{"previous":{"state":"work","confirmedWorkedSeconds":3600},"current":{"state":"work","approvedRevision":1,"sourceRevision":2,"confirmedWorkedSeconds":7200}}',
  -1,now()),false,'asserted revisions and a changed total cannot replace the approved chain');
select is(private.attendance_v2_manual_resubmission_matches(null,1,now()),false,
  'a resubmission needs an actual initial decision');
select is(private.attendance_v2_manual_resubmission_matches(
  '{"current":{"approvedRevision":"bad"}}',1,now()),false,'invalid decision reference fails closed');
select is(private.attendance_v2_manual_resubmission_matches(
  '{"current":{"approvedRevision":1}}',1,'infinity'),false,'no timeless approval evidence');
select ok(private.attendance_v2_month_reopen_state(gen_random_uuid(),gen_random_uuid(),false) is null
  and private.attendance_v2_month_reopen_state(gen_random_uuid(),gen_random_uuid(),true) is null,
  'neither read nor write may resolve a foreign case without authority');

select * from finish();
rollback;
