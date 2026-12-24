-- #285 setup window: synthetic actors only, no real scope or state is retained.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select no_plan();
-- Keep pgTAP state with the harness owner while evaluating the RPC as the
-- real authenticated role. No access to the mutation tables is granted.
create function pg_temp.setup_is(got anyelement,wanted anyelement,description text) returns text
  language sql security definer set search_path=public,extensions as $$select extensions.is(got,wanted,description)$$;
grant execute on function pg_temp.setup_is(anyelement,anyelement,text) to authenticated;


create function pg_temp.sid(i int) returns uuid language sql immutable as $$
  select ('20900000-7800-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.stoken(i int) returns text language sql immutable as $$ select pg_catalog.lpad(i::text,43,'s') $$;
create function pg_temp.sactor(i int,p_oauth boolean default false,p_other_session boolean default false)
returns text language sql volatile as $$
  select pg_catalog.set_config('request.jwt.claims', (pg_catalog.jsonb_build_object(
    'sub',pg_temp.sid(i),'role','authenticated','session_id',case when p_other_session then 'fixture-209-alt' else 'fixture-209-'||i end)
    || case when p_oauth then pg_catalog.jsonb_build_object('client_id',pg_temp.sid(99)) else '{}'::jsonb end)::text,true)
$$;
create function pg_temp.smode(org int default 1) returns bigint language sql stable as $$
  select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.sid(org)
$$;
create function pg_temp.sdec(action text, basis int, requested_version bigint default pg_temp.smode(), operator_i int default 11, reviewer_i int default 12)
returns uuid language sql volatile as $$
  select private.record_attendance_v2_setup_mode_decision(pg_temp.sid(1),action,requested_version,
    pg_temp.sid(operator_i),pg_temp.sid(reviewer_i),pg_temp.sid(basis),pg_catalog.clock_timestamp()+interval '5 minutes')
$$;
create function pg_temp.sproof(d uuid,num int, p_purpose text default 'attendance_v2_setup_mode_decision',p_expired boolean default false)
returns uuid language sql volatile as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,created_at,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id)
  select s.operator_actor_id,'fixture-209-11',p_purpose,pg_catalog.encode(extensions.digest(pg_temp.stoken(num),'sha256'),'hex'),
    now()-interval '2 minutes',now()+case when p_expired then interval '-1 minute' else interval '2 minutes' end,
    s.organization_id,s.decision_id,s.review_id
  from private.attendance_v2_setup_mode_decisions s where s.decision_id=d
  returning attendance_v2_review_id
$$;

select is((select count(*) from private.attendance_v2_setup_mode_decisions),0::bigint,'no setup authority or decision is seeded');
select ok(not pg_catalog.has_table_privilege('authenticated','private.attendance_v2_office_controls','UPDATE')
  and not pg_catalog.has_table_privilege('service_role','private.attendance_v2_office_controls','UPDATE')
  and not pg_catalog.has_table_privilege('mcp_import','private.attendance_v2_office_controls','UPDATE'),'no runtime can mutate the mode table directly');
select ok(not pg_catalog.has_table_privilege('authenticated','private.attendance_v2_setup_mode_decisions','INSERT')
  and not pg_catalog.has_function_privilege('authenticated','private.record_attendance_v2_setup_mode_decision(uuid,text,bigint,uuid,uuid,uuid,timestamptz)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','private.record_attendance_v2_setup_mode_decision(uuid,text,bigint,uuid,uuid,uuid,timestamptz)','EXECUTE'),
  'reviewed mode decision issuers are not available to browser or service-role clients');
select ok(pg_catalog.has_function_privilege('authenticated','public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon','public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text)','EXECUTE'),
  'browser confirmation endpoint has no anonymous/MCP execute ACL');

insert into public.organizations(id,name)
values(pg_temp.sid(1),'Synthetic setup office'),(pg_temp.sid(2),'Unrelated office'),(pg_temp.sid(3),'Synthetic pre-existing formal');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.sid(3),'formal');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),null::text,'cold office starts with no control row and no configured mode');
select is(private.attendance_v2_identity_onboarding_window_version(pg_temp.sid(1)),null::bigint,'OFF does not admit identity onboarding');
select is(private.attendance_v2_privilege_initial_setup_window_version(pg_temp.sid(3)),null::bigint,'existing formal does not confer initial setup window');
select throws_ok($$insert into private.attendance_v2_office_controls(organization_id,mode)
  values(pg_temp.sid(2),'setup-only')$$,'23514','attendance setup transition unavailable','no creation preconfigured in initial setup');
