begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select no_plan();

select is((select count(*) from private.attendance_v2_payroll_trial_grants),0::bigint,'no dedicated grants are seeded');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='private.attendance_v2_payroll_trial_grants'::regclass),
  'dedicated grant storage forces RLS');
select ok((select not prosecdef from pg_proc where oid='public.can_attendance_v2_payroll_trial(uuid,uuid)'::regprocedure),
  'public admission RPC uses invoker privileges');
select ok(has_function_privilege('authenticated','public.can_attendance_v2_payroll_trial(uuid,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.can_attendance_v2_payroll_trial(uuid,uuid)','EXECUTE')
  and not has_function_privilege('mcp_import','public.can_attendance_v2_payroll_trial(uuid,uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.can_attendance_v2_payroll_trial(uuid,uuid)','EXECUTE'),
  'no anonymous, MCP or service-role execution');
select ok((select not prosecdef from pg_proc where oid='public.list_attendance_v2_payroll_trial_targets()'::regprocedure)
  and has_function_privilege('authenticated','public.list_attendance_v2_payroll_trial_targets()','EXECUTE')
  and not has_function_privilege('anon','public.list_attendance_v2_payroll_trial_targets()','EXECUTE')
  and not has_function_privilege('mcp_import','public.list_attendance_v2_payroll_trial_targets()','EXECUTE')
  and not has_function_privilege('service_role','public.list_attendance_v2_payroll_trial_targets()','EXECUTE'),
  'target list is authenticated invoker only');
select ok(not has_table_privilege(
    'authenticated',
    'private.attendance_v2_payroll_trial_grants',
    'INSERT,UPDATE,DELETE,TRUNCATE'
  )
  and not has_column_privilege(
    'authenticated',
    'private.attendance_v2_close_heads',
    'head_version',
    'SELECT'
  )
  and not has_column_privilege(
    'authenticated',
    'private.attendance_v2_sealed_results',
    'result_version',
    'SELECT'
  )
  and not has_column_privilege(
    'authenticated',
    'private.attendance_v2_sealed_results',
    'confirmed_worked_seconds',
    'SELECT'
  )
  and not has_function_privilege(
    'authenticated',
    'private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)',
    'EXECUTE'
  ),
  'no grant writes, closing metadata, attendance result values or private reader access');
select ok(to_regprocedure('public.read_attendance_v2_payroll_trial_context(uuid,uuid,date)') is null
  and (select prorettype='boolean'::regtype and pronargs=2
       from pg_proc where oid='public.can_attendance_v2_payroll_trial(uuid,uuid)'::regprocedure),
  'no public month-specific receipt; exact office/staff returns a boolean only');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('a3040000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','trial-a@example.invalid','x',now(),now()),
 ('a3040000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','trial-b@example.invalid','x',now(),now());
insert into public.organizations(id,name) values
 ('a3040000-0000-4000-8000-000000000010','Synthetic payroll trial A'),
 ('a3040000-0000-4000-8000-000000000011','Synthetic payroll trial B');
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a3040000-0000-4000-8000-000000000020','a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000001','member'),
 ('a3040000-0000-4000-8000-000000000021','a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000002','owner');
insert into public.staffs(id,organization_id,user_id,name) values
 ('a3040000-0000-4000-8000-000000000030','a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000001','Synthetic subject A'),
 ('a3040000-0000-4000-8000-000000000031','a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000002','Synthetic subject B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
 ('trial-a','trial-a','a3040000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('trial-b','trial-b','a3040000-0000-4000-8000-000000000002',now(),now()+interval '1 hour');
insert into private.attendance_v2_office_controls(organization_id,mode) values
 ('a3040000-0000-4000-8000-000000000010','formal');
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id) values
 ('a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000002',
  'a3040000-0000-4000-8000-000000000021','a3040000-0000-4000-8000-000000000031');

-- No production writer. Test fixture creates just one finalized attendance receipt.
insert into private.attendance_v2_sealed_results(organization_id, staff_id, close_kind, period_start, period_end_exclusive,
  mode_version, input_revision, rule_revision, result_revision, source_revision, confirmed_worked_seconds)
select organization_id, 'a3040000-0000-4000-8000-000000000031', 'attendance', '2032-02-01', '2032-03-01',
  state_version, 'fixture-input', 'fixture-rule', 'fixture-result', 'fixture-source', 36000
from private.attendance_v2_office_controls;
insert into private.attendance_v2_close_heads(organization_id, staff_id, close_kind, period_start, period_end_exclusive,
  state, active_result_version)
select organization_id,staff_id,close_kind,period_start,period_end_exclusive,'finalized',result_version
from private.attendance_v2_sealed_results;

-- Use the public RPC directly as authenticated. CI revokes default
-- function EXECUTE, including on test-only pg_temp functions.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a3040000-0000-4000-8000-000000000002","role":"authenticated","session_id":"trial-b"}',true);
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
),'legacy owner + own explicit self-read does not authorize simulation');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb,
  'legacy owner and self grant do not populate the trial selector');
