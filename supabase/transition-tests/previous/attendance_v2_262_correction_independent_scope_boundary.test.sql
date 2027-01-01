-- Native boundary checks (no authority/approval rows seeded). Genuine
-- protected F1/F2, own-correction after submit revoke, and pause/reseal
-- must be exercised against isolated authenticated fixtures separately.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(17);
select ok(not exists(select 1 from
  (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values
    ('private.attendance_v2_manual_binding_equivalent(bigint,bigint)'),
    ('private.attendance_v2_manual_initial_origin(private.attendance_v2_manual_initial_submissions)'),
    ('private.attendance_v2_manual_initial_origin_live(private.attendance_v2_manual_initial_submissions,timestamptz)'),
    ('private.attendance_v2_manual_initial_reviewed(private.attendance_v2_manual_initial_submissions)'),
    ('private.attendance_v2_manual_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'),
    ('private.attendance_v2_manual_revision_own_source(uuid,date)'),
    ('private.attendance_v2_manual_reseal_in_progress(private.attendance_v2_manual_initial_submissions)')) f(signature)
  where pg_catalog.has_function_privilege(r.role_name,f.signature,'execute')),
  'historical proofs and reopened scope remain internal, not bearer-facing reads');
select ok(pg_catalog.has_function_privilege('authenticated','public.read_attendance_v2_own_correction_admission(uuid)','execute')
  and not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(role_name)
    where pg_catalog.has_function_privilege(r.role_name,'public.read_attendance_v2_own_correction_admission(uuid)','execute')),
  'only the authenticated operation can ask for correction entry');
select is(public.read_attendance_v2_own_correction_admission('66026200-0000-4000-8000-000000000001'),
  false,'anonymous and unknown workspace cannot open correction entry');
select is(private.attendance_v2_manual_revision_own_source('66026200-0000-4000-8000-000000000001',date '2026-06-30'),
  null::bigint,'no own actor/current grant cannot select a historical source');
select is(private.attendance_v2_manual_binding_equivalent(null,null),false,'missing binding cannot prove identity equivalence');
select is(private.attendance_v2_manual_initial_origin(null::private.attendance_v2_manual_initial_submissions),
  false,'missing immutable original submit cannot be correction evidence');
select is(private.attendance_v2_manual_initial_reviewed(null::private.attendance_v2_manual_initial_submissions),false,
  'missing exact immutable baseline cannot activate historic initial-grant fallback');
select is(private.attendance_v2_manual_review_binding_matches(null::private.attendance_v2_manual_initial_submissions,1,clock_timestamp()),false,
  'unknown original row cannot substitute a review binding');
select ok(pg_catalog.pg_get_functiondef('private.read_attendance_v2_manual_pending_candidate(uuid,uuid,uuid,date,bigint)'::regprocedure)
    like '%if private.attendance_v2_manual_initial_reviewed(r) then%attendance_v2_manual_initial_origin(r)%else%attendance_v2_manual_initial_origin_live(r,t)%',
  'unreviewed first submission retains the original current initial grant, issuer and binding gate');
select is(private.attendance_v2_manual_initial_origin_live(null::private.attendance_v2_manual_initial_submissions,clock_timestamp()),false,
  'missing original receipt cannot supply a live initial authorization');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_initial_origin_live(private.attendance_v2_manual_initial_submissions,timestamptz)'::regprocedure)
    like '%attendance_v2_privilege_binding_is_current(s.binding_version,p_at)%attendance_v2_privilege_current_event(s.grant_version,p_at)%attendance_v2_privilege_current_event(g.basis_version,p_at)%attendance_v2_privilege_actor_is_current%',
  'exact live original grant, issuer and binding checks remain coupled');
select ok(pg_catalog.pg_get_functiondef('public.write_attendance_v2_manual_review_day(uuid,uuid,bigint,bigint,bigint,bigint,bigint,uuid,text,bigint,text)'::regprocedure)
    like '%attendance_v2_manual_initial_origin_live(s,pg_catalog.clock_timestamp())%decision_at:=%attendance_v2_manual_initial_origin_live(s,decision_at)%insert into private.attendance_v2_manual_initial_reviews%insert into public.audit_events%finish:=%attendance_v2_manual_initial_origin_live(s,pg_catalog.clock_timestamp())%raise check_violation%exception when integrity_constraint_violation%',
  'first-review mutation checks original live authorization before insert and after audit/readback, rolling back on expiry');
select ok(pg_catalog.pg_get_functiondef('private.attendance_v2_manual_review_binding_matches(private.attendance_v2_manual_initial_submissions,bigint,timestamptz)'::regprocedure)
    like '%s.binding_version=p_binding%not private.attendance_v2_privilege_binding_is_current(s.binding_version,p_at)%private.attendance_v2_manual_initial_reviewed(s)%private.attendance_v2_manual_binding_equivalent%',
  'the prior historic reviewed-source fallback still requires an inactive original and equivalent reviewer binding');
select is(private.attendance_v2_manual_reseal_in_progress(null::private.attendance_v2_manual_initial_submissions),
  false,'missing source is not evidence of a reopened month');
select is(public.read_attendance_v2_manual_revision('66026200-0000-4000-8000-000000000001',date '2026-06-30'),
  '{"status":"denied"}'::jsonb,'existing correction API is denied without a true actor');
select is(public.prepare_attendance_v2_month_reseal('66026200-0000-4000-8000-000000000001','66026200-0000-4000-8000-000000000002'),
  '{"status":"held"}'::jsonb,'no authenticated closer and no known case cannot create a reseal or audit effect');
select ok(not exists(select 1 from public.audit_events where action_type='attendance_v2.month_close.reseal_prepared'),
  'native boundary checks have manufactured no authenticated reseal intake evidence');
select * from finish();
rollback;
