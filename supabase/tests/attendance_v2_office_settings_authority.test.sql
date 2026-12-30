-- #510 formal read/configure permission lifecycle, synthetic data only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(58);
-- pgTAP owns transaction-local state in the fixture owner. RPC arguments
-- are still evaluated under the selected runtime role before the assertion.
create function pg_temp.bootstrap_is(got anyelement,wanted anyelement,description text) returns text
  language sql security definer set search_path=public,extensions as $$select extensions.is(got,wanted,description)$$;
create function pg_temp.bootstrap_ok(value boolean,description text) returns text
  language sql security definer set search_path=public,extensions as $$select extensions.ok(value,description)$$;

create function pg_temp.ov(i integer) returns uuid language sql immutable
as $$select ('20800000-7800-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid$$;
create function pg_temp.od() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
create function pg_temp.oactor(i integer, oauth boolean default false, alternate text default null) returns text language sql volatile
as $$select pg_catalog.set_config('request.jwt.claims',
  (pg_catalog.jsonb_build_object('sub',pg_temp.ov(i),'role','authenticated','session_id',coalesce(alternate,'fixture-208-'||i))
    || case when oauth then pg_catalog.jsonb_build_object('client_id',pg_temp.ov(90)) else '{}'::jsonb end)::text,true)$$;
create function pg_temp.omode() returns bigint language sql stable
as $$select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.ov(1)$$;
create function pg_temp.obind() returns bigint language sql stable
as $$select version from private.attendance_v2_privilege_bindings where binding_id=pg_temp.ov(101)$$;
create function pg_temp.oevent(i integer) returns bigint language sql stable
as $$select pg_catalog.max(version) from private.attendance_v2_privilege_events where record_id=pg_temp.ov(i)$$;

insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.ov(i),'authenticated','authenticated',now(),now(),'fixture-marker-not-a-password'
from pg_catalog.generate_series(11,18) i;
insert into public.organizations(id,name) values (pg_temp.ov(1),'Synthetic 206 workspace'),(pg_temp.ov(2),'Synthetic alternate');
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.ov(i+110),pg_temp.ov(1),pg_temp.ov(i),case when i=15 then 'owner' else 'member' end
from (values(11),(12),(13),(14),(15),(18)) z(i);
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'fixture-208-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from (values(11),(12),(13),(14),(15),(18)) z(i);
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values(pg_temp.ov(91)::text,'fixture-208-alt',pg_temp.ov(11),now(),now()+interval '1 hour');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(1),'formal');
insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(80)
from (values (13),(14),(15),(18)) z(i);
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.ov(5),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(81));
insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+40),pg_temp.ov(5),pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(82)
from (values (13),(14),(15),(18)) z(i);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(a),'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83)
from (values (13),(14),(15),(18)) z(i) cross join lateral(values('staff',i+40,null),('account',i+60,i)) f(k,j,a)
union all select 'employer',pg_temp.ov(5),pg_temp.ov(5),null,null,'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83);

-- Synthesize a completed independent #509 onboarding issue. Its source
-- workflow is covered separately by attendance_v2_identity_onboarding.test.sql.
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.ov(i+20),pg_temp.ov(1),pg_temp.ov(i),'Synthetic onboarding worker' from (values (13),(14),(15),(18)) x(i);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(o),pg_temp.ov(l),pg_temp.ov(c),
  'approved',pg_temp.od()-1,pg_temp.od()+8,now()-interval '4 hours',now()-interval '3 hours',pg_temp.ov(11),pg_temp.ov(86)
from (values (13),(14),(15),(18)) z(i)
cross join lateral(values('employment',i+70,null::int,null::int,null::int),('assignment',i+80,1,i+20,i+70)) k(k,j,o,l,c);
insert into private.attendance_v2_identity_setup_issuers(designation_id,organization_id,employer_id,operator_actor_id,operator_staff_id,
  operator_assignment_version,operator_account_version,operator_authority_version,reviewer_actor_id,reviewer_staff_id,reviewer_assignment_version,
  reviewer_account_version,reviewer_authority_version,authority_basis_id,recorded_at,valid_from,valid_until)
