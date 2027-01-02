begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(12);
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('85210000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp852@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('85210000-0000-0000-0000-000000000002','Synthetic');
insert into public.organization_members(organization_id,user_id,role) values ('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000001','owner');
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method) values ('85210000-0000-0000-0000-000000000003','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values ('85210000-0000-0000-0000-000000000004','85210000-0000-0000-0000-000000000001','85210000-0000-0000-0000-000000000003','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at) select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='85210000-0000-0000-0000-000000000004';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values ('85210000-0000-0000-0000-000000000005','85210000-0000-0000-0000-000000000001','85210000-0000-0000-0000-000000000003',now());
insert into public.clients(id,organization_id,name) values ('85210000-0000-0000-0000-000000000006','85210000-0000-0000-0000-000000000002','Synthetic client');
insert into public.clients(id,organization_id,name) values ('85210000-0000-0000-0000-000000000009','85210000-0000-0000-0000-000000000002','Synthetic client');
insert into public.organizations(id,name) values ('85210000-0000-0000-0000-000000000099','Other synthetic organization');
insert into public.clients(id,organization_id,name) values ('85210000-0000-0000-0000-000000000098','85210000-0000-0000-0000-000000000099','Synthetic client');
insert into public.staffs(id,organization_id,name) values ('85210000-0000-0000-0000-000000000010','85210000-0000-0000-0000-000000000002','Synthetic staff');


insert into public.form_templates(client_id,schema) values
('85210000-0000-0000-0000-000000000006','[{"id":"note","label":"Synthetic","type":"text","required":true}]'),
('85210000-0000-0000-0000-000000000009','[]');
insert into public.clients(id,organization_id,name) values ('85210000-0000-0000-0000-000000000011','85210000-0000-0000-0000-000000000002','Default fixture');
select ok(has_function_privilege('mcp_import','public.get_mcp_record_form(uuid,uuid)','execute'),'MCP role alone may call narrow read');
select ok(not has_function_privilege('anon','public.get_mcp_record_form(uuid,uuid)','execute'),'anonymous role denied');
select ok(not has_function_privilege('authenticated','public.get_mcp_record_form(uuid,uuid)','execute'),'browser role cannot call MCP-specific RPC');
set local role mcp_import;
select set_config('request.jwt.claims','{"sub":"85210000-0000-0000-0000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"85210000-0000-0000-0000-000000000003","session_id":"85210000-0000-0000-0000-000000000005"}',true);
select throws_ok($$select public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000006')$$,'42501','mcp_record_read_unavailable','external record read consent default off');
reset role;
insert into private.mcp_record_read_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at) values ('85210000-0000-0000-0000-000000000002',true,'{}','85210000-0000-0000-0000-000000000001',now());
set local role mcp_import;
select is(public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000006')->'schema'->0->>'id','note','selected client schema');
select is(public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000009')->'schema','[]'::jsonb,'explicit empty form preserved');
select is(public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000011')->'schema','null'::jsonb,'only missing definition uses default');
select throws_ok($$select public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000098')$$,'42501','mcp_record_form_unavailable','cross-tenant client denied');
reset role;
update public.organization_members set role='member' where organization_id='85210000-0000-0000-0000-000000000002' and user_id='85210000-0000-0000-0000-000000000001';
insert into public.organization_roles(id,organization_id,name,permissions) values ('85210000-0000-0000-0000-000000000012','85210000-0000-0000-0000-000000000002','Synthetic assigned','{"records":{"view":"all","create":"assigned"}}');
insert into public.organization_member_roles(organization_id,user_id,role_id) values ('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000001','85210000-0000-0000-0000-000000000012');
set local role mcp_import;
select throws_ok($$select public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000006')$$,'42501','mcp_record_form_unavailable','unassigned creator denied');
reset role;
insert into public.assignments(client_id,helper_id) values ('85210000-0000-0000-0000-000000000006','85210000-0000-0000-0000-000000000001');
set local role mcp_import;
select is(public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000006')->'schema'->0->>'id','note','assigned creator permitted');
reset role;
update public.organization_roles set permissions='{"records":{"view":"all","create":"none"}}' where id='85210000-0000-0000-0000-000000000012';
set local role mcp_import;
select throws_ok($$select public.get_mcp_record_form('85210000-0000-0000-0000-000000000002','85210000-0000-0000-0000-000000000006')$$,'42501','mcp_record_form_unavailable','reader without create scope denied');
reset role;
select is((select count(*) from public.reports where client_id in ('85210000-0000-0000-0000-000000000006','85210000-0000-0000-0000-000000000009','85210000-0000-0000-0000-000000000011')),0::bigint,'read creates no records');
select * from finish();
rollback;
