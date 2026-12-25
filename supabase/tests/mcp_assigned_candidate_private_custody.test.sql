-- Disposable native test only, no new public RPC or runtime EXECUTE.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions, pg_temp;
select plan(37);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('31470000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp3147@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('31470000-0000-0000-0000-000000000002','Synthetic organization');
insert into public.organization_members(organization_id,user_id,role)
  values ('31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000001','member');
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
  values ('31470000-0000-0000-0000-000000000003','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes)
  values ('31470000-0000-0000-0000-000000000004','31470000-0000-0000-0000-000000000001','31470000-0000-0000-0000-000000000003','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
  select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='31470000-0000-0000-0000-000000000004';
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
  values ('31470000-0000-0000-0000-000000000005','31470000-0000-0000-0000-000000000001','31470000-0000-0000-0000-000000000003',now());
insert into public.organization_roles(id,organization_id,name,permissions) values
('31470000-0000-0000-0000-000000000006','31470000-0000-0000-0000-000000000002','Synthetic assigned','{"records":{"create":"assigned"},"shifts":{"view":"assigned"}}');
insert into public.organization_member_roles(organization_id,user_id,role_id)
  values ('31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000001','31470000-0000-0000-0000-000000000006');
insert into public.clients(id,organization_id,name) values
  ('31470000-0000-0000-0000-000000000007','31470000-0000-0000-0000-000000000002','Synthetic client'),
  ('31470000-0000-0000-0000-000000000010','31470000-0000-0000-0000-000000000002','Other synthetic client');
insert into public.staffs(id,organization_id,user_id,name)
  values ('31470000-0000-0000-0000-000000000008','31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000001','Synthetic staff');
insert into public.assignments(client_id,staff_id)
  values ('31470000-0000-0000-0000-000000000007','31470000-0000-0000-0000-000000000008');
insert into public.shifts(id,organization_id,client_id,start_at,end_at,status) values
('31470000-0000-0000-0000-000000000009','31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000007','2026-12-21 01:00+00','2026-12-21 03:00+00','published');
insert into private.mcp_import_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at)
  values ('31470000-0000-0000-0000-000000000002',true,'{}','31470000-0000-0000-0000-000000000001',now());
insert into private.mcp_shift_read_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at)
  values ('31470000-0000-0000-0000-000000000002',true,'{}','31470000-0000-0000-0000-000000000001',now());


insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('31470000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000000','authenticated','authenticated','review3147@example.invalid','x',now(),now());
insert into public.organization_members(organization_id,user_id,role) values
('31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000011','owner');
insert into public.staffs(id,organization_id,user_id,name) values
('31470000-0000-0000-0000-000000000012','31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000011','Independent reviewer');
insert into public.profiles(id,name,last_organization_id) values
('31470000-0000-0000-0000-000000000001','Synthetic submitter','31470000-0000-0000-0000-000000000002'),
('31470000-0000-0000-0000-000000000011','Synthetic reviewer','31470000-0000-0000-0000-000000000002')
on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
('mcp3147-own-browser','mcp3147-own-browser','31470000-0000-0000-0000-000000000001',now(),now()+interval '1 hour'),
('mcp3147-review-browser','mcp3147-review-browser','31470000-0000-0000-0000-000000000011',now(),now()+interval '1 hour');
create function pg_temp.payload() returns jsonb language sql immutable as $$
 select '{"meta":{"date":"2026-12-21","start_at":"10:00","end_at":"12:00","client_name":"Synthetic client"},"values":{},"warnings":[],"confidence":"low"}'::jsonb
$$;
create function pg_temp.jwt_mcp() returns text language sql volatile as $$
 select set_config('request.jwt.claims','{"sub":"31470000-0000-0000-0000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"31470000-0000-0000-0000-000000000003","session_id":"31470000-0000-0000-0000-000000000005"}',true)
$$;
create function pg_temp.jwt_web(p_review boolean) returns text language sql volatile as $$
 select set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',case when p_review then '31470000-0000-0000-0000-000000000011' else '31470000-0000-0000-0000-000000000001' end,'session_id',case when p_review then 'mcp3147-review-browser' else 'mcp3147-own-browser' end)::text,true)
$$;
create function pg_temp.prepare(p jsonb default pg_temp.payload(),p_ref uuid default '31470000-0000-0000-0000-000000000021')
returns uuid language sql volatile as $$
 select private.prepare_mcp_assigned_candidate('31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000007','31470000-0000-0000-0000-000000000009',
 private.mcp_shift_change_snapshot('31470000-0000-0000-0000-000000000002','31470000-0000-0000-0000-000000000009'),
 p_ref,decode(repeat('ab',32),'hex'),p,'31470000-0000-0000-0000-000000000022',clock_timestamp()+interval '20 minutes')
$$;
create function pg_temp.confirm(p_pin bytea default decode(repeat('ab',32),'hex')) returns boolean language sql volatile as $$
 select private.confirm_mcp_assigned_candidate_intent('31470000-0000-0000-0000-000000000002',current_setting('test.mcp3147_intent')::uuid,
 p_pin,private.mcp_assigned_candidate_payload_pin(pg_temp.payload()),'31470000-0000-0000-0000-000000000023')
$$;
create function pg_temp.send(p jsonb default pg_temp.payload(),p_request uuid default '31470000-0000-0000-0000-000000000024') returns uuid language sql volatile as $$
 select private.submit_mcp_assigned_candidate_bound('31470000-0000-0000-0000-000000000002',current_setting('test.mcp3147_intent')::uuid,p,p_request)
$$;
create function pg_temp.review(p_pin bytea default decode(repeat('ab',32),'hex')) returns boolean language sql volatile as $$
 select private.review_mcp_assigned_candidate_bound('31470000-0000-0000-0000-000000000002',current_setting('test.mcp3147_intent')::uuid,p_pin,
 private.mcp_assigned_candidate_payload_pin(pg_temp.payload()),'31470000-0000-0000-0000-000000000025','confirmed-candidate')
$$;
select is((select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname in
 ('mcp_assigned_candidate_controls','mcp_assigned_candidate_intents','mcp_assigned_candidate_confirmations','mcp_assigned_candidate_submissions','mcp_assigned_candidate_reviews','mcp_assigned_candidate_withdrawals') and c.relrowsecurity and c.relforcerowsecurity),6::bigint,'all private ledgers force RLS');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join(values('anon'),('authenticated'),('service_role'),('mcp_import')) x(r)
 where n.nspname='private' and (p.proname like 'mcp_assigned_candidate_%' or p.proname like '%mcp_assigned_candidate%bound' or p.proname in ('prepare_mcp_assigned_candidate','confirm_mcp_assigned_candidate_intent'))
 and has_function_privilege(x.r,p.oid,'EXECUTE')),'no runtime can execute private new functions');
select ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join(values('anon'),('authenticated'),('service_role'),('mcp_import')) x(r)
 where n.nspname='private' and c.relkind='r' and c.relname like 'mcp_assigned_candidate_%'
 and has_table_privilege(x.r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no runtime direct table access');
select ok(not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join lateral aclexplode(p.proacl) a
 where n.nspname='private' and (p.proname like 'mcp_assigned_candidate_%' or p.proname like '%mcp_assigned_candidate%bound' or p.proname in ('prepare_mcp_assigned_candidate','confirm_mcp_assigned_candidate_intent'))
 and (p.prosecdef or (a.grantee=0 and a.privilege_type='EXECUTE'))),'no public execute or definer in private custody');
select ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join lateral aclexplode(c.relacl) a
 where n.nspname='private' and c.relname like 'mcp_assigned_candidate_%' and a.grantee=0),'no PUBLIC direct table or sequence grants');
select pg_temp.jwt_mcp();
select is(pg_temp.prepare(),null::uuid,'default OFF: no protected control event, no intent');
select throws_ok($$select public.submit_mcp_candidate('31470000-0000-0000-0000-000000000002','','{"meta":{},"values":{},"warnings":[],"confidence":"low"}')$$,'42501','mcp_import_unavailable','legacy assigned denial is unchanged');
insert into private.mcp_assigned_candidate_controls(organization_id,enabled,approval_id,approval_fingerprint,valid_until)
 values('31470000-0000-0000-0000-000000000002',true,'31470000-0000-0000-0000-000000000020',decode(repeat('cd',32),'hex'),clock_timestamp()+interval '1 hour');