values(pg_temp.ov(100),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(13),pg_temp.ov(53),
  (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.ov(93) and kind='assignment'),
  (select version from private.attendance_v2_identity_revisions where actor_id=pg_temp.ov(13) and kind='account'),
  (private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(53),pg_temp.ov(13))->>'actorAuthorityVersion')::bigint,
  pg_temp.ov(14),pg_temp.ov(54),
  (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.ov(94) and kind='assignment'),
  (select version from private.attendance_v2_identity_revisions where actor_id=pg_temp.ov(14) and kind='account'),
  (private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(54),pg_temp.ov(14))->>'actorAuthorityVersion')::bigint,
  pg_temp.ov(87),now()-interval '1 hour',pg_temp.od()-1,pg_temp.od()+8);

select pg_temp.bootstrap_ok(private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(11),pg_temp.ov(21),'privilege-initial','register',
  pg_temp.ov(105),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null)>0,'separately verified platform registrar capability');
select pg_temp.bootstrap_ok(private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(12),pg_temp.ov(22),'privilege-initial','review',
  pg_temp.ov(106),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null)>0,'separately verified platform reviewer capability');
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(16),pg_temp.ov(26),'identity-initial','register',
  pg_temp.ov(116),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(17),pg_temp.ov(27),'identity-initial','review',
  pg_temp.ov(117),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
-- Immutable protected-source and completed-issuance fixture: tested via
-- real 207 admission separately. Distinct identity and privilege checkers
-- have different narrowly scoped attestations.
insert into private.attendance_v2_identity_onboarding_sources(source_id,source_version,organization_id,case_code,registration_actor_id,registration_identity_id,
  registration_attestation_id,registration_version,draft,
  source_issuer_identity_id,source_kind,document_ref,document_fingerprint,checked_by_actor_id,checked_by_identity_id,
  checked_attestation_id,checked_attestation_version,independent_review_basis_id,checked_at,expires_at,recorded_by_role)
select pg_temp.ov(118),10001,pg_temp.ov(1),'FIXTURE-208',pg_temp.ov(16),pg_temp.ov(26),operator.attestation_id,operator.version,
  jsonb_build_object('employerSignerActorId',pg_temp.ov(13),'employerSignerHumanIdentityId',pg_temp.ov(23)),
  pg_temp.ov(23),'employer-reviewed-identity-and-employment',pg_temp.ov(119),repeat('a',64),pg_temp.ov(17),pg_temp.ov(27),
  reviewer.attestation_id,reviewer.version,pg_temp.ov(109),pg_catalog.clock_timestamp(),now()+interval '1 hour',session_user
  from private.attendance_v2_onboarding_operator_attestations reviewer
  cross join private.attendance_v2_onboarding_operator_attestations operator
  where reviewer.actor_id=pg_temp.ov(17) and operator.actor_id=pg_temp.ov(16);
insert into private.attendance_v2_identity_onboarding_intents(intent_id,review_id,organization_id,registration_actor_id,
  registration_identity_id,registration_attestation_id,registration_version,setup_version,draft,source_id,source_version,
  source_epochs,recorded_at,expires_at)
select pg_temp.ov(102),pg_temp.ov(103),pg_temp.ov(1),pg_temp.ov(16),pg_temp.ov(26),a.attestation_id,a.version,pg_temp.omode(),
  s.draft,s.source_id,s.source_version,'{}',clock_timestamp(),now()+interval '1 hour'
from private.attendance_v2_onboarding_operator_attestations a
cross join private.attendance_v2_identity_onboarding_sources s
where a.actor_id=pg_temp.ov(16) and s.source_id=pg_temp.ov(118);
insert into private.attendance_v2_identity_onboarding_reviews(intent_id,review_actor_id,review_identity_id,review_attestation_id,
  review_version,reviewed_at,independent_basis_id)
select pg_temp.ov(102),pg_temp.ov(17),pg_temp.ov(27),attestation_id,version,clock_timestamp(),pg_temp.ov(109)
from private.attendance_v2_onboarding_operator_attestations where actor_id=pg_temp.ov(17);
insert into private.attendance_v2_identity_onboarding_issues(intent_id,organization_id,employer_id,designation_id,registered_at)
values(pg_temp.ov(102),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(100),clock_timestamp());
-- Seed only a synthetic already-lawful responsible event through the existing
-- #535 append guards. The tested office use grants are always made by 210 RPCs.
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,
  scope_basis_id,valid_from,valid_until,active)
