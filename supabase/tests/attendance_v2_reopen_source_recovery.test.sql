-- #292. Ordinary synthetic data contracts, independent of an active user.
-- For the positive path use the actual visit/review/reseal workflow.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);

select ok((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity)
  from pg_class where relnamespace='private'::regnamespace
    and relname in ('attendance_v2_reopen_visit_steps','attendance_v2_reopen_recoveries')),
  'new recovery histories use forced RLS');
select ok((select count(*)=2 from pg_trigger t where
  t.tgrelid in ('private.attendance_v2_reopen_visit_steps'::regclass,'private.attendance_v2_reopen_recoveries'::regclass)
  and t.tgfoid='private.attendance_v2_privilege_immutable()'::regprocedure and t.tgtype=58 and t.tgenabled='O'),
  'both histories retain immutable steps and decisions');
select ok(not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
  cross join (values ('private.attendance_v2_reopen_recoveries'),('private.attendance_v2_reopen_visit_steps')) t(name)
  where has_table_privilege(r.actor,t.name,'select,insert,update,delete,truncate,references,trigger')),
  'no direct runtime privileges on protected evidence');
select ok((select count(*)=10 and bool_and(not p.prosecdef and
    (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path=']) and
    not exists(select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
      where has_function_privilege(r.actor,p.oid,'EXECUTE')))
  from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in (
    'attendance_v2_visit_open_month','attendance_v2_visit_recovery_anchor','attendance_v2_visit_recovery_allowed',
    'attendance_v2_record_reopen_visit_step','attendance_v2_recovery_approvals_match','attendance_v2_latest_recovery',
    'attendance_v2_recovery_dependency','attendance_v2_recovery_current','attendance_v2_recovery_proposal',
    'attendance_v2_revision_role')), 'recovery helpers stay private');

create temp table recovery_fixture as
  select jsonb_populate_record(null::private.attendance_v2_month_reopen_events,jsonb_build_object(
    'reference_id',gen_random_uuid(),'organization_id',gen_random_uuid(),
    'prior_result_version',42,'corrected_work_date','2028-02-03','period_start','2028-02-01',
    'period_end_exclusive','2028-03-01','reopened_head_version',101,'visit_approval_version',100)) event,
    '[{"previous":{"day":"2028-02-03","approvedRevision":15},"current":{"day":"2028-02-03",
      "approvedRevision":105,"sourceKind":"visit-duty","sourceRevision":104}}]'::jsonb edits;

select is((select private.attendance_v2_visit_recovery_anchor(event,date '2028-02-03') from recovery_fixture),
  null::bigint,'an event without an archived month cannot anchor new declarations');
select is((select private.attendance_v2_recovery_approvals_match(event,'[]') from recovery_fixture),
  false,'an empty set is not an approval');
select is((select private.attendance_v2_recovery_approvals_match(event,edits) from recovery_fixture),
  false,'a later review number alone cannot supersede an opening decision');
select is((select private.attendance_v2_recovery_approvals_match(event,edits||edits) from recovery_fixture),
  false,'a duplicated day is not another approval');
select is((select private.attendance_v2_recovery_proposal(event,edits) from recovery_fixture),
  null::jsonb,'a month without a confirmed recovery cannot be presented for release');
select is((select private.attendance_v2_reseal_changes_match(edits,event) from recovery_fixture),
  false,'the original day match remains binding without an approved new generation');
select is(private.attendance_v2_revision_role(gen_random_uuid(),'reopened'),null::text,
  'missing reopen event cannot lead to a reseal card');
select is(private.attendance_v2_revision_role(gen_random_uuid(),'finalized'),'attendance-reopen',
  'ordinary finalized months still route through the reopen authority');
select * from finish();
rollback;