select throws_ok($$update private.attendance_v2_office_controls set mode='setup-only' where organization_id=pg_temp.sid(3)$$,
  '23514','attendance setup transition unavailable','a formal office cannot be put directly into initial setup');

insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.sid(i),'authenticated','authenticated',now(),now(),'synthetic password configured'
  from pg_catalog.generate_series(11,15) i;
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.sid(50+i),pg_temp.sid(1),pg_temp.sid(i),case when i=13 then 'owner' else 'member' end
  from pg_catalog.generate_series(11,15) i;
insert into public.staffs(id,organization_id,user_id,name) values(pg_temp.sid(70),pg_temp.sid(1),pg_temp.sid(11),'Synthetic member');
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
values(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(61),pg_temp.sid(70));
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.sid(i)::text,'fixture-209-'||i,pg_temp.sid(i),now(),now()+interval '1 hour'
  from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values(pg_temp.sid(91)::text,'fixture-209-alt',pg_temp.sid(11),now(),now()+interval '1 hour');
select is((select count(*) from private.attendance_v2_identity_people),0::bigint,'cold workspace has no V2 business identities');
select ok(private.provision_attendance_v2_onboarding_operator(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(31),'setup-window','register',
  pg_temp.sid(101),pg_temp.sid(35),pg_catalog.clock_timestamp()+interval '1 hour',null) is not null,'protected issuance can attest a scoped operator');
select ok(private.provision_attendance_v2_onboarding_operator(pg_temp.sid(1),pg_temp.sid(12),pg_temp.sid(32),'setup-window','review',
  pg_temp.sid(102),pg_temp.sid(35),pg_catalog.clock_timestamp()+interval '1 hour',null) is not null,'independent reviewer has a different attestation');
select is(private.provision_attendance_v2_onboarding_operator(pg_temp.sid(1),pg_temp.sid(14),pg_temp.sid(31),'setup-window','review',
  pg_temp.sid(109),pg_temp.sid(35),pg_catalog.clock_timestamp()+interval '1 hour',null),null::bigint,
  'a second account cannot reuse the canonical operator identity to become its reviewer');
select ok(not pg_catalog.has_function_privilege('authenticated','private.initialize_attendance_v2_setup_office_off(uuid,uuid,uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','private.initialize_attendance_v2_setup_office_off(uuid,uuid,uuid,uuid)','EXECUTE'),
  'runtime cannot construct an OFF baseline');
select is(private.initialize_attendance_v2_setup_office_off(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(11),pg_temp.sid(201)),null::bigint,
  'protected baseline refuses the same operator as independent reviewer');
select is(private.initialize_attendance_v2_setup_office_off(pg_temp.sid(2),pg_temp.sid(11),pg_temp.sid(12),pg_temp.sid(202)),null::bigint,
  'protected baseline refuses attestations from another organization');
select is(pg_temp.sdec('start',118),null::uuid,'an approved setup-open decision needs a materialized OFF epoch');
create function pg_temp.reject_off_initialization_audit() returns trigger language plpgsql as $$
  begin raise check_violation using message='synthetic baseline audit unavailable'; end
$$;
create trigger synthetic_baseline_audit_failure before insert on public.audit_events for each row execute function pg_temp.reject_off_initialization_audit();
select is(private.initialize_attendance_v2_setup_office_off(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(12),pg_temp.sid(203)),null::bigint,
  'protected initialization cannot succeed if its audit is rejected');
select is(pg_temp.smode(),null::bigint,'failed initialization rolled its baseline back');
select is((select count(*) from private.attendance_v2_setup_off_initializations where organization_id=pg_temp.sid(1)),0::bigint,
  'failed initialization rolled its immutable receipt back');
drop trigger synthetic_baseline_audit_failure on public.audit_events;
select ok(private.initialize_attendance_v2_setup_office_off(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(12),pg_temp.sid(203)) is not null,
  'eligible independent protected approval materializes the first OFF epoch');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'off','the protected initializer cannot turn any function on');