values(pg_temp.ov(101),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(104),'office-settings',pg_temp.ov(220),pg_temp.od()-1,pg_temp.od()+8,true);
select pg_temp.oactor(13);
insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
  actor_account_version,actor_authority_version,binding_version,target_record_id,target_actor_id,target_staff_id,target_person_id,
  target_account_version,target_authority_version,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
select pg_temp.ov(221),pg_temp.ov(1),pg_temp.ov(5),'initial',pg_temp.ov(13),pg_temp.ov(53),pg_temp.ov(23),
  (issuer->>'accountVersion')::bigint,(issuer->>'actorAuthorityVersion')::bigint,pg_temp.obind(),pg_temp.ov(222),
  pg_temp.ov(14),pg_temp.ov(54),pg_temp.ov(24),(target->>'accountVersion')::bigint,(target->>'actorAuthorityVersion')::bigint,
  pg_temp.ov(223),pg_temp.od(),now()-interval '1 minute',now()-interval '1 minute',now()+interval '10 minutes','Synthetic existing role'
from (select private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(53),pg_temp.ov(13)) issuer,
  private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(54),pg_temp.ov(14)) target) facts;
insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,holder_person_id,
  holder_staff_id,holder_account_version,holder_authority_version,binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,
  mode_version,recorded_at)
select target_record_id,organization_id,employer_id,'responsible',true,decision_id,target_actor_id,target_person_id,target_staff_id,
  target_account_version,target_authority_version,binding_version,pg_temp.od(),pg_temp.od()+7,pg_temp.od(),pg_temp.od()+7,actor_person_id,
  pg_temp.omode(),now() from private.attendance_v2_privilege_decisions where decision_id=pg_temp.ov(221);

create function pg_temp.ogrant_prepare(p_permission text,p_action text default 'issue',p_office int default 104,p_staff int default 15,
  p_replace bigint default null) returns jsonb language sql as $$
  select public.prepare_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ov(p_office),p_permission,p_action,
    pg_temp.ov(p_staff),pg_temp.ov(p_staff+40),p_replace,case when p_replace is null then pg_temp.od() end,
    case when p_replace is null then pg_temp.od()+3 end,'Synthetic authority request');
$$;
create function pg_temp.ogrant_case() returns uuid language sql as $$select (current_setting('test.ogrant.case')::jsonb->>'caseId')::uuid$$;
create function pg_temp.ogrant_review() returns uuid language sql as $$select (current_setting('test.ogrant.review')::jsonb->>'reviewId')::uuid$$;
create function pg_temp.ogrant_token(i int) returns text language sql as $$select lpad(i::text,43,'w')$$;
create function pg_temp.ogrant_proof(i int,a int,p text) returns void language sql as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,expires_at,attendance_v2_organization_id,
    attendance_v2_decision_id,attendance_v2_review_id)
  select pg_temp.ov(a),'fixture-208-'||a,p,pg_catalog.encode(extensions.digest(pg_temp.ogrant_token(i),'sha256'),'hex'),
    now()+interval '4 minutes',pg_temp.ov(1),case_id,review_id
  from private.attendance_v2_office_grant_cases where case_id=pg_temp.ogrant_case()
$$;
create function pg_temp.ogrant_admit(i int, wrong boolean default false) returns uuid language sql as $$
  select private.admit_attendance_v2_office_grant_source(pg_temp.ov(1),case_id,
    case when wrong then pg_temp.ov(999) else review_id end,pg_temp.ov(i+1),pg_temp.ov(i+2),
    lpad(i::text,64,'0'),pg_catalog.clock_timestamp()+interval '5 minutes')
  from private.attendance_v2_office_grant_cases where case_id=pg_temp.ogrant_case()
$$;
grant execute on function pg_temp.bootstrap_is(anyelement,anyelement,text),pg_temp.bootstrap_ok(boolean,text),
  pg_temp.oactor(int,boolean,text),pg_temp.ov(int),pg_temp.od(),pg_temp.ogrant_prepare(text,text,int,int,bigint),
  pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(int) to authenticated;

select pg_temp.bootstrap_ok(not pg_catalog.has_function_privilege('authenticated',
  'private.admit_attendance_v2_office_grant_source(uuid,uuid,uuid,uuid,uuid,text,timestamptz)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','private.authorize_attendance_v2_office_settings_current(uuid,uuid,text,date,date)','EXECUTE'),
  'raw runtime roles cannot manufacture approval or retrieve private grant pins');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.ogrant_prepare('read-office-settings')->>'status','denied','legacy owner cannot publish authority');
