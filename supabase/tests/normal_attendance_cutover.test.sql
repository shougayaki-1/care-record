begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();
select ok(not exists (
  select from pg_proc p cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where p.pronamespace='public'::regnamespace and p.proname ~ '(^|_)attendance_v2_'
    and has_function_privilege(r.role_name,p.oid,'execute')
), 'old dedicated setup, review, payroll and writer RPCs cannot be executed by a client');
select ok(to_regprocedure('public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)') is null,
  'dedicated formal mode is absent even for an old cached route');
set local role authenticated;
select throws_ok('select public.attendance_v2_connector_choices(null,null,null)',
  '42883',null,'legacy consent unavailable even with an old link');
select throws_ok('select public.apply_attendance_v2_formal_mode_decision(null,null,null,null)',
  '42883',null,'obsolete formal cutover denied before execution');
select throws_ok('select public.apply_attendance_v2_ordinary_approval_case(null,null,null,null)',
  '42883',null,'no parallel approval system');
select throws_ok('select public.sync_attendance_v2_punch(null,null,null,null,null,null,null)',
  '42883',null,'no legacy punch entry');
select throws_ok('select public.attendance_v2_own_leave(null,null,null,null,null,null,null,null,null)',
  '42883',null,'no legacy request against a shared leave lot');
select throws_ok('select public.attendance_v2_workflow(null,null,null)',
  '42501','permission denied for function attendance_v2_workflow','no legacy approval against a shared leave lot');
reset role;
select ok(not exists (
  select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values ('public.read_attendance_access(uuid,uuid)'),
    ('public.read_payroll_statements(uuid,date,boolean)'),('public.attendance_connector_choices(uuid,uuid,text)')) f(signature)
  where has_function_privilege(r.role_name,f.signature,'execute') is distinct from (r.role_name='authenticated')
), 'ordinary membership RPCs stay session-only');
select ok(not exists (
  select from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_function_privilege(r.role_name,'public.read_mcp_attendance_review(uuid,text,uuid)','execute')
    is distinct from (r.role_name='mcp_import')
), 'MCP has only the separately authenticated review entry');
select ok((select count(*)=4 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in
  ('private.attendance_v2_statements'::regclass,'private.attendance_v2_statement_terms'::regclass,
   'private.attendance_v2_statement_events'::regclass,'private.attendance_staff_settings'::regclass)),
  'statement editions, releases, terms and staff revisions remain under forced RLS');
select ok(not exists (
  select from (values ('anon'),('authenticated'),('mcp_import'),('service_role')) r(role_name)
  cross join (values ('private.attendance_v2_statements'),('private.attendance_v2_statement_terms'),
    ('private.attendance_v2_statement_events'),('private.attendance_staff_settings')) t(table_name)
  where has_table_privilege(r.role_name,t.table_name,'INSERT,UPDATE,DELETE,TRUNCATE')
), 'no client gets direct history writes');
-- Retired office-only steps include two overloads of the formal decision.
-- Check by name to catch any surviving or reintroduced overload.
select is_empty($inventory$
  select p.oid::regprocedure from pg_proc p
  where p.pronamespace='private'::regnamespace and p.proname in (
    'admit_attendance_v2_later_recovery',
    'admit_attendance_v2_office_grant_source',
    'admit_attendance_v2_office_source_offer',
    'admit_attendance_v2_privilege_bootstrap_intake',
    'admit_attendance_v2_worker_binding_case',
    'attendance_v2_additional_identity_task_card',
    'attendance_v2_apply_privilege_office_decision',
    'attendance_v2_formal_mode_step',
    'attendance_v2_identity_setup_review',
    'attendance_v2_office_grant_dispose',
    'attendance_v2_privilege_bootstrap_inbox_step',
    'attendance_v2_privilege_bootstrap_step',
    'attendance_v2_worker_binding_case_step',
    'consume_attendance_v2_formal_mode_reauth',
    'initialize_attendance_v2_setup_office_off',
    'prepare_attendance_v2_privilege_bootstrap',
    'record_attendance_v2_formal_mode_decision',
    'record_attendance_v2_office_source_decision',
    'record_attendance_v2_setup_mode_decision',
    'register_attendance_v2_additional_identity_source',
    'register_attendance_v2_identity_onboarding_source',
    'withdraw_attendance_v2_additional_identity_source',
    'withdraw_attendance_v2_identity_onboarding_source',
    'withdraw_attendance_v2_office_grant_source',
    'withdraw_attendance_v2_office_source_decision',
    'withdraw_attendance_v2_office_source_offer',
    'withdraw_attendance_v2_worker_binding_case'
  )
$inventory$, 'no private setup, first operator, delegation or binding decision can be re-entered');

