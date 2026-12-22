begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(30);

select ok((select count(*)=2 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('private.attendance_v2_office_controls'::regclass,
                'private.attendance_v2_self_read_grants'::regclass)), 'both V2 tables enforce RLS');
select ok((select not prosecdef from pg_proc
  where oid='public.read_attendance_v2_self_context(uuid,text)'::regprocedure), 'RPC uses invoker privileges');
select ok(not has_function_privilege('anon','public.read_attendance_v2_self_context(uuid,text)','execute')
  and not has_function_privilege('mcp_import','public.read_attendance_v2_self_context(uuid,text)','execute')
  and not has_function_privilege('service_role','public.read_attendance_v2_self_context(uuid,text)','execute'),
  'anonymous, MCP and service sessions cannot execute the browser RPC');
select ok(has_function_privilege('authenticated','public.read_attendance_v2_self_context(uuid,text)','execute'),
  'authenticated role has the bounded RPC');
select ok(not has_table_privilege('authenticated','private.attendance_v2_office_controls','INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('authenticated','private.attendance_v2_self_read_grants','INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('service_role','private.attendance_v2_office_controls','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('service_role','private.attendance_v2_self_read_grants','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  'runtime roles cannot write V2 controls and service role gets no direct access');
select ok(not has_sequence_privilege('authenticated','private.attendance_v2_gate_version','USAGE,SELECT,UPDATE')
  and not has_sequence_privilege('service_role','private.attendance_v2_gate_version','USAGE,SELECT,UPDATE'),
  'runtime roles cannot inspect, allocate or reset the gate revision sequence');
select ok((select not seqcycle and seqcache=1 and seqmax=9007199254740991
  from pg_sequence where seqrelid='private.attendance_v2_gate_version'::regclass),
  'revision sequence cannot cycle and stays within exact JSON safe integers');
select ok(has_column_privilege('authenticated','private.attendance_v2_self_read_grants','staff_id','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_self_read_grants','membership_id','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_self_read_grants','revoked_at','SELECT'),
  'client role receives only columns needed for scoped context');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('a2850000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-self-a@example.invalid','x',now(),now()),
 ('a2850000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-self-b@example.invalid','x',now(),now());
insert into public.organizations(id,name) values
 ('a2850000-0000-4000-8000-000000000010','Synthetic A'),
 ('a2850000-0000-4000-8000-000000000011','Synthetic B');
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a2850000-0000-4000-8000-000000000020','a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001','member'),
 ('a2850000-0000-4000-8000-000000000021','a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000002','owner');
insert into public.staffs(id,organization_id,user_id,name) values
 ('a2850000-0000-4000-8000-000000000030','a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001','Synthetic own A'),
 ('a2850000-0000-4000-8000-000000000031','a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000002','Synthetic own B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
 ('v2-self-a','v2-self-a','a2850000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('v2-self-b','v2-self-b','a2850000-0000-4000-8000-000000000002',now(),now()+interval '1 hour');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2850000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-self-a"}',true);
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'new office without a control row is disabled');
reset role;
insert into private.attendance_v2_office_controls(organization_id) values ('a2850000-0000-4000-8000-000000000010');
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id) values
 ('a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001',
  'a2850000-0000-4000-8000-000000000020','a2850000-0000-4000-8000-000000000030');
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison') is null,
  'an explicit own grant does not enable a default-off office');
reset role;
select set_config('test.attendance_before_comparison',
  (select state_version::text from private.attendance_v2_office_controls),true);
update private.attendance_v2_office_controls set mode='comparison',state_version=1;
set local role authenticated;
select is(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison')->>'actorId',
  'a2850000-0000-4000-8000-000000000001','returns the current scoped actor only');
select is(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison')->>'staffId',
  'a2850000-0000-4000-8000-000000000030','returns the actor linked active staff only');
select cmp_ok((public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison')->>'modeVersion')::bigint,
  '>', current_setting('test.attendance_before_comparison')::bigint,
  'persisted current mode advances despite a supplied old epoch');
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'comparison cannot select the current projection');
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000011','comparison') is null,
  'inaccessible office filters out');
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','view-detail') is null,
  'invented projection filters out');
