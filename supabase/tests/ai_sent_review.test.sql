begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(28);
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('d1111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ai-review-manager@example.invalid', 'x', now(), now(), now()),
  ('d2222222-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ai-review-staff@example.invalid', 'x', now(), now(), now());
insert into public.profiles (id, name) values
  ('d1111111-0000-0000-0000-000000000001', 'AI reviewer'),
  ('d2222222-0000-0000-0000-000000000002', 'AI sender')
on conflict (id) do update set name = excluded.name;
insert into public.organizations (id, name) values ('dddddddd-0000-0000-0000-000000000001', 'AI review test');
insert into public.organization_members (organization_id, user_id, role) values
  ('dddddddd-0000-0000-0000-000000000001', 'd1111111-0000-0000-0000-000000000001', 'owner'),
  ('dddddddd-0000-0000-0000-000000000001', 'd2222222-0000-0000-0000-000000000002', 'member');
insert into public.clients (id, organization_id, name) values
  ('d4444444-0000-0000-0000-000000000004', 'dddddddd-0000-0000-0000-000000000001', 'AI test client');
insert into public.staffs (id, organization_id, name, user_id) values
  ('d3333333-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-000000000001', 'AI test staff', 'd2222222-0000-0000-0000-000000000002');
-- This is the positive, existing all-scope contract. Assigned-scope submission
-- remains blocked until the server has a trusted client binding.
insert into public.organization_roles (id, organization_id, name, permissions) values
  ('d9999999-0000-0000-0000-000000000009', 'dddddddd-0000-0000-0000-000000000001', 'AI candidate sender', '{"records":{"create":"all","view":"all"}}');
insert into public.organization_member_roles (organization_id, user_id, role_id) values
  ('dddddddd-0000-0000-0000-000000000001', 'd2222222-0000-0000-0000-000000000002', 'd9999999-0000-0000-0000-000000000009');
insert into private.mcp_import_controls (organization_id, enabled, conditions, confirmed_by, confirmed_at) values
  ('dddddddd-0000-0000-0000-000000000001', true, '{}', 'd1111111-0000-0000-0000-000000000001', now());
insert into private.mcp_record_read_controls (organization_id, enabled, conditions, confirmed_by, confirmed_at) values
  ('dddddddd-0000-0000-0000-000000000001', true, '{}', 'd1111111-0000-0000-0000-000000000001', now());
insert into public.user_session_activity (session_hash, auth_session_id, user_id, last_activity, absolute_expires_at) values
  ('ai-manager-hash', 'ai-manager-session', 'd1111111-0000-0000-0000-000000000001', now(), now() + interval '1 hour'),
  ('ai-staff-hash', 'ai-staff-session', 'd2222222-0000-0000-0000-000000000002', now(), now() + interval '1 hour');

insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method) values ('d6666666-0000-0000-0000-000000000006','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values ('daaaaaaa-0000-0000-0000-00000000000a','d2222222-0000-0000-0000-000000000002','d6666666-0000-0000-0000-000000000006','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at) select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='daaaaaaa-0000-0000-0000-00000000000a';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values ('d7777777-0000-0000-0000-000000000007','d2222222-0000-0000-0000-000000000002','d6666666-0000-0000-0000-000000000006',now());
insert into auth.oauth_consents(id,user_id,client_id,scopes) values ('dbbbbbbb-0000-0000-0000-00000000000b','d1111111-0000-0000-0000-000000000001','d6666666-0000-0000-0000-000000000006','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at) select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='dbbbbbbb-0000-0000-0000-00000000000b';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values ('d8888888-0000-0000-0000-000000000008','d1111111-0000-0000-0000-000000000001','d6666666-0000-0000-0000-000000000006',now());

set local role mcp_import;
select set_config('request.jwt.claims', '{"sub":"d2222222-0000-0000-0000-000000000002","role":"mcp_import","exp":4102444800,"client_id":"d6666666-0000-0000-0000-000000000006","session_id":"d7777777-0000-0000-0000-000000000007"}', true);
do $$ begin
  if array_to_string(public.get_mcp_self_staff_names('dddddddd-0000-0000-0000-000000000001'), ',') <> 'AI test staff' then
    raise exception 'MCP could not read its own staff name';
  end if;
end $$;
-- Submit via the same RPC as the single-candidate MCP handler, rather than
-- pre-inserting the pending candidate as a privileged fixture.
select set_config('ai_sent_review.candidate_id', public.submit_mcp_candidate(
  'dddddddd-0000-0000-0000-000000000001', 'synthetic-review-source.pdf',
  '{
    "meta":{"date":"2026-09-27","start_at":"09:00","end_at":"10:00",
      "client_name":"AI test client","helper_names":["AI test staff"],
      "client_id_candidate":null,"helper_id_candidates":[],"travel_time_hours":null},
    "values":{"special_note":"synthetic candidate text"},"warnings":[],"confidence":"high"
  }'::jsonb
)::text, true);
select set_config('ai_sent_review.unselected_id', public.submit_mcp_candidate(
  'dddddddd-0000-0000-0000-000000000001','synthetic-unclear.pdf',
  '{"meta":{},"values":{},"warnings":["原本照合が必要"],"confidence":"low"}'::jsonb
)::text,true);
select is(jsonb_array_length(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001')->'items'),2,'sender sees only pending submissions');
select ok(not(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001')->'items'->0 ? 'payload'),'list never includes candidate bodies');
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001',current_setting('ai_sent_review.candidate_id')::uuid)->>'review_available','false','sender cannot review formally');
select set_config('request.jwt.claims', '{"sub":"d1111111-0000-0000-0000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"d6666666-0000-0000-0000-000000000006","session_id":"d8888888-0000-0000-0000-000000000008"}', true);
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001',current_setting('ai_sent_review.candidate_id')::uuid)->'payload'->'values'->>'special_note','synthetic candidate text','manager may read selected candidate');
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001',current_setting('ai_sent_review.candidate_id')::uuid)->>'review_available','true','manager must use Web confirmation');
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001','cccccccc-0000-0000-0000-000000000001')->>'status','unavailable','unknown ID is not success');
select ok(not has_function_privilege('mcp_import','public.approve_ai_import_candidate(uuid,uuid,uuid,uuid,timestamptz,timestamptz,jsonb,text,integer,text)','execute'),'MCP cannot approve');
select throws_ok($$select public.review_mcp_import_candidates('cccccccc-0000-0000-0000-000000000001')$$,'42501','mcp_record_read_unavailable','other tenant rejected');

do $$ begin
  if coalesce(array_length(public.get_mcp_self_staff_names('dddddddd-0000-0000-0000-000000000001'), 1), 0) <> 0 then
    raise exception 'MCP received another user staff name';
  end if;
end $$;
reset role;
select is((select count(*)::integer from public.audit_events
  where action_type='mcp.import_candidate.detail.read' and organization_id='dddddddd-0000-0000-0000-000000000001'
    and resource_id=current_setting('ai_sent_review.candidate_id')
    and ((actor_id='d2222222-0000-0000-0000-000000000002' and session_id='d7777777-0000-0000-0000-000000000007')
      or (actor_id='d1111111-0000-0000-0000-000000000001' and session_id='d8888888-0000-0000-0000-000000000008'))
    and resource_type='ai_import_candidate' and outcome='success'),3,
  'each authorized body read has actor, session and candidate audit metadata');
select ok(not exists(select 1 from public.audit_events where action_type='mcp.import_candidate.detail.read'
  and (coalesce(details::text,'') like '%synthetic candidate text%' or coalesce(details::text,'') like '%synthetic-review-source.pdf%')),
  'body audit never copies extracted content or filename');
select pass('MCP sees only the connected staff member name');
select pass('MCP does not receive the organization staff directory');
select is((select count(*)::integer from public.reports where client_id = 'd4444444-0000-0000-0000-000000000004'), 0,
  'submitting via MCP does not create a report before review');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d2222222-0000-0000-0000-000000000002","role":"authenticated","session_id":"ai-staff-session"}', true);
select throws_ok($$
  select public.approve_ai_import_candidate(
    'dddddddd-0000-0000-0000-000000000001',
    current_setting('ai_sent_review.candidate_id')::uuid,
    'd4444444-0000-0000-0000-000000000004',
    'd3333333-0000-0000-0000-000000000003',
    '2026-09-27 09:00:00+09', '2026-09-27 10:00:00+09',
    '{}'::jsonb, 'none', 0, 'ai-staff-session'
  )
$$, '42501', 'permission_denied', 'the sender cannot approve the submission');
select set_config('request.jwt.claims', '{"sub":"d1111111-0000-0000-0000-000000000001","role":"authenticated","session_id":"ai-manager-session"}', true);
select is((select count(*)::integer from public.ai_import_candidates where organization_id = 'dddddddd-0000-0000-0000-000000000001'), 2, 'manager sees two submitted AI candidates');
select is((select source_file_name from public.ai_import_candidates
  where id = current_setting('ai_sent_review.candidate_id')::uuid
    and organization_id = 'dddddddd-0000-0000-0000-000000000001'
    and created_by = 'd2222222-0000-0000-0000-000000000002'),
  'synthetic-review-source.pdf', 'review queue preserves the original filename and the MCP sender');
select is((select payload #>> '{values,special_note}' from public.ai_import_candidates
  where id = current_setting('ai_sent_review.candidate_id')::uuid),
  'synthetic candidate text', 'reviewer receives the original extracted value before deciding');
select lives_ok($$
  select public.approve_ai_import_candidate(
    'dddddddd-0000-0000-0000-000000000001',
    current_setting('ai_sent_review.candidate_id')::uuid,
    'd4444444-0000-0000-0000-000000000004',
    'd3333333-0000-0000-0000-000000000003',
    '2026-09-27 09:00:00+09', '2026-09-27 10:00:00+09',
    '{"special_note":"verified"}'::jsonb, 'none', 0, 'ai-manager-session'
  )
$$, 'manager can approve the submitted AI record in one call');
reset role;

select is((select count(*)::integer from public.reports r join public.clients c on c.id = r.client_id
    where c.organization_id = 'dddddddd-0000-0000-0000-000000000001' and r.status = 'approved'), 1,
    'one approved report is created');
select is((select count(*)::integer from public.ai_import_candidates where id = current_setting('ai_sent_review.candidate_id')::uuid), 0,
    'approved item is removed from the review queue');
select is((select count(*)::integer from public.ai_import_provenance where candidate_id = current_setting('ai_sent_review.candidate_id')::uuid
    and submitted_by = 'd2222222-0000-0000-0000-000000000002' and reviewed_by = 'd1111111-0000-0000-0000-000000000001'), 1,
    'sender and reviewer are recorded');
select is((select p.source_file_name from public.ai_import_provenance p
  join public.reports r on r.id = p.report_id
  where p.candidate_id = current_setting('ai_sent_review.candidate_id')::uuid
    and r.client_id = 'd4444444-0000-0000-0000-000000000004'
    and r.status = 'approved' and r.approved_by = 'd1111111-0000-0000-0000-000000000001'),
  'synthetic-review-source.pdf', 'the approved report has the reviewer and original MCP source');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"d1111111-0000-0000-0000-000000000001","role":"authenticated","session_id":"ai-manager-session"}', true);
select throws_ok($$
  select public.approve_ai_import_candidate(
    'dddddddd-0000-0000-0000-000000000001',
    current_setting('ai_sent_review.candidate_id')::uuid,
    'd4444444-0000-0000-0000-000000000004',
    'd3333333-0000-0000-0000-000000000003',
    '2026-09-27 09:00:00+09', '2026-09-27 10:00:00+09',
    '{}'::jsonb, 'none', 0, 'ai-manager-session'
  )
$$, 'P0002', 'candidate_not_found', 'a reviewed submission cannot create a second report');
reset role;
set local role mcp_import;
select set_config('request.jwt.claims', '{"sub":"d1111111-0000-0000-0000-000000000001","role":"mcp_import","exp":4102444800,"client_id":"d6666666-0000-0000-0000-000000000006","session_id":"d8888888-0000-0000-0000-000000000008"}', true);
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001',current_setting('ai_sent_review.candidate_id')::uuid)->>'status','record_created','formal result proven by provenance');
select is(public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001',current_setting('ai_sent_review.unselected_id')::uuid)->>'status','pending_review','unselected candidate remains pending');
reset role;
update private.mcp_import_controls set enabled=false where organization_id='dddddddd-0000-0000-0000-000000000001';
set local role mcp_import;
select throws_ok($$select public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001')$$,'42501','mcp_import_review_unavailable','import disabled stops review');
reset role;
update private.mcp_import_controls set enabled=true where organization_id='dddddddd-0000-0000-0000-000000000001';
update public.organization_roles set permissions='{"records":{"create":"assigned","view":"assigned"}}' where id='d9999999-0000-0000-0000-000000000009';
set local role mcp_import;
select set_config('request.jwt.claims', '{"sub":"d2222222-0000-0000-0000-000000000002","role":"mcp_import","exp":4102444800,"client_id":"d6666666-0000-0000-0000-000000000006","session_id":"d7777777-0000-0000-0000-000000000007"}',true);
select throws_ok($$select public.review_mcp_import_candidates('dddddddd-0000-0000-0000-000000000001')$$,'42501','mcp_import_review_unavailable','assigned scope remains denied');
reset role;
select is((select count(*)::integer from public.audit_events
  where action_type='mcp.import_candidate.detail.read' and organization_id='dddddddd-0000-0000-0000-000000000001'),4,
  'lists, denied/unknown IDs and formal-result lookups do not create body disclosure events');
select * from finish();
rollback;