select is((select mode_version from private.attendance_v2_setup_off_initializations where organization_id=pg_temp.sid(1)),pg_temp.smode(),
  'the immutable receipt records the database-assigned OFF epoch');
select is((select count(*) from public.audit_events where action_type='attendance_v2.setup-mode.initialize-off' and request_id=pg_temp.sid(203)::text),1::bigint,
  'baseline and audit commit together');
select is(private.initialize_attendance_v2_setup_office_off(pg_temp.sid(1),pg_temp.sid(11),pg_temp.sid(12),pg_temp.sid(204)),null::bigint,
  'a second protected decision still cannot rewrite a configured baseline');
select is(pg_temp.sdec('start',103,pg_temp.smode(),11,11),null::uuid,'same human cannot record both roles');
select is(pg_temp.sdec('start',104,pg_temp.smode(),13,12),null::uuid,'a legacy organization owner cannot attest as setup operator');
select is(pg_temp.sdec('start',203),null::uuid,'the OFF baseline approval cannot also approve opening setup');
select is(pg_temp.sdec('formal',105),null::uuid,'protected setup issuer cannot create formal activation');
select is(pg_temp.sdec('start',106,pg_temp.smode()+1),null::uuid,'protected setup issuer refuses a different expected epoch');
select is(pg_temp.sdec('finish',107),null::uuid,'cannot close a setup window that is not open');

select ok(pg_temp.sdec('start',117) is not null,'a protected approval can be recorded even before the first V2 business identity');
select pg_temp.sdec('start',110) as open_id \gset
select pg_temp.sproof(:'open_id',1) as open_review \gset
select pg_temp.sproof(:'open_id',2,'attendance_v2_privilege_decision') as bad_review \gset
select pg_temp.sproof(:'open_id',3,'attendance_v2_setup_mode_decision',true) as expired_review \gset
select pg_temp.sactor(13);
select is(public.review_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id')->>'status','denied','owner receives no setup case disclosure');
select pg_temp.sactor(11,true);
select is(public.review_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id')->>'status','denied','OAuth cannot use a browser setup case');
select pg_temp.sactor(11,false,true);
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',:'open_review',pg_temp.stoken(1))->>'status','held','another active browser session cannot apply the proof');
select pg_temp.sactor(11);
select is(public.review_attendance_v2_setup_mode_decision(pg_temp.sid(2),:'open_id')->>'status','denied','wrong organization discloses no case');
select is(public.review_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id')->'review'->>'reviewId',:'open_review','the approved browser operator receives the exact review');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',pg_temp.sid(80),pg_temp.stoken(1))->>'status','held','mismatched review ID cannot open setup');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',:'open_review',pg_temp.stoken(2))->>'status','held','another V2 step-up purpose cannot open setup');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',:'open_review',pg_temp.stoken(3))->>'status','held','expired proof cannot open setup');

create function pg_temp.reject_setup_audit() returns trigger language plpgsql as $$
  begin raise check_violation using message='synthetic setup audit unavailable'; end
$$;
create trigger synthetic_setup_audit_failure before insert on public.audit_events for each row execute function pg_temp.reject_setup_audit();
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',:'open_review',pg_temp.stoken(1))->>'status','held','audit rejection prevents opening');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'off','failed atomic approval left mode OFF');
select is((select used_at from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.stoken(1),'sha256'),'hex')),null::timestamptz,
  'failed atomic approval left proof unconsumed');
drop trigger synthetic_setup_audit_failure on public.audit_events;
select pg_temp.sid(1) as office_fixture, pg_temp.stoken(1) as password_proof_fixture \gset
set local role authenticated;
select pg_temp.setup_is(public.apply_attendance_v2_setup_mode_decision(:'office_fixture',:'open_id',:'open_review',:'password_proof_fixture')->>'status',
  'applied','limited authenticated operator opens reviewed setup with one valid password proof');
reset role;
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'setup-only','approved action enables only the dedicated setup mode');
select is((select count(*) from private.attendance_v2_identity_people),0::bigint,'opening did not seed employment or V2 business identities');
select is((select count(*) from public.audit_events where action_type='attendance_v2.setup-mode.start' and request_id=:'open_id'),1::bigint,'successful opening has one append-only audit event');
select ok(pg_temp.smode()<>(select expected_mode_version from private.attendance_v2_setup_mode_decisions where decision_id=:'open_id'),
  'opening issued a new office epoch');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'open_id',:'open_review',pg_temp.stoken(1))->>'status','held','replay fails even within the active session');