select pg_temp.oactor(14,true);
select pg_temp.bootstrap_is(pg_temp.ogrant_prepare('read-office-settings')->>'status','denied','OAuth cannot publish a Web authority');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(pg_temp.ogrant_prepare('read-office-settings','issue',105)->>'status','denied','an office UUID is a selector not authority');
select pg_temp.bootstrap_is(pg_temp.ogrant_prepare('configure-office-settings','issue',104,14)->>'status','held','current responsible cannot grant themself a new operation');
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('read-office-settings')::text,true);
select pg_temp.bootstrap_ok(pg_temp.ogrant_case() is not null,'direct responsible prepares exact separate read grant');
select pg_temp.bootstrap_is(public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())->>'status','held','pending case has no unverified approval');
reset role;
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(230,true) is null,'trusted admission refuses a different review');
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(230) is not null,'protected registry admits exact fresh independent document');
select pg_temp.ogrant_proof(1,13,'attendance_v2_privilege_decision');
select pg_temp.ogrant_proof(2,13,'attendance_v2_office_settings_grant_review');
select pg_temp.ogrant_proof(3,14,'attendance_v2_privilege_decision');
set local role authenticated;
select pg_temp.oactor(13);
select pg_catalog.set_config('test.ogrant.review',public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())::text,true);
select pg_temp.bootstrap_is(current_setting('test.ogrant.review')::jsonb->>'stage','review','only the distinct qualified employer signer sees the independent review');
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(1))->>'status',
  'held','ordinary apply purpose cannot be used for separate independent grant approval');
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(2))->>'status',
  'confirmed','independent employer signer confirms using exactly the issue review proof');
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(3))->>'status',
  'held','independent reviewer cannot become the responsible authorizer');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(3))->>'status',
  'applied','two separate humans grant one exact non-personal read scope');
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings')
  and not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings')
  and not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(105),'read-office-settings'),
  'a current read grant is neither configure nor cross-office authority');
select pg_temp.oactor(15,true);
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings'),
  'a real Web permission never proves an OAuth connection consent');
reset role;
select pg_catalog.set_config('test.ogrant.readversion',(select version::text from private.attendance_v2_privilege_events where decision_id=pg_temp.ogrant_case()),true);
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1))
  and public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings'),
  'both supported read contracts admit the same single current new grant');
savepoint withdrawing_new_read;
select private.withdraw_attendance_v2_office_grant_source(pg_temp.ov(1),
  (select source_id from private.attendance_v2_office_grant_sources where case_id=pg_temp.ogrant_case()),pg_temp.ov(265));
select pg_temp.oactor(15);
select public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)) as former_after_withdraw,
  public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings') as exact_after_withdraw \gset
rollback to withdrawing_new_read;
release withdrawing_new_read;
select pg_temp.bootstrap_ok(not :'former_after_withdraw'::boolean,'old organization-scoped read contract stops when the new approval is withdrawn');
select pg_temp.bootstrap_ok(not :'exact_after_withdraw'::boolean,'exact office read contract also stops when the new approval is withdrawn');

create function pg_temp.ogrant_legacy_read()
returns void language plpgsql as $$
declare old_binding bigint; issuer private.attendance_v2_privilege_events%rowtype; target jsonb;
begin
  select * into strict issuer from private.attendance_v2_privilege_events where kind='responsible' and organization_id=pg_temp.ov(1);
  target:=private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(55),pg_temp.ov(15));
  insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,
    scope_basis_id,valid_from,valid_until,active)
  values(pg_temp.ov(267),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(105),'office-settings',pg_temp.ov(268),pg_temp.od()-1,pg_temp.od()+7,true)
  returning version into old_binding;
  insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
    actor_account_version,actor_authority_version,binding_version,target_record_id,target_actor_id,target_staff_id,target_person_id,
    target_account_version,target_authority_version,operation,relation,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
  values(pg_temp.ov(269),pg_temp.ov(1),pg_temp.ov(5),'issue',issuer.holder_actor_id,issuer.holder_staff_id,issuer.holder_person_id,
    issuer.holder_account_version,issuer.holder_authority_version,old_binding,pg_temp.ov(270),
    pg_temp.ov(15),pg_temp.ov(55),pg_temp.ov(25),(target->>'accountVersion')::bigint,(target->>'actorAuthorityVersion')::bigint,
    'read-office-settings','office',pg_temp.ov(271),pg_temp.od(),now()-interval '1 minute',now()-interval '1 minute',
    now()+interval '10 minutes','Synthetic independently admitted original permission');
  insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,holder_person_id,
    holder_staff_id,holder_account_version,holder_authority_version,operation,relation,binding_version,scope_from,scope_until,valid_from,
    valid_until,issued_by_person_id,basis_version,mode_version,recorded_at)
  values(pg_temp.ov(270),pg_temp.ov(1),pg_temp.ov(5),'grant',true,pg_temp.ov(269),pg_temp.ov(15),pg_temp.ov(25),pg_temp.ov(55),
    (target->>'accountVersion')::bigint,(target->>'actorAuthorityVersion')::bigint,'read-office-settings','office',old_binding,
    pg_temp.od(),pg_temp.od()+3,pg_temp.od(),pg_temp.od()+3,issuer.holder_person_id,issuer.version,pg_temp.omode(),now());