reset role;

insert into private.attendance_v2_payroll_trial_grants(organization_id,actor_id,membership_id,staff_id) values
 ('a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000001',
  'a3040000-0000-4000-8000-000000000020','a3040000-0000-4000-8000-000000000031');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a3040000-0000-4000-8000-000000000001","role":"authenticated","session_id":"trial-a"}',true);
select is(public.list_attendance_v2_payroll_trial_targets(),
  '{"actorId":"a3040000-0000-4000-8000-000000000001","targets":[{"organizationId":"a3040000-0000-4000-8000-000000000010","staffId":"a3040000-0000-4000-8000-000000000031","organizationLabel":"Synthetic payroll trial A","staffLabel":"Synthetic subject B"}]}'::jsonb,
  'exact permitted target and labels only, no own/other staff, external ids, source values or revisions');
select ok(public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'exact current browser grant gives the Boolean admission');
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000030'),
  'another staff in the same office is not granted');
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000011','a3040000-0000-4000-8000-000000000031'),
  'another organization is not granted');
select ok(public.read_attendance_v2_self_context('a3040000-0000-4000-8000-000000000010','current') is null,
  'a dedicated trial grant does not produce a self attendance grant');
select set_config('request.jwt.claims','{"sub":"a3040000-0000-4000-8000-000000000001","role":"authenticated","session_id":"trial-a","client_id":"synthetic-oauth"}',true);
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
),'browser-marked OAuth connection cannot admit trial');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'OAuth cannot discover any target');
select set_config('request.jwt.claims','{"sub":"a3040000-0000-4000-8000-000000000001","role":"authenticated","session_id":"missing"}',true);
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
),'inactive app session denied');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'inactive session cannot discover any target');
reset role;
select set_config('request.jwt.claims','{"sub":"a3040000-0000-4000-8000-000000000001","role":"authenticated","session_id":"trial-a"}',true);

update private.attendance_v2_payroll_trial_grants set revoked_at=now();
set local role authenticated;
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
),'revoked explicit grant denied');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'revoked grant is absent from the selector');
reset role;
update private.attendance_v2_payroll_trial_grants set revoked_at=null;
set local role authenticated;
select ok(public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'still-current explicit grant after fixture regrant only reports yes');
reset role;
update public.staffs set archived_at=now() where id='a3040000-0000-4000-8000-000000000031';
set local role authenticated;
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'archived target is denied independently of the actor');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'archived target is absent from the selector');
reset role;
update public.staffs set archived_at=null where id='a3040000-0000-4000-8000-000000000031';
update private.attendance_v2_office_controls set mode='normal-stop';
set local role authenticated;
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'normal stop does not allow a new trial');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'normal stop has no trial targets');
reset role;
update private.attendance_v2_office_controls set mode='emergency-stop';
set local role authenticated;
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'emergency stop denies every trial context');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'emergency stop has no trial targets');
reset role;
update private.attendance_v2_office_controls set mode='comparison';
set local role authenticated;
select ok(public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'comparison mode has exactly the same admitted boolean as formal');
select is(jsonb_array_length(public.list_attendance_v2_payroll_trial_targets()->'targets'),1,
  'comparison mode still allows selecting explicitly granted targets');

reset role;
update private.attendance_v2_office_controls set mode='formal';
set local role authenticated;
select ok(public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
), 'resumed formal has the same boolean without a formal-source receipt');
reset role;

delete from public.organization_members where id='a3040000-0000-4000-8000-000000000020';
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a3040000-0000-4000-8000-000000000022','a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000001','owner');
set local role authenticated;
select ok(not public.can_attendance_v2_payroll_trial(
  'a3040000-0000-4000-8000-000000000010','a3040000-0000-4000-8000-000000000031'
),'legacy role and membership rejoin do not revive revoked membership scope');
select is(public.list_attendance_v2_payroll_trial_targets()->'targets','[]'::jsonb, 'new membership does not restore old target labels');
reset role;

-- A bounded list must not silently make large rosters look complete.
insert into public.staffs(id,organization_id,name)
select ('a3040000-0000-4000-9000-' || lpad(i::text,12,'0'))::uuid,
       'a3040000-0000-4000-8000-000000000010', 'Synthetic large list'
from generate_series(1,201) i;
insert into private.attendance_v2_payroll_trial_grants(organization_id,actor_id,membership_id,staff_id)
select organization_id,'a3040000-0000-4000-8000-000000000001','a3040000-0000-4000-8000-000000000022',id
from public.staffs where name='Synthetic large list';
set local role authenticated;
select ok(public.list_attendance_v2_payroll_trial_targets() is null, 'more than 200 targets returns no partial roster');
reset role;

select * from finish();
rollback;
