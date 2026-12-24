-- #510 later ordinary initial-submit use-grant, no impersonated positive.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'private.attendance_v2_manual_issue_current_signer(uuid,uuid,timestamptz,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege(r.role_name,
      'private.record_attendance_v2_manual_grant_case(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bigint,date,date,text,uuid,text,text,timestamptz)','EXECUTE')),
  'new signer proof and protected grant source remain nonruntime');
select is(private.attendance_v2_manual_issue_current_signer(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',clock_timestamp(),true),
  null::jsonb,'unknown employer cannot produce a scoped grant signer');
select is(private.attendance_v2_manual_issue_current_signer(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',null,false),
  null::jsonb,'missing clock denies proof');
select is(public.read_attendance_v2_manual_grant_decision(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000003'),
  '{"status":"denied"}'::jsonb,'unknown case not disclosed');
select ok(private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','own')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','other')
  and not private.attendance_v2_privilege_use_kind('attendance-submit-own-initial','office'),
  'new issue retains own-only operation');
select * from finish();
rollback;
