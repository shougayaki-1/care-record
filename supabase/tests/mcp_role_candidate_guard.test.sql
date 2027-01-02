begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(14);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at)
values ('86310000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','synthetic-owner@example.invalid','x',now(),now()),
 ('86310000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','synthetic-member@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('86310000-0000-4000-8000-000000000003','Synthetic');
insert into public.organization_members(id,organization_id,user_id,role)
values ('86310000-0000-4000-8000-000000000004','86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000001','owner'),
 ('86310000-0000-4000-8000-000000000005','86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','member');
insert into public.organization_roles(id,organization_id,name,permissions)
values ('86310000-0000-4000-8000-000000000006','86310000-0000-4000-8000-000000000003','Synthetic ordinary','{"records":{"view":"assigned"}}'),
 ('86310000-0000-4000-8000-000000000007','86310000-0000-4000-8000-000000000003','Synthetic ordinary two','{"shifts":{"view":"assigned"}}'),
 ('86310000-0000-4000-8000-000000000008','86310000-0000-4000-8000-000000000003','Synthetic dangerous','{"management":{"accounts":true}}');
insert into public.organization_member_roles(organization_id,user_id,role_id) values
 ('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000006');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values ('synthetic-owner-role-candidate','synthetic-owner-role-candidate','86310000-0000-4000-8000-000000000001',now(),now()+interval '1 hour');
select set_config('request.jwt.claims','{"sub":"86310000-0000-4000-8000-000000000001","role":"authenticated","session_id":"synthetic-owner-role-candidate"}',true);
select ok(has_function_privilege('authenticated','public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[])','execute'),'authenticated Web can call guarded function');
select ok(not has_function_privilege('mcp_import','public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[])','execute') and not has_function_privilege('anon','public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[])','execute') and not has_function_privilege('service_role','public.apply_account_role_candidate(uuid,uuid,uuid,uuid[],uuid[])','execute'),'MCP, anon and service role cannot execute');
select lives_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000005',array['86310000-0000-4000-8000-000000000006']::uuid[],array['86310000-0000-4000-8000-000000000006','86310000-0000-4000-8000-000000000007']::uuid[])$$,'current exact ordinary role set can be explicitly updated');
select is((select count(*) from public.organization_member_roles where organization_id='86310000-0000-4000-8000-000000000003' and user_id='86310000-0000-4000-8000-000000000002'),2::bigint,'existing official replacement saved intended roles');
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000005',array['86310000-0000-4000-8000-000000000006']::uuid[],'{}'::uuid[])$$,'22023','role_candidate_changed','stale replacement denied');
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000099',array['86310000-0000-4000-8000-000000000006','86310000-0000-4000-8000-000000000007']::uuid[],'{}'::uuid[])$$,'22023','role_candidate_changed','membership replacement denied');
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000005',array['86310000-0000-4000-8000-000000000006','86310000-0000-4000-8000-000000000007']::uuid[],array['86310000-0000-4000-8000-000000000008']::uuid[])$$,'22023','invalid_role_candidate','dangerous role denied even for owner');
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000001','86310000-0000-4000-8000-000000000004','{}'::uuid[],'{}'::uuid[])$$,'22023','invalid_role_candidate','self assignment candidate denied');
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000099','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000005','{}'::uuid[],'{}'::uuid[])$$,'42501','permission_denied','other organization denied');
select set_config('request.jwt.claims','{"sub":"86310000-0000-4000-8000-000000000001","role":"mcp_import","session_id":"synthetic-owner-role-candidate"}',true);
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000002','86310000-0000-4000-8000-000000000005','{}'::uuid[],'{}'::uuid[])$$,'42501','permission_denied','even owner MCP JWT cannot execute candidate save');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values ('synthetic-member-role-candidate','synthetic-member-role-candidate','86310000-0000-4000-8000-000000000002',now(),now()+interval '1 hour');
select set_config('request.jwt.claims','{"sub":"86310000-0000-4000-8000-000000000002","role":"authenticated","session_id":"synthetic-member-role-candidate"}',true);
select throws_ok($$select public.apply_account_role_candidate('86310000-0000-4000-8000-000000000003','86310000-0000-4000-8000-000000000001','86310000-0000-4000-8000-000000000004','{}'::uuid[],'{}'::uuid[])$$,'42501','permission_denied','ordinary member without account management cannot save');
select is((select count(*) from public.organization_member_roles where organization_id='86310000-0000-4000-8000-000000000003' and user_id='86310000-0000-4000-8000-000000000002'),2::bigint,'rejected candidates preserve current assignment');
select is((select count(*) from public.audit_events where organization_id='86310000-0000-4000-8000-000000000003' and action_type='account.roles_update'),1::bigint,'only the successful candidate commits one roles update audit');
select ok(exists(select 1 from public.audit_events where organization_id='86310000-0000-4000-8000-000000000003'
  and actor_id='86310000-0000-4000-8000-000000000001' and session_id='synthetic-owner-role-candidate'
  and action_type='account.roles_update' and resource_type='account' and resource_id='86310000-0000-4000-8000-000000000002'
  and outcome='success' and details='{"roleIds":["86310000-0000-4000-8000-000000000006","86310000-0000-4000-8000-000000000007"]}'::jsonb
  and event_hash is not null),'existing audit event binds exact actor, session, target and committed role IDs');
select * from finish();
rollback;
