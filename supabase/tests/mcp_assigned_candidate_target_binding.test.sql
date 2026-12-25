-- Synthetic assertions for disposable migration CI; no real connection.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(12);

select ok(
  p.prosecdef = false
    and not has_function_privilege('anon', p.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not has_function_privilege('service_role', p.oid, 'EXECUTE')
    and not has_function_privilege('mcp_import', p.oid, 'EXECUTE')
    and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'new helper is private, security invoker and unreachable from exposed roles'
) from pg_catalog.pg_proc p
where p.oid = to_regprocedure('private.check_mcp_assigned_candidate_target(uuid,uuid,uuid,uuid,uuid,uuid,bytea)');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('31410000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp314@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('31410000-0000-0000-0000-000000000002','Synthetic organization');
insert into public.organization_members(organization_id,user_id,role)
  values ('31410000-0000-0000-0000-000000000002','31410000-0000-0000-0000-000000000001','member');
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
  values ('31410000-0000-0000-0000-000000000003','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes)
  values ('31410000-0000-0000-0000-000000000004','31410000-0000-0000-0000-000000000001','31410000-0000-0000-0000-000000000003','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
  select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='31410000-0000-0000-0000-000000000004';
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
  values ('31410000-0000-0000-0000-000000000005','31410000-0000-0000-0000-000000000001','31410000-0000-0000-0000-000000000003',now());
insert into public.organization_roles(id,organization_id,name,permissions) values
('31410000-0000-0000-0000-000000000006','31410000-0000-0000-0000-000000000002','Synthetic assigned','{"records":{"create":"assigned"},"shifts":{"view":"assigned"}}');
insert into public.organization_member_roles(organization_id,user_id,role_id)
  values ('31410000-0000-0000-0000-000000000002','31410000-0000-0000-0000-000000000001','31410000-0000-0000-0000-000000000006');
insert into public.clients(id,organization_id,name) values
  ('31410000-0000-0000-0000-000000000007','31410000-0000-0000-0000-000000000002','Synthetic client'),
  ('31410000-0000-0000-0000-000000000010','31410000-0000-0000-0000-000000000002','Other synthetic client');
insert into public.staffs(id,organization_id,user_id,name)
  values ('31410000-0000-0000-0000-000000000008','31410000-0000-0000-0000-000000000002','31410000-0000-0000-0000-000000000001','Synthetic staff');
insert into public.assignments(client_id,staff_id)
  values ('31410000-0000-0000-0000-000000000007','31410000-0000-0000-0000-000000000008');
insert into public.shifts(id,organization_id,client_id,start_at,end_at,status) values
('31410000-0000-0000-0000-000000000009','31410000-0000-0000-0000-000000000002','31410000-0000-0000-0000-000000000007','2026-12-21 01:00+00','2026-12-21 03:00+00','published');
insert into private.mcp_import_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at)
  values ('31410000-0000-0000-0000-000000000002',true,'{}','31410000-0000-0000-0000-000000000001',now());
insert into private.mcp_shift_read_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at)
  values ('31410000-0000-0000-0000-000000000002',true,'{}','31410000-0000-0000-0000-000000000001',now());

-- The test harness is the migration owner. Do not grant the private
-- function to the synthetic client role to exercise its positive control.
create function pg_temp.bound_matches(
  p_org uuid default '31410000-0000-0000-0000-000000000002',
  p_client uuid default '31410000-0000-0000-0000-000000000007',
  p_actor uuid default '31410000-0000-0000-0000-000000000001',
  p_oauth_client uuid default '31410000-0000-0000-0000-000000000003',
  p_oauth_session uuid default '31410000-0000-0000-0000-000000000005'
) returns boolean language sql volatile as $$
  select private.check_mcp_assigned_candidate_target(
    p_org, p_client, '31410000-0000-0000-0000-000000000009', p_actor, p_oauth_client, p_oauth_session,
    decode(current_setting('test.mcp314_bound_snapshot'), 'hex')
  )
$$;
select set_config('test.mcp314_bound_snapshot',encode(private.mcp_shift_change_snapshot(
  '31410000-0000-0000-0000-000000000002','31410000-0000-0000-0000-000000000009'),'hex'),true);
select set_config('request.jwt.claims','{"sub":"31410000-0000-0000-0000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"31410000-0000-0000-0000-000000000003","session_id":"31410000-0000-0000-0000-000000000005"}',true);

select is(pg_temp.bound_matches(),true,'valid trusted binding matches current assigned scope for evidence only');
select is(pg_temp.bound_matches(p_org := '31410000-0000-0000-0000-000000000099'),false,'same shift outside bound organization is unavailable');
select is(pg_temp.bound_matches(p_client := '31410000-0000-0000-0000-000000000010'),false,'another client is not accepted');
select ok(not pg_temp.bound_matches(p_actor := '31410000-0000-0000-0000-000000000099')
  and not pg_temp.bound_matches(p_oauth_client := '31410000-0000-0000-0000-000000000099')
  and not pg_temp.bound_matches(p_oauth_session := '31410000-0000-0000-0000-000000000099'),
  'all three verified identity fields must match the binding');
select throws_ok(
  $$select public.submit_mcp_candidate('31410000-0000-0000-0000-000000000002','','{"meta":{},"values":{},"warnings":[],"confidence":"low"}')$$,
  '42501','mcp_import_unavailable','legacy submission still rejects assigned even with a matching target'
);

savepoint assigned_revoke;
update public.assignments set client_id='31410000-0000-0000-0000-000000000010'
  where client_id='31410000-0000-0000-0000-000000000007' and staff_id='31410000-0000-0000-0000-000000000008';
select is(pg_temp.bound_matches(),false,'old target requires the current client assignment');
rollback to savepoint assigned_revoke;

savepoint role_revoke;
update public.organization_roles set permissions='{"records":{"create":"none"},"shifts":{"view":"assigned"}}'
  where id='31410000-0000-0000-0000-000000000006';
select is(pg_temp.bound_matches(),false,'shift visibility alone does not prove record create permission');
rollback to savepoint role_revoke;

savepoint shift_change;
insert into public.shift_staffs(shift_id,staff_id)
  values ('31410000-0000-0000-0000-000000000009','31410000-0000-0000-0000-000000000008');
select is(pg_temp.bound_matches(),false,'child assignment changes invalidate the shift binding');
rollback to savepoint shift_change;

savepoint setting_stop;
update private.mcp_import_controls set enabled=false where organization_id='31410000-0000-0000-0000-000000000002';
select is(pg_temp.bound_matches(),false,'disabled submission stays unavailable');
rollback to savepoint setting_stop;

update auth.oauth_consents set revoked_at=now() where id='31410000-0000-0000-0000-000000000004';
select is(pg_temp.bound_matches(),false,'revoked OAuth fails the current check');
select is((select count(*) from public.ai_import_candidates where organization_id='31410000-0000-0000-0000-000000000002'),
  0::bigint,'the evidence procedure and denied legacy call make no candidate writes');
select * from finish();
rollback;
