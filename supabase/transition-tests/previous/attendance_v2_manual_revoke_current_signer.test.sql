-- #510 / #281 Q23,Q27. This clean DB suite covers ACL and missing authority;
-- the protected same-fixture actual-browser positive is kept separate.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(7);
select ok(not exists(
  select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'private.attendance_v2_manual_revoke_signer_proof(uuid,uuid,timestamptz,boolean)','EXECUTE')
    or pg_catalog.has_function_privilege(r.role_name,
      'private.record_attendance_v2_manual_grant_case(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bigint,date,date,text,uuid,text,text,timestamptz)','EXECUTE')),
  'neither new proof nor existing protected intake is a public role operation');
select ok(not exists(
  select 1 from (values('anon'),('service_role'),('mcp_import')) r(role_name)
  where pg_catalog.has_function_privilege(r.role_name,
    'public.confirm_attendance_v2_manual_grant_review(uuid,uuid,uuid,text)','EXECUTE')
    or pg_catalog.has_function_privilege(r.role_name,
      'public.apply_attendance_v2_manual_grant_decision(uuid,uuid,uuid,text)','EXECUTE')),
  'only authenticated browser can attempt existing independent confirm/apply');
select is(private.attendance_v2_manual_revoke_signer_proof(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',clock_timestamp(),false),
  null::jsonb,'missing completed employer proof is not a signer');
select is(private.attendance_v2_manual_revoke_signer_proof(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',clock_timestamp(),true),
  null::jsonb,'missing employer cannot produce a locked reviewer');
select is(private.attendance_v2_manual_revoke_signer_proof(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',null,false),
  null::jsonb,'missing clock cannot admit authority');
select is(private.attendance_v2_manual_initial_signer_proof(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000002',clock_timestamp()),
  null::jsonb,'initial issue still has its original separate proof');
select is(public.read_attendance_v2_manual_grant_decision(
  '51000000-0000-4000-8000-000000000001','51000000-0000-4000-8000-000000000003'),
  '{"status":"denied"}'::jsonb,'unknown browser or case is denied');
select * from finish();
rollback;
