begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(9);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('31510000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','synthetic-alert-owner@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('31510000-0000-4000-8000-000000000002','Synthetic alert org');
insert into public.organization_members(organization_id,user_id,role) values ('31510000-0000-4000-8000-000000000002','31510000-0000-4000-8000-000000000001','owner');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values ('synthetic-alert-candidate','synthetic-alert-candidate','31510000-0000-4000-8000-000000000001',now(),now()+interval '1 hour');
select set_config('request.jwt.claims','{"sub":"31510000-0000-4000-8000-000000000001","role":"authenticated","session_id":"synthetic-alert-candidate"}',true);
select ok(has_function_privilege('authenticated','public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean)','execute'),'Web recipient can call guard');
select ok(not has_function_privilege('mcp_import','public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean)','execute') and not has_function_privilege('anon','public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean)','execute') and not has_function_privilege('service_role','public.apply_business_alert_candidate(uuid,jsonb,boolean,text,boolean,boolean)','execute'),'no MCP, anon or service role execution');
select lives_ok($$select public.apply_business_alert_candidate('31510000-0000-4000-8000-000000000002','{"enabled":false,"frequency":"daily","pending_reports":false,"unassigned_shifts":false}',true,'weekly',true,false)$$,'first own subscription can be explicitly saved against default');
select is(public.get_mcp_business_alert_preferences('31510000-0000-4000-8000-000000000002')->>'enabled','true','canonical subscription is enabled');
select throws_ok($$select public.apply_business_alert_candidate('31510000-0000-4000-8000-000000000002','{"enabled":false,"frequency":"daily","pending_reports":false,"unassigned_shifts":false}',false,'daily',false,false)$$,'22023','alert_candidate_changed','stale candidate cannot overwrite');
select is(public.get_mcp_business_alert_preferences('31510000-0000-4000-8000-000000000002')->>'enabled','true','failed stale candidate did not stop preference');
select lives_ok($$select public.apply_business_alert_candidate('31510000-0000-4000-8000-000000000002','{"enabled":true,"frequency":"weekly","pending_reports":true,"unassigned_shifts":false}',false,'weekly',true,false)$$,'exact current preference can be stopped');
select is(public.get_mcp_business_alert_preferences('31510000-0000-4000-8000-000000000002')->>'enabled','false','canonical subscription is stopped');
select is((select count(*) from public.notifications where user_id='31510000-0000-4000-8000-000000000001' and event_type like 'business.%'),0::bigint,'candidate saves never dispatch business notifications');
select * from finish();
rollback;