select is(pg_temp.prepare(jsonb_set(pg_temp.payload(),'{meta,client_name}','"Wrong client"')),null::uuid,'wrong raw name cannot override fixed target');
select is(pg_temp.prepare(jsonb_set(pg_temp.payload(),'{meta,start_at}','"10:01"')),null::uuid,'incorrect shift time denied, no rounding');
select set_config('test.mcp3147_intent',pg_temp.prepare()::text,true);
select ok(nullif(current_setting('test.mcp3147_intent'),'') is not null,'authorized distinct source created one unconfirmed intent');
select is(pg_temp.prepare(),null::uuid,'same preparation request/original not duplicated');
select is(pg_temp.send(),null::uuid,'no human confirmation, no private submission');
select pg_temp.jwt_web(true);
select is(pg_temp.confirm(),false,'different actor cannot confirm origin intent');
select pg_temp.jwt_web(false);
select is(pg_temp.confirm(decode(repeat('ff',32),'hex')),false,'wrong original fingerprint rejected');
select is(pg_temp.confirm(),true,'same current Web actor explicitly confirms frozen intent');
select pg_temp.jwt_mcp();
savepoint assignment_changed;
update public.assignments set client_id='31470000-0000-0000-0000-000000000010' where client_id='31470000-0000-0000-0000-000000000007';
select is(pg_temp.send(),null::uuid,'assignment changed after confirmation denies saved candidate');
rollback to assignment_changed;
savepoint shift_changed;
update public.shifts set end_at='2026-12-21 03:01+00' where id='31470000-0000-0000-0000-000000000009';
select is(pg_temp.send(),null::uuid,'current shift version mismatch denies');
rollback to shift_changed;
savepoint control_stopped;
insert into private.mcp_assigned_candidate_controls(organization_id,enabled,approval_id,approval_fingerprint,valid_until)
values('31470000-0000-0000-0000-000000000002',false,'31470000-0000-0000-0000-000000000030',decode(repeat('cd',32),'hex'),clock_timestamp()+interval '1 hour');
select is(pg_temp.send(),null::uuid,'purpose stopped disallows old confirmation');
insert into private.mcp_assigned_candidate_controls(organization_id,enabled,approval_id,approval_fingerprint,valid_until)
values('31470000-0000-0000-0000-000000000002',true,'31470000-0000-0000-0000-000000000031',decode(repeat('cd',32),'hex'),clock_timestamp()+interval '1 hour');
select is(pg_temp.send(),null::uuid,'new control revision cannot reactivate frozen confirmation');
rollback to control_stopped;
savepoint oauth_stopped;
update auth.oauth_consents set revoked_at=now() where id='31470000-0000-0000-0000-000000000004';
select is(pg_temp.send(),null::uuid,'old confirmation cannot survive consent revocation');
rollback to oauth_stopped;
select pg_temp.jwt_web(false);
savepoint owner_withdrawal;
select is(private.withdraw_mcp_assigned_candidate_bound('31470000-0000-0000-0000-000000000002',current_setting('test.mcp3147_intent')::uuid,'31470000-0000-0000-0000-000000000032'),true,'owner can withdraw only own pending candidate');
select pg_temp.jwt_mcp();
select is(pg_temp.send(),null::uuid,'withdrawn intent cannot be submitted');
rollback to owner_withdrawal;
select pg_temp.jwt_mcp();
select is(pg_temp.send(jsonb_set(pg_temp.payload(),'{confidence}','"high"')),null::uuid,'changed payload cannot reuse human confirmation');
select is(pg_temp.send(),current_setting('test.mcp3147_intent')::uuid,'same approved payload stored in private queue');
select is(pg_temp.send(),current_setting('test.mcp3147_intent')::uuid,'same request safe readback not duplicate');
select set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,'{exp}','1')::text,true);
select is(pg_temp.send(),null::uuid,'expired actual token cannot reuse submission request');
select pg_temp.jwt_mcp();
select set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,'{session_id}','"31470000-0000-0000-0000-000000000099"')::text,true);
select is(pg_temp.send(),null::uuid,'different actual OAuth session cannot reuse request');
select pg_temp.jwt_mcp();
select is(pg_temp.send(pg_temp.payload(),'31470000-0000-0000-0000-000000000026'),null::uuid,'different submission request cannot reuse intent');
select is((select count(*) from private.mcp_assigned_candidate_submissions where intent_id=current_setting('test.mcp3147_intent')::uuid),1::bigint,'exactly one private candidate');
select pg_temp.jwt_web(false);
select is(pg_temp.review(),false,'submitter cannot independently review');
select pg_temp.jwt_web(true);
select is(pg_temp.review(decode(repeat('ff',32),'hex')),false,'review cannot change original fingerprint');
savepoint review_session_revoked;
update public.user_session_activity set revoked_at=clock_timestamp() where auth_session_id='mcp3147-review-browser';
select is(pg_temp.review(),false,'revoked reviewer session cannot decide');
rollback to review_session_revoked;
select is(pg_temp.review(),true,'separate actor with real V1 create/approve role confirms private candidate only');
select is(pg_temp.review(),false,'no repeated independent decision');
select is((select count(*) from public.audit_events where resource_id=current_setting('test.mcp3147_intent') and resource_type='mcp_assigned_candidate' and outcome='success' and
 ((actor_id='31470000-0000-0000-0000-000000000001' and action_type in ('mcp.assigned-candidate.prepared','mcp.assigned-candidate.intent-confirmed','mcp.assigned-candidate.submitted'))
 or (actor_id='31470000-0000-0000-0000-000000000011' and action_type='mcp.assigned-candidate.confirmed-candidate'))),4::bigint,'exact actor-bound business audit for four successful stages');
select is(private.withdraw_mcp_assigned_candidate_bound('31470000-0000-0000-0000-000000000002',current_setting('test.mcp3147_intent')::uuid,'31470000-0000-0000-0000-000000000033'),false,'reviewer cannot withdraw another actor candidate');
select ok(not exists(select 1 from public.ai_import_candidates where organization_id='31470000-0000-0000-0000-000000000002')
 and not exists(select 1 from public.reports x join public.clients c on x.client_id=c.id where c.organization_id='31470000-0000-0000-0000-000000000002'),
 'legacy queue and actual report untouched');
select * from finish();
rollback;