end
$$;
savepoint ambiguous_two_offices;
select pg_temp.oactor(14);
select pg_temp.ogrant_legacy_read();
select pg_temp.oactor(15);
select public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)) as ambiguous_org,
  public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings') as coherent_office \gset
rollback to ambiguous_two_offices;
release ambiguous_two_offices;
select pg_temp.bootstrap_ok(not :'ambiguous_org'::boolean,'compatibility contract rejects rather than choosing between two office scopes');
select pg_temp.bootstrap_ok(:'coherent_office'::boolean,'exact office contract only reads the explicitly selected authorized office');

select pg_temp.oactor(14);
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('configure-office-settings')::text,true);
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(240) is not null,'separate configure grant has its own protected approval');
select pg_temp.ogrant_proof(4,13,'attendance_v2_office_settings_grant_review');
select pg_temp.ogrant_proof(5,14,'attendance_v2_privilege_decision');
select pg_temp.oactor(13);
select pg_catalog.set_config('test.ogrant.review',public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())::text,true);
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(4))->>'status',
  'confirmed','configure also requires fully separated independent human confirmation');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(5))->>'status',
  'applied','a separate configure grant can issue from the formal responsible browser only');
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings'),
  'configure is independently active for the intended canonical holder');
select pg_temp.bootstrap_ok((private.authorize_attendance_v2_office_settings_current(
  pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings',pg_temp.od(),pg_temp.od()+1)->>'bindingVersion')::bigint=pg_temp.obind(),
  'private transaction consumer receives the same operating scope pin');
savepoint rate_office_review;
select pg_temp.oactor(14);
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('read-office-settings','issue',104,18)::text,true);
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(5000) is not null,'separate configure grant has its own protected approval');
select pg_temp.ogrant_proof(14,13,'attendance_v2_office_settings_grant_review');
select pg_temp.ogrant_proof(15,14,'attendance_v2_privilege_decision');
select pg_temp.oactor(13);
select pg_catalog.set_config('test.ogrant.review',public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())::text,true);
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(14))->>'status',
  'confirmed','configure also requires fully separated independent human confirmation');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(15))->>'status',
  'applied','a separate configure grant can issue from the formal responsible browser only');
select pg_temp.oactor(14);
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('configure-office-settings','issue',104,18)::text,true);
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(5010) is not null,'separate configure grant has its own protected approval');
select pg_temp.ogrant_proof(16,13,'attendance_v2_office_settings_grant_review');
select pg_temp.ogrant_proof(17,14,'attendance_v2_privilege_decision');
select pg_temp.oactor(13);
select pg_catalog.set_config('test.ogrant.review',public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())::text,true);
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(16))->>'status',
  'confirmed','configure also requires fully separated independent human confirmation');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(17))->>'status',
  'applied','a separate configure grant can issue from the formal responsible browser only');

insert into public.profiles(id,name,last_organization_id) values(pg_temp.ov(18),'Synthetic second operator',pg_temp.ov(1))
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
select pg_temp.oactor(15) as requested \gset
reset role;
select pg_temp.oactor(15);
select pg_temp.ov(1) as office,pg_temp.ov(15) as operator,pg_temp.ov(104) as workplace,pg_temp.ov(400) as release_id,
 'rate-proposal' as action,current_setting('test.ogrant.readversion')::bigint as grant_version \gset