select set_config('request.jwt.claims','{"sub":"a2850000-0000-4000-8000-000000000002","role":"authenticated","session_id":"v2-self-b"}',true);
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison') is null,
  'legacy owner and own roster identity do not imply an explicit grant');
select set_config('request.jwt.claims','{"sub":"a2850000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-self-a","client_id":"synthetic-oauth"}',true);
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison') is null,
  'a browser-role JWT marked as OAuth is not admitted');
select set_config('request.jwt.claims','{"sub":"a2850000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-no-active-session"}',true);
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','comparison') is null,
  'a missing or inactive app session is not admitted');
reset role;

select set_config('request.jwt.claims','{"sub":"a2850000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-self-a"}',true);
update private.attendance_v2_office_controls set mode='normal-stop';
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'normal stop rejects current data projection');
select is(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','historical')->>'projection','historical',
  'normal stop returns narrowly historical admission context');
reset role;
update private.attendance_v2_office_controls set mode='emergency-stop';
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','historical') is null,
  'emergency stop rejects even historical projection');
reset role;
select set_config('test.attendance_prior_control',
  (select state_version::text from private.attendance_v2_office_controls),true);
delete from private.attendance_v2_office_controls;
insert into private.attendance_v2_office_controls(organization_id,mode,state_version)
  values ('a2850000-0000-4000-8000-000000000010','formal',current_setting('test.attendance_prior_control')::bigint);
select cmp_ok((select state_version from private.attendance_v2_office_controls),
  '>', current_setting('test.attendance_prior_control')::bigint,
  'recreated control does not reuse even a supplied old epoch');
select set_config('test.attendance_prior_grant',
  (select grant_version::text from private.attendance_v2_self_read_grants),true);
delete from private.attendance_v2_self_read_grants;
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id,grant_version)
  values ('a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001',
    'a2850000-0000-4000-8000-000000000020','a2850000-0000-4000-8000-000000000030',
    current_setting('test.attendance_prior_grant')::bigint);
select cmp_ok((select grant_version from private.attendance_v2_self_read_grants),
  '>', current_setting('test.attendance_prior_grant')::bigint,
  'recreated grant in the same membership does not reuse a supplied old epoch');
update public.staffs set archived_at=now() where id='a2850000-0000-4000-8000-000000000030';
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'archived staff is not admitted even with previous grant');
reset role;
update public.staffs set archived_at=null where id='a2850000-0000-4000-8000-000000000030';
update private.attendance_v2_self_read_grants set revoked_at=now(),grant_version=1;
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'revoked explicit grant filters out');
reset role;
update private.attendance_v2_self_read_grants set revoked_at=null,grant_version=1;
select set_config('test.attendance_removed_grant',
  (select grant_version::text from private.attendance_v2_self_read_grants),true);
delete from public.organization_members where id='a2850000-0000-4000-8000-000000000020';
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a2850000-0000-4000-8000-000000000022','a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001','member');
set local role authenticated;
select ok(public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current') is null,
  'new membership does not revive the removed membership grant');
select is((select count(*) from private.attendance_v2_office_controls),0::bigint,
  'control rows cannot be read by an actor with no current explicit grant');
reset role;
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id,grant_version)
  values ('a2850000-0000-4000-8000-000000000010','a2850000-0000-4000-8000-000000000001',
    'a2850000-0000-4000-8000-000000000022','a2850000-0000-4000-8000-000000000030',
    current_setting('test.attendance_removed_grant')::bigint);
set local role authenticated;
select cmp_ok((public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current')->>'grantVersion')::bigint,
  '>', current_setting('test.attendance_removed_grant')::bigint,
  'new explicit re-grant after rejoining is distinguishable from the old membership');
select cmp_ok((public.read_attendance_v2_self_context('a2850000-0000-4000-8000-000000000010','current')->>'modeVersion')::bigint,
  '<>', current_setting('test.attendance_prior_control')::bigint,
  'old snapshots cannot match the recreated formal control epoch');
reset role;
select * from finish();
rollback;