select ok(private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode(),'register-initial-identity')
  and private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode(),'register-office-binding')
  and private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode(),'designate-initial-responsible'), 'the only setup operation windows are available at current epoch');
select ok(not private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode()-1,'register-initial-identity')
  and not private.attendance_v2_setup_mode_allows(pg_temp.sid(2),pg_temp.smode(),'register-initial-identity')
  and not private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode(),'read-office-settings')
  and not private.attendance_v2_setup_mode_allows(pg_temp.sid(1),pg_temp.smode(),'payroll-export-formal'), 'other epoch/org and normal settings/payroll capabilities are rejected');
select is(public.read_attendance_v2_self_context(pg_temp.sid(1),'current'),null::jsonb,'existing own-read grants cannot admit current attendance in setup');
select is(public.read_attendance_v2_self_context(pg_temp.sid(1),'historical'),null::jsonb,'existing own-read grants cannot admit history in setup');
select is(public.read_attendance_v2_self_context(pg_temp.sid(1),'comparison'),null::jsonb,'existing own-read grants cannot admit comparison in setup');
select is(private.attendance_v2_identity_onboarding_window_version(pg_temp.sid(1)),pg_temp.smode(),'207 uses the setup-only database epoch');
select is(private.attendance_v2_privilege_initial_setup_window_version(pg_temp.sid(1)),pg_temp.smode(),'208 uses the setup-only database epoch');
select ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.sid(1)), 'ordinary office-settings use is not part of setup');
select throws_ok($$update private.attendance_v2_office_controls set mode='formal' where organization_id=pg_temp.sid(1)$$,
  '23514','attendance setup transition unavailable','setup cannot directly become formal');
select throws_ok($$update private.attendance_v2_office_controls set mode='comparison' where organization_id=pg_temp.sid(1)$$,
  '23514','attendance setup transition unavailable','setup cannot directly become comparison');

select pg_temp.sdec('finish',111) as close_id \gset
select pg_temp.sproof(:'close_id',4) as close_review \gset
select pg_temp.sdec('finish',112) as stale_close_id \gset
select pg_temp.sproof(:'stale_close_id',5) as stale_close_review \gset
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'close_id',:'close_review',pg_temp.stoken(4))->>'status','applied','a separately approved decision ends setup');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'off','end returns only to OFF');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'stale_close_id',:'stale_close_review',pg_temp.stoken(5))->>'status','held','another open reviewer cannot close at a past epoch');
select is(private.attendance_v2_identity_onboarding_window_version(pg_temp.sid(1)),null::bigint,'end invalidates the initial window');

select pg_temp.sdec('start',113) as restart_id \gset
select pg_temp.sproof(:'restart_id',6) as restart_review \gset
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'restart_id',:'restart_review',pg_temp.stoken(6))->>'status','applied','reopening needs a fresh decision and proof');
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.sid(1);
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'emergency-stop','existing protected emergency stop remains available in setup');
select is(private.attendance_v2_privilege_initial_setup_window_version(pg_temp.sid(1)),null::bigint,'emergency stop invalidates initial privilege setup');
select is(pg_temp.sdec('start',114),null::uuid,'the setup control plane cannot clear emergency stop');
update private.attendance_v2_office_controls set mode='off' where organization_id=pg_temp.sid(1);
select pg_temp.sdec('start',115) as revoked_id \gset
select pg_temp.sproof(:'revoked_id',7) as revoked_review \gset
select ok(private.revoke_attendance_v2_onboarding_operator(pg_temp.sid(1),pg_temp.sid(12),
  (select reviewer_version from private.attendance_v2_setup_mode_decisions where decision_id=:'revoked_id'),pg_temp.sid(116)),
  'the independent reviewer attestation can be revoked');
select is(public.apply_attendance_v2_setup_mode_decision(pg_temp.sid(1),:'revoked_id',:'revoked_review',pg_temp.stoken(7))->>'status','denied',
  'revoked reviewer blocks application even if operator has a valid bound proof');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.sid(1)),'off','revoked approval leaves the authoritative mode unchanged');
select * from finish();
rollback;