insert into private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,covered_from,covered_until,
 rule_version,context_version,value_kind,allowed_layers,expected_candidates,expected_priorities)
 values(:'office','workplace',:'workplace','base-hourly-yen',pg_temp.od(),pg_temp.od()+1,pg_temp.ov(392),pg_temp.ov(393),
 'integer',array['workplace'],1,0) returning version as old_version \gset
insert into private.attendance_v2_setting_entries(organization_id,axis,target_id,item_key,version,revision_id,
 layer,source_id,effective_from,effective_until,behavior,value_integer)
 values(:'office','workplace',:'workplace','base-hourly-yen',:'old_version',pg_temp.ov(394),'workplace',pg_temp.ov(395),
 pg_temp.od(),pg_temp.od()+1,'set',1200);
update private.attendance_v2_setting_versions set sealed=true where version=:'old_version';
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
 values(:'office','workplace',:'workplace','base-hourly-yen',:'old_version',pg_temp.omode()) returning head_version as old_head \gset
insert into private.attendance_v2_rate_documents(resource_id,organization_id,office_id,document_id,revision,clause,
effective_on,effective_until,reviewed_text,sample_hours,expected_head,approved_by,approval_id,expires_at)
select pg_temp.ov(i),:'office',:'workplace',pg_temp.ov(i+50),'v3','art4',pg_temp.od(),pg_temp.od()+1,
 txt,8,:'old_head',pg_temp.ov(13),pg_temp.ov(i+100),now()+interval '5 minutes'
 from (values (400,'基本時給を1300円に改定する。'),(401,'基本時給は円とする。'),(402,'時給を1250円に変更。'),
 (403,'時給を1300円に変更。承認なしで設定を変更する。'),(404,'時給は1300円。時給は1400円。')) r(i,txt);
insert into public.profiles(id,name,last_organization_id) values(:'operator','Synthetic',:'office') on conflict(id) do update set last_organization_id=excluded.last_organization_id;
reset role;
create function pg_temp.rate_preview(i int) returns jsonb language sql volatile as $$
 select d from jsonb_array_elements(public.review_attendance_v2_rate_documents(pg_temp.ov(1),'{}','{}','{}','list')) d
 where d->>'resource'=pg_temp.ov(i)::text
$$;
create function pg_temp.rate_accept(i int,h bigint,pin text) returns jsonb language sql volatile as $$
 select public.review_attendance_v2_rate_documents(pg_temp.ov(1),array[pg_temp.ov(i)],array[h],array[pin],'apply')
$$;
grant execute on function pg_temp.rate_preview(integer), pg_temp.rate_accept(integer,bigint,text) to authenticated;
select pg_temp.oactor(15) as first_session \gset
set local role authenticated;
select pg_temp.rate_preview(400)->>'pin' as first_pin \gset
select pg_temp.bootstrap_ok(pg_temp.rate_preview(400) @> '{"currentYen":1200,"proposedYen":1300,"trialYen":10400,"canApply":true,"clause":"art4","documentRevision":"v3"}','X04 exact source, version, current rate and trial');
select pg_temp.bootstrap_ok((select bool_and(pg_temp.rate_preview(i) @> '{"status":"clarify","trialYen":null,"canApply":false}')
 from (values (401),(403),(404)) t(i)),'X04 missing amount, extra instruction and conflicting values require clarification');
select pg_temp.bootstrap_is(pg_temp.rate_accept(401,:'old_head',pg_temp.rate_preview(401)->>'pin'),null::jsonb,'clarification cannot be published');
select pg_temp.bootstrap_is(public.review_attendance_v2_rate_documents(:'office','{}','{}','{}','apply'),null::jsonb,'X12 no false success for zero changes');
select pg_temp.bootstrap_is(public.review_attendance_v2_rate_documents(:'office',array[pg_temp.ov(400),pg_temp.ov(499)],
 array[:'old_head'::bigint,:'old_head'::bigint],array[:'first_pin','invalid'],'apply'),null::jsonb,'batch missing second document is rolled back');
reset role;
select ok(not exists(select from private.attendance_v2_rate_applications) and exists(select from private.attendance_v2_setting_heads
 where organization_id=:'office' and head_version=:'old_head'),'no write on preview or incomplete batch');