-- The prior receipts and payroll editions must still exist with forced
-- tenant checks. Only the invoker/RLS context columns from 20261222000001
-- are selectable by authenticated. No application role may write history.
with retained(name) as (
  select 'attendance_v2_' || unnest(array[
    'combined_allocations', 'combined_payroll', 'combined_withdrawals',
    'external_payroll_events', 'external_payroll_results', 'formal_mode_applications',
    'formal_mode_confirmations', 'formal_mode_decisions', 'identity_onboarding_issues',
    'identity_setup_consumptions', 'identity_setup_decisions', 'identity_setup_issuers',
    'month_close_artifacts', 'month_close_cases', 'office_controls',
    'office_grant_cases', 'office_grant_confirmations', 'ordinary_adjustment_issuances',
    'ordinary_adjustment_releases', 'ordinary_adjustment_retrievals', 'ordinary_payroll_issuances',
    'ordinary_payroll_releases', 'ordinary_payroll_results', 'ordinary_payroll_retrievals',
    'ordinary_payroll_revisions', 'ordinary_payroll_setup_receipts', 'payroll_verification_events',
    'payroll_verifications', 'privilege_bindings', 'privilege_bootstrap_cases',
    'privilege_bootstrap_confirmations', 'privilege_bootstrap_intakes', 'privilege_bootstrap_registrations',
    'privilege_decisions', 'privilege_events', 'setup_mode_decisions',
    'setup_off_initializations', 'statement_events', 'statement_offers',
    'statement_terms', 'statements'
  ])
), protected as (
  select c.oid from retained r join pg_class c on c.relname=r.name
    and c.relnamespace='private'::regnamespace and c.relkind='r'
  where c.relrowsecurity and c.relforcerowsecurity
    and not exists (
      select from unnest(array['anon','authenticated','service_role','mcp_import']) actor
       where has_table_privilege(actor,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
         or has_any_column_privilege(actor,c.oid,'INSERT,UPDATE,REFERENCES')
         or (has_any_column_privilege(actor,c.oid,'SELECT')
           and (actor<>'authenticated' or c.relname<>'attendance_v2_office_controls'))
    )
)
select is((select count(*) from protected),41::bigint,
  'all previous evidence tables keep forced RLS, no client writes and no extra readers');
select is((
  select array_agg(a.attname::text order by a.attname::text collate "C")
  from pg_attribute a
  where a.attrelid='private.attendance_v2_office_controls'::regclass
    and a.attnum>0 and not a.attisdropped
    and has_column_privilege('authenticated',a.attrelid,a.attnum,'SELECT')
),array['mode','organization_id','state_version'],'only the original context columns are readable subject to RLS');
select is((
  select array_agg(policyname::text order by policyname::text collate "C")
  from pg_policies where schemaname='private' and tablename='attendance_v2_office_controls'
    and cmd='SELECT' and roles=array['authenticated']::name[]
),array['attendance_v2_read_own_office_control','attendance_v2_read_scoped_payroll_trial_control',
        'attendance_v2_read_setting_comparison_control'],'keep the three scoped context policies');
set local role authenticated;
select is_empty('select organization_id,mode,state_version from private.attendance_v2_office_controls',
  'a database role without an authorized session sees no office status');
reset role;

select is((select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
  and p.proname ~ '(^|_)attendance_v2_'),76::bigint,'inventory of protected calls');
select ok(not exists(select from pg_proc p where p.pronamespace='public'::regnamespace
  and p.proname ~ '(^|_)attendance_v2_' and p.proacl::text is distinct from '{postgres=X/postgres}'),
  'remaining legacy definitions keep the original restricted ACL');
set local role authenticated;
select throws_ok('select public.act_attendance_v2_allocation_claim(null::uuid,null::uuid,null::uuid,null::text,null::text,null::text,null::text)','42883',null,'retired act_attendance_v2_allocation_claim is unavailable');
select throws_ok('select public.apply_attendance_v2_authority_review(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_authority_review is unavailable');
select throws_ok('select public.apply_attendance_v2_external_payroll_result(null::uuid,null::uuid,null::text,null::text,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_external_payroll_result is unavailable');
select throws_ok('select public.apply_attendance_v2_formal_mode_decision(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_formal_mode_decision is unavailable');
select throws_ok('select public.apply_attendance_v2_identity_setup_decision(null::uuid,null::uuid,null::bigint,null::text)','42883',null,'retired apply_attendance_v2_identity_setup_decision is unavailable');
select throws_ok('select public.apply_attendance_v2_manual_grant_decision(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_manual_grant_decision is unavailable');
select throws_ok('select public.apply_attendance_v2_office_settings_grant(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_office_settings_grant is unavailable');
select throws_ok('select public.apply_attendance_v2_office_source_selection(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_office_source_selection is unavailable');
select throws_ok('select public.apply_attendance_v2_ordinary_approval_case(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_ordinary_approval_case is unavailable');
select throws_ok('select public.apply_attendance_v2_payroll_verification(null::uuid,null::uuid,null::text,null::text,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_payroll_verification is unavailable');
select throws_ok('select public.apply_attendance_v2_privilege_office_decision(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_privilege_office_decision is unavailable');
select throws_ok('select public.apply_attendance_v2_setup_initial_responsible(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_setup_initial_responsible is unavailable');
select throws_ok('select public.apply_attendance_v2_setup_mode_decision(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_setup_mode_decision is unavailable');
select throws_ok('select public.apply_attendance_v2_statement(null::uuid,null::uuid,null::text,null::text,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_statement is unavailable');
select throws_ok('select public.apply_attendance_v2_statement_offer(null::uuid,null::uuid,null::text,null::text)','42883',null,'retired apply_attendance_v2_statement_offer is unavailable');
select throws_ok('select public.apply_attendance_v2_worker_binding_case(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired apply_attendance_v2_worker_binding_case is unavailable');
select throws_ok('select public.approve_attendance_v2_office_source_selection(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired approve_attendance_v2_office_source_selection is unavailable');
select throws_ok('select public.approve_attendance_v2_ordinary_adjustment(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired approve_attendance_v2_ordinary_adjustment is unavailable');
select throws_ok('select public.attendance_v2_connector_choices(null::uuid,null::uuid,null::text)','42883',null,'retired attendance_v2_connector_choices is unavailable');
select throws_ok('select public.attendance_v2_former_desk(null::uuid,null::text,null::date)','42883',null,'retired attendance_v2_former_desk is unavailable');
select throws_ok('select public.attendance_v2_leave_terms(null::uuid,null::uuid,null::text,null::text)','42883',null,'retired attendance_v2_leave_terms is unavailable');
select throws_ok('select public.attendance_v2_own_extension_proposal(null::uuid,null::bigint,null::bigint,null::uuid,null::text)','42883',null,'retired attendance_v2_own_extension_proposal is unavailable');
select throws_ok('select public.attendance_v2_own_leave(null::uuid,null::bigint,null::bigint,null::date,null::uuid,null::uuid,null::text,null::integer,null::integer)','42883',null,'retired attendance_v2_own_leave is unavailable');
select throws_ok('select public.attendance_v2_privilege_bootstrap_inbox_setup(null::uuid)','42883',null,'retired attendance_v2_privilege_bootstrap_inbox_setup is unavailable');
select throws_ok('select public.attendance_v2_privilege_bootstrap_prepare_from_intake(null::uuid,null::uuid)','42883',null,'retired attendance_v2_privilege_bootstrap_prepare_from_intake is unavailable');
select throws_ok('select public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(null::uuid,null::uuid)','42883',null,'retired attendance_v2_privilege_bootstrap_prepare_from_intake_setup is unavailable');
select throws_ok('select public.attendance_v2_privilege_bootstrap_review_from_intake(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired attendance_v2_privilege_bootstrap_review_from_intake is unavailable');
select throws_ok('select public.attendance_v2_privilege_bootstrap_review_from_intake_setup(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired attendance_v2_privilege_bootstrap_review_from_intake_setup is unavailable');
select throws_ok('select public.attendance_v2_punch_recovery(null::uuid,null::bigint,null::bigint,null::uuid,null::text,null::text,null::bigint)','42883',null,'retired attendance_v2_punch_recovery is unavailable');
select throws_ok('select public.attendance_v2_visit_correction(null::uuid,null::date,null::text,null::jsonb)','42883',null,'retired attendance_v2_visit_correction is unavailable');
select throws_ok('select public.attendance_v2_visit_exception(null::uuid,null::date,null::text,null::jsonb)','42883',null,'retired attendance_v2_visit_exception is unavailable');
select throws_ok('select public.attendance_v2_visit_reconciliation(null::uuid,null::date,null::text,null::jsonb)','42883',null,'retired attendance_v2_visit_reconciliation is unavailable');
select throws_ok('select public.can_attendance_v2_payroll_trial(null::uuid,null::uuid)','42883',null,'retired can_attendance_v2_payroll_trial is unavailable');
select throws_ok('select public.check_attendance_v2_office_settings_authority(null::uuid,null::uuid,null::text)','42883',null,'retired check_attendance_v2_office_settings_authority is unavailable');
select throws_ok('select public.check_attendance_v2_office_settings_privilege(null::uuid)','42883',null,'retired check_attendance_v2_office_settings_privilege is unavailable');
select throws_ok('select public.confirm_attendance_v2_additional_identity_case(null::uuid,null::uuid,null::text,null::bigint,null::text)','42883',null,'retired confirm_attendance_v2_additional_identity_case is unavailable');
select throws_ok('select public.confirm_attendance_v2_allocation_value_policy_stage(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_allocation_value_policy_stage is unavailable');
select throws_ok('select public.confirm_attendance_v2_formal_mode_decision(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_formal_mode_decision is unavailable');
select throws_ok('select public.confirm_attendance_v2_holiday_calendar(null::uuid,null::uuid,null::uuid,null::bigint,null::text)','42883',null,'retired confirm_attendance_v2_holiday_calendar is unavailable');
select throws_ok('select public.confirm_attendance_v2_identity_impact(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_identity_impact is unavailable');
select throws_ok('select public.confirm_attendance_v2_manual_grant_review(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_manual_grant_review is unavailable');
select throws_ok('select public.confirm_attendance_v2_month_close_case(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_month_close_case is unavailable');
select throws_ok('select public.confirm_attendance_v2_month_reopen(null::uuid,null::uuid,null::uuid,null::text,null::text,null::text)','42883',null,'retired confirm_attendance_v2_month_reopen is unavailable');
select throws_ok('select public.confirm_attendance_v2_multirate_stage(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_multirate_stage is unavailable');
select throws_ok('select public.confirm_attendance_v2_nonwork_case(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_nonwork_case is unavailable');
select throws_ok('select public.confirm_attendance_v2_office_settings_grant_review(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_office_settings_grant_review is unavailable');
select throws_ok('select public.confirm_attendance_v2_ordinary_approval_case(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_ordinary_approval_case is unavailable');
select throws_ok('select public.confirm_attendance_v2_ordinary_payroll(null::uuid,null::uuid,null::text,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_ordinary_payroll is unavailable');
select throws_ok('select public.confirm_attendance_v2_ordinary_payroll_setup(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_ordinary_payroll_setup is unavailable');
select throws_ok('select public.confirm_attendance_v2_ordinary_rule(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_ordinary_rule is unavailable');
select throws_ok('select public.confirm_attendance_v2_payroll_item_master_stage(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_payroll_item_master_stage is unavailable');
select throws_ok('select public.confirm_attendance_v2_payroll_ordinary_value_stage(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_payroll_ordinary_value_stage is unavailable');
select throws_ok('select public.confirm_attendance_v2_payroll_source_stage(null::uuid,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired confirm_attendance_v2_payroll_source_stage is unavailable');
select throws_ok('select public.confirm_attendance_v2_schedule(null::uuid,null::uuid,null::uuid,null::bigint,null::text)','42883',null,'retired confirm_attendance_v2_schedule is unavailable');
select throws_ok('select public.confirm_attendance_v2_schedule_no_assignment(null::uuid,null::uuid,null::uuid,null::bigint,null::text)','42883',null,'retired confirm_attendance_v2_schedule_no_assignment is unavailable');
select throws_ok('select public.confirm_attendance_v2_worker_binding_case(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired confirm_attendance_v2_worker_binding_case is unavailable');
select throws_ok('select public.get_attendance_v2_identity_onboarding(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired get_attendance_v2_identity_onboarding is unavailable');
select throws_ok('select public.get_attendance_v2_identity_setup_decision(null::uuid,null::uuid)','42883',null,'retired get_attendance_v2_identity_setup_decision is unavailable');
select throws_ok('select public.has_attendance_v2_total_access(null::uuid)','42883',null,'retired has_attendance_v2_total_access is unavailable');
select throws_ok('select public.issue_attendance_v2_ordinary_adjustment_csv(null::uuid,null::uuid,null::uuid)','42883',null,'retired issue_attendance_v2_ordinary_adjustment_csv is unavailable');
select throws_ok('select public.issue_attendance_v2_ordinary_payroll_csv(null::uuid,null::uuid,null::uuid)','42883',null,'retired issue_attendance_v2_ordinary_payroll_csv is unavailable');
select throws_ok('select public.list_attendance_v2_additional_identity_task_page(null::uuid,null::uuid,null::text)','42883',null,'retired list_attendance_v2_additional_identity_task_page is unavailable');
select throws_ok('select public.list_attendance_v2_additional_identity_tasks(null::uuid)','42883',null,'retired list_attendance_v2_additional_identity_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_allocation_claims(null::uuid,null::uuid)','42883',null,'retired list_attendance_v2_allocation_claims is unavailable');
select throws_ok('select public.list_attendance_v2_duty_orders(null::uuid,null::date)','42883',null,'retired list_attendance_v2_duty_orders is unavailable');
select throws_ok('select public.list_attendance_v2_duty_orders_page(null::uuid,null::date,null::uuid,null::boolean)','42883',null,'retired list_attendance_v2_duty_orders_page is unavailable');
select throws_ok('select public.list_attendance_v2_identity_onboarding(null::uuid,null::text)','42883',null,'retired list_attendance_v2_identity_onboarding is unavailable');
select throws_ok('select public.list_attendance_v2_multi_office_tasks_page(null::uuid,null::uuid,null::boolean)','42883',null,'retired list_attendance_v2_multi_office_tasks_page is unavailable');
select throws_ok('select public.list_attendance_v2_multirate_offers(null::uuid)','42883',null,'retired list_attendance_v2_multirate_offers is unavailable');
select throws_ok('select public.list_attendance_v2_office_grant_tasks(null::uuid,null::uuid,null::text)','42883',null,'retired list_attendance_v2_office_grant_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_office_source_tasks(null::uuid,null::uuid,null::text)','42883',null,'retired list_attendance_v2_office_source_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_approval_tasks(null::uuid)','42883',null,'retired list_attendance_v2_ordinary_approval_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_calculation_cases(null::uuid)','42883',null,'retired list_attendance_v2_ordinary_calculation_cases is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_payroll_candidate_cases(null::uuid)','42883',null,'retired list_attendance_v2_ordinary_payroll_candidate_cases is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_payroll_candidate_page(null::uuid,null::text,null::uuid)','42883',null,'retired list_attendance_v2_ordinary_payroll_candidate_page is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_payroll_offers(null::uuid,null::date)','42883',null,'retired list_attendance_v2_ordinary_payroll_offers is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_payroll_tasks(null::uuid,null::date)','42883',null,'retired list_attendance_v2_ordinary_payroll_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_ordinary_setup_tasks(null::uuid,null::boolean,null::uuid,null::text,null::text)','42883',null,'retired list_attendance_v2_ordinary_setup_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_payroll_item_master_cases(null::uuid)','42883',null,'retired list_attendance_v2_payroll_item_master_cases is unavailable');
select throws_ok('select public.list_attendance_v2_payroll_ordinary_value_cases(null::uuid)','42883',null,'retired list_attendance_v2_payroll_ordinary_value_cases is unavailable');
select throws_ok('select public.list_attendance_v2_payroll_source_cases(null::uuid)','42883',null,'retired list_attendance_v2_payroll_source_cases is unavailable');
select throws_ok('select public.list_attendance_v2_payroll_trial_targets()','42883',null,'retired list_attendance_v2_payroll_trial_targets is unavailable');
select throws_ok('select public.list_attendance_v2_pending_review_work_page(null::uuid,null::date,null::date,null::uuid)','42883',null,'retired list_attendance_v2_pending_review_work_page is unavailable');
select throws_ok('select public.list_attendance_v2_review_deadlines(null::uuid)','42883',null,'retired list_attendance_v2_review_deadlines is unavailable');
select throws_ok('select public.list_attendance_v2_worker_binding_tasks(null::uuid,null::uuid)','42883',null,'retired list_attendance_v2_worker_binding_tasks is unavailable');
select throws_ok('select public.list_attendance_v2_workflow(null::uuid)','42883',null,'retired list_attendance_v2_workflow is unavailable');
select throws_ok('select public.list_attendance_v2_workflow_page(null::uuid,null::uuid,null::boolean)','42883',null,'retired list_attendance_v2_workflow_page is unavailable');
select throws_ok('select public.list_attendance_v2_workflow_reissues(null::uuid)','42883',null,'retired list_attendance_v2_workflow_reissues is unavailable');
select throws_ok('select public.manage_attendance_v2_work_limit(null::uuid,null::uuid,null::text,null::jsonb)','42883',null,'retired manage_attendance_v2_work_limit is unavailable');
select throws_ok('select public.prepare_attendance_v2_additional_identity_case(null::uuid,null::uuid,null::bigint)','42883',null,'retired prepare_attendance_v2_additional_identity_case is unavailable');
select throws_ok('select public.prepare_attendance_v2_identity_onboarding(null::uuid,null::uuid,null::bigint)','42883',null,'retired prepare_attendance_v2_identity_onboarding is unavailable');
select throws_ok('select public.prepare_attendance_v2_month_reseal(null::uuid,null::uuid)','42883',null,'retired prepare_attendance_v2_month_reseal is unavailable');
select throws_ok('select public.prepare_attendance_v2_office_grant_from_directory(null::uuid,null::uuid,null::uuid,null::uuid,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::text,null::date,null::date,null::text,null::bigint)','42883',null,'retired prepare_attendance_v2_office_grant_from_directory is unavailable');
select throws_ok('select public.prepare_attendance_v2_office_settings_grant(null::uuid,null::uuid,null::text,null::text,null::uuid,null::uuid,null::bigint,null::date,null::date,null::text)','42883',null,'retired prepare_attendance_v2_office_settings_grant is unavailable');
select throws_ok('select public.preview_attendance_v2_ordinary_payroll_trial(null::uuid,null::uuid,null::bigint,null::bigint,null::integer)','42883',null,'retired preview_attendance_v2_ordinary_payroll_trial is unavailable');
select throws_ok('select public.probe_attendance_v2_multirate_candidate(null::uuid,null::uuid)','42883',null,'retired probe_attendance_v2_multirate_candidate is unavailable');
select throws_ok('select public.propose_attendance_v2_holiday_calendar(null::uuid,null::date,null::date,null::bigint,null::text,null::jsonb,null::jsonb,null::text)','42883',null,'retired propose_attendance_v2_holiday_calendar is unavailable');
select throws_ok('select public.propose_attendance_v2_holiday_calendar_with_schedule(null::uuid,null::date,null::date,null::bigint,null::text,null::jsonb,null::jsonb,null::text,null::text)','42883',null,'retired propose_attendance_v2_holiday_calendar_with_schedule is unavailable');
select throws_ok('select public.propose_attendance_v2_ordinary_rule(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired propose_attendance_v2_ordinary_rule is unavailable');
select throws_ok('select public.propose_attendance_v2_schedule(null::uuid,null::date,null::bigint,null::text,null::uuid)','42883',null,'retired propose_attendance_v2_schedule is unavailable');
select throws_ok('select public.propose_attendance_v2_schedule_no_assignment(null::uuid,null::date,null::bigint,null::text,null::text,null::uuid)','42883',null,'retired propose_attendance_v2_schedule_no_assignment is unavailable');
select throws_ok('select public.read_attendance_v2_allocation_claim(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_allocation_claim is unavailable');
select throws_ok('select public.read_attendance_v2_group_total(null::uuid,null::uuid,null::text)','42883',null,'retired read_attendance_v2_group_total is unavailable');
select throws_ok('select public.read_attendance_v2_holiday_calendar(null::uuid,null::date,null::date)','42883',null,'retired read_attendance_v2_holiday_calendar is unavailable');
select throws_ok('select public.read_attendance_v2_holiday_calendar_admission(null::uuid)','42883',null,'retired read_attendance_v2_holiday_calendar_admission is unavailable');
select throws_ok('select public.read_attendance_v2_identity_impact(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_identity_impact is unavailable');
select throws_ok('select public.read_attendance_v2_month_reopen(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_month_reopen is unavailable');
select throws_ok('select public.read_attendance_v2_office_grant_prepare_directory(null::uuid,null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_office_grant_prepare_directory is unavailable');
select throws_ok('select public.read_attendance_v2_office_source_selection(null::uuid,null::uuid,null::date)','42883',null,'retired read_attendance_v2_office_source_selection is unavailable');
select throws_ok('select public.read_attendance_v2_ordinary_payroll_trial(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_ordinary_payroll_trial is unavailable');
select throws_ok('select public.read_attendance_v2_own_correction_admission(null::uuid)','42883',null,'retired read_attendance_v2_own_correction_admission is unavailable');
select throws_ok('select public.read_attendance_v2_own_current_schedule(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_current_schedule is unavailable');
select throws_ok('select public.read_attendance_v2_own_holiday_calendar(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_holiday_calendar is unavailable');
select throws_ok('select public.read_attendance_v2_own_manual_daily_comparison(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_manual_daily_comparison is unavailable');
select throws_ok('select public.read_attendance_v2_own_month_progress(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_month_progress is unavailable');
select throws_ok('select public.read_attendance_v2_own_visit_month(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_visit_month is unavailable');
select throws_ok('select public.read_attendance_v2_own_visit_reference_day(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_own_visit_reference_day is unavailable');
select throws_ok('select public.read_attendance_v2_payroll_item_master_case(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_payroll_item_master_case is unavailable');
select throws_ok('select public.read_attendance_v2_payroll_ordinary_value_case(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_payroll_ordinary_value_case is unavailable');
select throws_ok('select public.read_attendance_v2_payroll_source_case(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_payroll_source_case is unavailable');
select throws_ok('select public.read_attendance_v2_pending_review_entry(null::uuid)','42883',null,'retired read_attendance_v2_pending_review_entry is unavailable');
select throws_ok('select public.read_attendance_v2_privilege_bootstrap(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_privilege_bootstrap is unavailable');
select throws_ok('select public.read_attendance_v2_schedule_admission(null::uuid)','42883',null,'retired read_attendance_v2_schedule_admission is unavailable');
select throws_ok('select public.read_attendance_v2_schedule_day(null::uuid,null::date)','42883',null,'retired read_attendance_v2_schedule_day is unavailable');
select throws_ok('select public.read_attendance_v2_schedule_no_assignment_day(null::uuid,null::date)','42883',null,'retired read_attendance_v2_schedule_no_assignment_day is unavailable');
select throws_ok('select public.read_attendance_v2_self_actual_source_day(null::uuid,null::date,null::bigint,null::bigint)','42883',null,'retired read_attendance_v2_self_actual_source_day is unavailable');
select throws_ok('select public.read_attendance_v2_self_verified_actuals_admission(null::uuid,null::date)','42883',null,'retired read_attendance_v2_self_verified_actuals_admission is unavailable');
select throws_ok('select public.read_attendance_v2_visit_duty_navigation(null::uuid)','42883',null,'retired read_attendance_v2_visit_duty_navigation is unavailable');
select throws_ok('select public.read_attendance_v2_visit_duty_review_day(null::uuid,null::date)','42883',null,'retired read_attendance_v2_visit_duty_review_day is unavailable');
select throws_ok('select public.read_attendance_v2_visit_duty_review_page(null::uuid,null::date,null::text)','42883',null,'retired read_attendance_v2_visit_duty_review_page is unavailable');
select throws_ok('select public.read_attendance_v2_worker_binding_case(null::uuid,null::uuid)','42883',null,'retired read_attendance_v2_worker_binding_case is unavailable');
select throws_ok('select public.register_attendance_v2_identity_onboarding(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired register_attendance_v2_identity_onboarding is unavailable');
select throws_ok('select public.register_attendance_v2_ordinary_payroll_setup(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired register_attendance_v2_ordinary_payroll_setup is unavailable');
select throws_ok('select public.register_attendance_v2_privilege_bootstrap(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired register_attendance_v2_privilege_bootstrap is unavailable');
select throws_ok('select public.register_attendance_v2_privilege_bootstrap_setup(null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired register_attendance_v2_privilege_bootstrap_setup is unavailable');
select throws_ok('select public.reissue_attendance_v2_workflow(null::uuid,null::uuid)','42883',null,'retired reissue_attendance_v2_workflow is unavailable');
select throws_ok('select public.request_attendance_v2_multi_office(null::uuid,null::uuid,null::date)','42883',null,'retired request_attendance_v2_multi_office is unavailable');
select throws_ok('select public.request_attendance_v2_punch_correction(null::uuid,null::bigint,null::bigint,null::uuid,null::date,null::text,null::integer,null::text,null::uuid)','42883',null,'retired request_attendance_v2_punch_correction is unavailable');
select throws_ok('select public.retrieve_attendance_v2_ordinary_adjustment_csv(null::uuid,null::uuid,null::uuid,null::uuid)','42883',null,'retired retrieve_attendance_v2_ordinary_adjustment_csv is unavailable');
select throws_ok('select public.retrieve_attendance_v2_ordinary_payroll_csv(null::uuid,null::uuid,null::uuid,null::uuid)','42883',null,'retired retrieve_attendance_v2_ordinary_payroll_csv is unavailable');
select throws_ok('select public.review_attendance_v2_duty_estimate(null::uuid,null::date,null::text,null::text,null::uuid,null::integer,null::integer,null::boolean)','42883',null,'retired review_attendance_v2_duty_estimate is unavailable');
select throws_ok('select public.review_attendance_v2_duty_order(null::uuid,null::uuid,null::text,null::bigint,null::uuid)','42883',null,'retired review_attendance_v2_duty_order is unavailable');
select throws_ok('select public.review_attendance_v2_external_work_day(null::uuid,null::date,null::bigint,null::bigint,null::uuid,null::uuid,null::text,null::text)','42883',null,'retired review_attendance_v2_external_work_day is unavailable');
select throws_ok('select public.review_attendance_v2_formal_mode_confirmation(null::uuid,null::uuid)','42883',null,'retired review_attendance_v2_formal_mode_confirmation is unavailable');
select throws_ok('select public.review_attendance_v2_identity_onboarding(null::uuid,null::uuid,null::uuid,null::uuid,null::text)','42883',null,'retired review_attendance_v2_identity_onboarding is unavailable');
select throws_ok('select public.review_attendance_v2_office_settings_grant(null::uuid,null::uuid)','42883',null,'retired review_attendance_v2_office_settings_grant is unavailable');
select throws_ok('select public.review_attendance_v2_office_source_selection(null::uuid,null::uuid)','42883',null,'retired review_attendance_v2_office_source_selection is unavailable');
select throws_ok('select public.review_attendance_v2_privilege_office_decision(null::uuid,null::uuid)','42883',null,'retired review_attendance_v2_privilege_office_decision is unavailable');
select throws_ok('select public.review_attendance_v2_rate_documents(null::uuid,null::uuid[],null::bigint[],null::text[],null::text)','42883',null,'retired review_attendance_v2_rate_documents is unavailable');
select throws_ok('select public.review_attendance_v2_setup_mode_decision(null::uuid,null::uuid)','42883',null,'retired review_attendance_v2_setup_mode_decision is unavailable');
select throws_ok('select public.review_attendance_v2_terminal_punch(null::uuid,null::bigint,null::bigint,null::uuid,null::text,null::uuid,null::text,null::text)','42883',null,'retired review_attendance_v2_terminal_punch is unavailable');
select throws_ok('select public.review_attendance_v2_visit_duty_day(null::uuid,null::date,null::bigint,null::bigint,null::uuid,null::text,null::uuid,null::text,null::text)','42883',null,'retired review_attendance_v2_visit_duty_day is unavailable');
select throws_ok('select public.review_attendance_v2_visit_gate(null::uuid,null::date,null::uuid,null::text,null::jsonb)','42883',null,'retired review_attendance_v2_visit_gate is unavailable');
select throws_ok('select public.review_attendance_v2_visit_punch(null::uuid,null::date,null::text,null::text)','42883',null,'retired review_attendance_v2_visit_punch is unavailable');
select throws_ok('select public.start_attendance_v2_office_source_offer(null::uuid,null::uuid)','42883',null,'retired start_attendance_v2_office_source_offer is unavailable');
select throws_ok('select public.start_attendance_v2_ordinary_offer(null::uuid,null::uuid)','42883',null,'retired start_attendance_v2_ordinary_offer is unavailable');
select throws_ok('select public.start_attendance_v2_ordinary_payroll_offer(null::uuid,null::uuid)','42883',null,'retired start_attendance_v2_ordinary_payroll_offer is unavailable');
select throws_ok('select public.submit_attendance_v2_external_work_day(null::uuid,null::date,null::bigint,null::bigint,null::bigint,null::uuid,null::uuid,null::text,null::jsonb,null::text)','42883',null,'retired submit_attendance_v2_external_work_day is unavailable');
select throws_ok('select public.submit_attendance_v2_manual_initial_day(null::uuid,null::date,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::uuid,null::jsonb,null::boolean)','42883',null,'retired submit_attendance_v2_manual_initial_day is unavailable');
select throws_ok('select public.submit_attendance_v2_visit_duty_day(null::uuid,null::date,null::bigint,null::bigint,null::bigint,null::text,null::uuid,null::text,null::jsonb,null::boolean,null::text,null::uuid)','42883',null,'retired submit_attendance_v2_visit_duty_day is unavailable');
select throws_ok('select public.submit_attendance_v2_visit_extension(null::uuid,null::date,null::bigint,null::bigint,null::bigint,null::text,null::uuid,null::text,null::jsonb,null::boolean,null::text,null::jsonb,null::uuid)','42883',null,'retired submit_attendance_v2_visit_extension is unavailable');
select throws_ok('select public.sync_attendance_v2_punch(null::uuid,null::bigint,null::bigint,null::uuid,null::uuid,null::text,null::bigint)','42883',null,'retired sync_attendance_v2_punch is unavailable');
select throws_ok('select public.write_attendance_v2_correction(null::uuid,null::text,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::uuid,null::uuid,null::text)','42883',null,'retired write_attendance_v2_correction is unavailable');
select throws_ok('select public.write_attendance_v2_manual_review_day(null::uuid,null::uuid,null::bigint,null::bigint,null::bigint,null::bigint,null::bigint,null::uuid,null::text,null::bigint,null::text)','42883',null,'retired write_attendance_v2_manual_review_day is unavailable');
select throws_ok('select public.write_attendance_v2_manual_revision(null::uuid,null::jsonb,null::uuid,null::text,null::date,null::uuid,null::text,null::jsonb,null::boolean)','42883',null,'retired write_attendance_v2_manual_revision is unavailable');
reset role;
select * from finish();
rollback;
