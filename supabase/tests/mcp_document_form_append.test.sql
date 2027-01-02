begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(14);
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
('85510000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','855-owner@example.invalid','x',now(),now()),
('85510000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','855-member@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('85510000-0000-0000-0000-000000000003','Synthetic'),('85510000-0000-0000-0000-000000000004','Other');
insert into public.organization_members(organization_id,user_id,role) values
('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000001','owner'),
('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000002','member');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
('form855-owner','form855-owner','85510000-0000-0000-0000-000000000001',now(),now()+interval '1 hour'),
('form855-member','form855-member','85510000-0000-0000-0000-000000000002',now(),now()+interval '1 hour');
insert into public.clients(id,organization_id,name) values
('85510000-0000-0000-0000-000000000005','85510000-0000-0000-0000-000000000003','Synthetic A'),
('85510000-0000-0000-0000-000000000006','85510000-0000-0000-0000-000000000003','Synthetic B'),
('85510000-0000-0000-0000-000000000007','85510000-0000-0000-0000-000000000004','Other');
insert into public.form_templates(client_id,schema) values
('85510000-0000-0000-0000-000000000005','[{"id":"old","label":"Old","type":"text","required":false},{"id":"a1","label":"A","type":"text","required":false},{"id":"a2","label":"A","type":"text","required":false}]');
select ok(not has_function_privilege('mcp_import','public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb)','execute'),'MCP role cannot save');
select ok(not has_function_privilege('anon','public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb)','execute'),'anonymous cannot save');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"85510000-0000-0000-0000-000000000001","role":"authenticated","session_id":"form855-owner"}',true);
select throws_ok($$select public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000005','[{"id":"old","label":"Old","type":"text","required":false},{"id":"a1","label":"A","type":"text","required":false},{"id":"a2","label":"A","type":"text","required":false}]','[{"id":"85510000-0000-0000-0000-000000000008","label":"A_2","type":"text","required":false}]')$$,'22023','form_tag_conflict','generated duplicate suffix collision rejected');
select throws_ok($$select public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000005','[{"id":"old","label":"Old","type":"text","required":false},{"id":"a1","label":"A","type":"text","required":false},{"id":"a2","label":"A","type":"text","required":false}]','[{"id":"85510000-0000-0000-0000-000000000008","label":"A_2_詳細","type":"text","required":false}]')$$,'22023','form_tag_conflict','generated historical detail collision rejected');
select is(public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000005','[{"id":"old","label":"Old","type":"text","required":false},{"id":"a1","label":"A","type":"text","required":false},{"id":"a2","label":"A","type":"text","required":false}]','[{"id":"85510000-0000-0000-0000-000000000008","label":"New","type":"text","required":false}]')->0->>'id','old','old field retained');
select throws_ok($$select public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000005','[{"id":"old","label":"Old","type":"text","required":false},{"id":"a1","label":"A","type":"text","required":false},{"id":"a2","label":"A","type":"text","required":false}]','[{"id":"85510000-0000-0000-0000-000000000009","label":"New2","type":"text","required":false}]')$$,'CR409','form_changed','stale preview cannot replace newer form');
select ok(jsonb_array_length(public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000006',null,'[{"id":"85510000-0000-0000-0000-000000000009","label":"New2","type":"text","required":false}]'))>1,'unconfigured second client retains default schema');
select throws_ok($$select public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000007',null,'[{"id":"85510000-0000-0000-0000-000000000009","label":"New2","type":"text","required":false}]')$$,'42501','permission_denied','foreign tenant rejected');
select set_config('request.jwt.claims','{"sub":"85510000-0000-0000-0000-000000000002","role":"authenticated","session_id":"form855-member"}',true);
select throws_ok($$select public.append_client_form_candidate_authorized('85510000-0000-0000-0000-000000000003','85510000-0000-0000-0000-000000000005',null,'[{"id":"85510000-0000-0000-0000-000000000009","label":"New2","type":"text","required":false}]')$$,'42501','permission_denied','member without client management rejected');
reset role;
select is((select jsonb_array_length(schema) from public.form_templates where client_id='85510000-0000-0000-0000-000000000005'),4,'first client exactly one addition');
select ok(not exists(select 1 from public.form_templates where client_id='85510000-0000-0000-0000-000000000007'),'unselected foreign client unchanged');
select is((select count(*) from public.audit_events where action_type='client.form_update' and organization_id='85510000-0000-0000-0000-000000000003'),2::bigint,'exactly one form update audit per successful candidate; stale/denied attempts do not create success events');
select ok(exists(select 1 from public.audit_events where organization_id='85510000-0000-0000-0000-000000000003'
  and actor_id='85510000-0000-0000-0000-000000000001' and session_id='form855-owner' and action_type='client.form_update'
  and resource_type='client' and resource_id='85510000-0000-0000-0000-000000000005' and outcome='success'
  and details='{"itemCount":4,"source":"document_candidate"}'::jsonb and event_hash is not null),'first client audit is bound to actual actor, session and resource, without candidate text');
select ok(exists(select 1 from public.audit_events a join public.form_templates f on f.client_id::text=a.resource_id
  where a.organization_id='85510000-0000-0000-0000-000000000003' and a.actor_id='85510000-0000-0000-0000-000000000001'
    and a.session_id='form855-owner' and a.action_type='client.form_update' and a.resource_type='client'
    and a.resource_id='85510000-0000-0000-0000-000000000006' and a.outcome='success'
    and a.details=jsonb_build_object('itemCount',jsonb_array_length(f.schema),'source','document_candidate') and a.event_hash is not null),'second client audit identifies its own committed form and retained item count');
select * from finish();
rollback;