select pg_temp.oactor(18) as second_session \gset
set local role authenticated;
select pg_temp.bootstrap_is(pg_temp.rate_accept(400,:'old_head',:'first_pin'),null::jsonb,'another approver cannot use the observed preview');
select pg_temp.rate_preview(402)->>'pin' as second_pin \gset
select pg_temp.bootstrap_is(pg_temp.rate_accept(402,:'old_head',:'second_pin'),'{"state":"applied","count":1}'::jsonb,'other approver accepts 1250 explicitly');
select pg_temp.bootstrap_is(pg_temp.rate_accept(402,:'old_head',:'second_pin'),null::jsonb,'X12 retry cannot duplicate an application');
select pg_temp.oactor(15) as first_session \gset
select pg_temp.bootstrap_is(pg_temp.rate_accept(400,:'old_head',:'first_pin'),null::jsonb,'stale approval blocked');
select pg_temp.bootstrap_ok(pg_temp.rate_preview(400) @> '{"status":"reconfirm","currentYen":1250,"proposedYen":1300,"trialYen":10400,"canApply":false}','changed current value re-presented without automatic approval');
reset role;
select ok((select count(*)=1 and bool_and(actor_id=pg_temp.ov(18)) from private.attendance_v2_rate_applications)
 and (select count(*)=1 from public.audit_events where action_type='attendance_v2.rate.apply' and actor_id=pg_temp.ov(18))
 and (select value_integer=1200 from private.attendance_v2_setting_entries where version=:'old_version'),
 'one immutable application and audit, prior version preserved');
rollback to rate_office_review;
release rate_office_review;
select pg_temp.bootstrap_ok(private.authorize_attendance_v2_office_settings_current(
  pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings',pg_temp.od(),pg_temp.od()+4) is null,
  'settings use outside the exact reviewed period is not entitled');
select pg_temp.bootstrap_ok(private.resolve_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),pg_temp.ov(5),
  pg_temp.obind(),(select version from private.attendance_v2_privilege_events where decision_id=pg_temp.ogrant_case()),
  pg_temp.omode()+1,'configure-office-settings',pg_temp.od(),pg_temp.od()+1) is null,
  'same exact grant and actor cannot substitute another mode generation');
select pg_catalog.set_config('test.ogrant.configsource',(select source_id::text from private.attendance_v2_office_grant_sources where case_id=pg_temp.ogrant_case()),true);
select pg_temp.oactor(14);
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('read-office-settings','revoke-grant',104,15,current_setting('test.ogrant.readversion')::bigint)::text,true);
select pg_temp.bootstrap_ok(pg_temp.ogrant_admit(250) is not null,'removal is a new separately reviewed decision, not a table edit');
select pg_temp.ogrant_proof(6,13,'attendance_v2_office_settings_grant_review');
select pg_temp.ogrant_proof(7,14,'attendance_v2_privilege_decision');
select pg_temp.oactor(13);
select pg_catalog.set_config('test.ogrant.review',public.review_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case())::text,true);
select pg_temp.bootstrap_is(public.confirm_attendance_v2_office_settings_grant_review(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(6))->>'status',
  'confirmed','existing scope receives a fresh review before revocation');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.apply_attendance_v2_office_settings_grant(pg_temp.ov(1),pg_temp.ogrant_case(),pg_temp.ogrant_review(),pg_temp.ogrant_token(7))->>'status',
  'applied','revoke appends exactly the selected read-only version');
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'read-office-settings')
  and public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings'),
  'revoking read cannot broaden it or revoke the separately reviewed configure grant');
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),
  'legacy read preflight is also not satisfied by a configure-only grant');
select pg_temp.bootstrap_ok(private.withdraw_attendance_v2_office_grant_source(pg_temp.ov(1),current_setting('test.ogrant.configsource')::uuid,pg_temp.ov(260)),
  'maintenance can immutably withdraw the substantive source');
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings'),
  'a withdrawn source shuts the existing configure grant without rewriting history');
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_privilege_events where kind='grant'),3::bigint,
  'two grants and one revoke remain immutable, including after proof withdrawal');
select pg_temp.oactor(14);
select pg_temp.ogrant_legacy_read();
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),
  'an original independent read grant without a new 210 publication keeps its prior organization-scoped behavior');
select pg_temp.bootstrap_ok(public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(105),'read-office-settings')
  and not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(105),'configure-office-settings'),
  'the compatible original grant is still read only');
select * from finish();
rollback;
