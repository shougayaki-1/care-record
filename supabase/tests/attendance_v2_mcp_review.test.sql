begin;
-- The real provider may be absent on this branch. This test exercises
-- membership, consent, OAuth and append-only receipts with no private data.
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('17200000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp172@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('17200000-0000-4000-8000-000000000002','Synthetic');
insert into public.organization_members(organization_id,user_id,role) values ('17200000-0000-4000-8000-000000000002','17200000-0000-4000-8000-000000000001','owner');
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method) values ('17200000-0000-4000-8000-000000000003','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values ('17200000-0000-4000-8000-000000000004','17200000-0000-4000-8000-000000000001','17200000-0000-4000-8000-000000000003','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at) select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='17200000-0000-4000-8000-000000000004';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values ('17200000-0000-4000-8000-000000000005','17200000-0000-4000-8000-000000000001','17200000-0000-4000-8000-000000000003',now());
select '17200000-0000-4000-8000-000000000002' as office,'17200000-0000-4000-8000-000000000001' as operator \gset
insert into public.profiles(id,name,last_organization_id) values(:'operator','Synthetic',:'office') on conflict(id) do update set last_organization_id=excluded.last_organization_id;
select plan(18);
select ok((select count(*)=3 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in
 ('private.attendance_v2_mcp_permits'::regclass,'private.attendance_v2_mcp_stops'::regclass,
 'private.attendance_v2_mcp_confirmations'::regclass)),'all decision data is behind forced RLS');
select ok(not exists(select from (values('anon'),('authenticated'),('mcp_import'),('service_role')) r(n)
 cross join (values('private.attendance_v2_mcp_permits'),('private.attendance_v2_mcp_confirmations'),
 ('private.attendance_v2_mcp_stops')) d(t)
 where has_table_privilege(n,t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no direct access');
select ok(not exists(select from (values('anon'),('authenticated'),('mcp_import'),('service_role')) r(n)
 where has_function_privilege(n,'public.attendance_connector_choices(uuid,uuid,text)','execute')<>(n='authenticated')
 or has_function_privilege(n,'public.read_mcp_attendance_review(uuid,text,uuid)','execute')<>(n='mcp_import')),
 'separate user and connector channels');
insert into private.attendance_v2_office_controls(organization_id,mode) values(:'office','formal');
select 'own-payroll' as action,1 as grant_version,gen_random_uuid() as release_id \gset
set local role mcp_import;
select set_config('request.jwt.claims','{"sub":"17200000-0000-4000-8000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"17200000-0000-4000-8000-000000000003","session_id":"17200000-0000-4000-8000-000000000005"}',true) as fixture_claims \gset
reset role;
select gen_random_uuid() as permit_id \gset
insert into private.attendance_v2_mcp_permits
(permit_id,organization_id,actor_id,membership_id,membership_role,client_id,session_id,consent_at,purpose,resource_id,
 mode_version,grant_version,actor_consent_id,authority_id,approved_by,expires_at)
select :'permit_id',m.organization_id,m.user_id,m.id,m.role::text,c.client_id,
 '17200000-0000-4000-8000-000000000005',c.granted_at,:'action',:'release_id',o.state_version,:'grant_version',
 gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),clock_timestamp()+interval '10 minutes'
from public.organization_members m join auth.oauth_consents c on c.user_id=m.user_id
join private.attendance_v2_office_controls o on o.organization_id=m.organization_id
where (m.user_id,m.organization_id)=(:'operator',:'office');
set local role mcp_import;
select is(public.read_mcp_attendance_review(:'office',:'action',:'release_id'),null::jsonb,'cannot use invitation without consent');
reset role;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values('connector-owner','connector-owner',:'operator',now(),now()+interval '1 hour') on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'operator','role','authenticated','session_id','connector-owner')::text,true) as fixture_claims \gset
select is(public.attendance_connector_choices(:'office',null,'list')->0->'confirmed','false'::jsonb,'independent consent defaults off');
select is(public.attendance_connector_choices(gen_random_uuid(),:'permit_id','confirm'),null::jsonb,'office is bound');
select is(public.attendance_connector_choices(:'office',:'permit_id','confirm'),'{"state":"confirmed"}'::jsonb,'owner opts in');
select is(public.attendance_connector_choices(:'office',:'permit_id','confirm'),null::jsonb,'no second decision on retry');
set local role mcp_import;
select set_config('request.jwt.claims','{"sub":"17200000-0000-4000-8000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"17200000-0000-4000-8000-000000000003","session_id":"17200000-0000-4000-8000-000000000005"}',true) as fixture_claims \gset
select is(public.read_mcp_attendance_review(:'office',:'action',:'release_id'),null::jsonb,'no publication or provider');
reset role;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values('connector-owner','connector-owner',:'operator',now(),now()+interval '1 hour') on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'operator','role','authenticated','session_id','connector-owner')::text,true) as fixture_claims \gset
reset role;
insert into private.attendance_office_settings(organization_id,enabled,manual_approval,recorded_by)
 values(:'office',false,true,:'operator');
set local role authenticated;
select is(public.attendance_connector_choices(:'office',null,'list')#>>'{0,stopOnly}','true',
  'stopped office keeps the confirmed consent visible for withdrawal only');
select is(public.attendance_connector_choices(:'office',:'permit_id','confirm'),null::jsonb,'stopped office cannot confirm a permit');
select is(public.attendance_connector_choices(:'office',:'permit_id','stop'),'{"state":"stopped"}'::jsonb,'person stops permission');
select is(public.attendance_connector_choices(:'office',:'permit_id','confirm'),null::jsonb,'cannot revive stopped permission');
reset role;
select throws_ok('update private.attendance_v2_mcp_confirmations set confirmed_at=now()','55000',
 'attendance privilege evidence is append-only','consent is immutable');
select is((select count(*) from public.audit_events where action_type='attendance_v2.connector.confirm'
 and resource_id=:'permit_id'),1::bigint,'one audited confirmation');
select is((select count(*) from public.audit_events where action_type='attendance_v2.connector.read'
 and actor_id=:'operator' and outcome='failure'),2::bigint,'both denials are recorded');
select ok((select bool_and(private.attendance_v2_connector_read(
  jsonb_populate_record(null::private.attendance_v2_mcp_permits,
    jsonb_build_object('purpose',purpose,'organization_id',gen_random_uuid(),
      'actor_id',gen_random_uuid(),'resource_id',gen_random_uuid(),'mode_version',1,'grant_version',1))) is null)
  from unnest(array['own-payroll','rate-proposal','aggregate','leave-plan','shift-alternative','unknown']) purpose),
  'no provider or matching approved source returns no data for any purpose');
select ok(not exists (select from unnest(array['anon','authenticated','mcp_import','service_role']) r
  where has_function_privilege(r,'private.attendance_v2_connector_read(private.attendance_v2_mcp_permits)','EXECUTE')),
  'no direct application access to optional provider dispatch');
select * from finish();
rollback;
