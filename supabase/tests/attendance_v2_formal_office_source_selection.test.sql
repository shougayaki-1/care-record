-- #284 exact formal office settings, synthetic and rollback-only.
-- First construct the #510 antecedent by using its approval APIs, not invented grants.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select no_plan();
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
from pg_catalog.generate_series(11,17) i;
insert into public.organizations(id,name) values (pg_temp.ov(1),'Synthetic 206 workspace'),(pg_temp.ov(2),'Synthetic alternate');
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.ov(i+110),pg_temp.ov(1),pg_temp.ov(i),case when i=15 then 'owner' else 'member' end
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'fixture-208-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values(pg_temp.ov(91)::text,'fixture-208-alt',pg_temp.ov(11),now(),now()+interval '1 hour');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(1),'formal');
insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(80)
from pg_catalog.generate_series(13,15) i;
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.ov(5),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(81));
insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+40),pg_temp.ov(5),pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(82)
from pg_catalog.generate_series(13,15) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(a),'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83)
from pg_catalog.generate_series(13,15) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) f(k,j,a)
union all select 'employer',pg_temp.ov(5),pg_temp.ov(5),null,null,'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83);

-- Synthesize a completed independent #509 onboarding issue. Its source
-- workflow is covered separately by attendance_v2_identity_onboarding.test.sql.
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.ov(i+20),pg_temp.ov(1),pg_temp.ov(i),'Synthetic onboarding worker' from (values (13),(14),(15)) x(i);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(o),pg_temp.ov(l),pg_temp.ov(c),
  'approved',pg_temp.od()-1,pg_temp.od()+8,now()-interval '4 hours',now()-interval '3 hours',pg_temp.ov(11),pg_temp.ov(86)
from pg_catalog.generate_series(13,15) i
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
select pg_temp.oactor(14);
select pg_catalog.set_config('test.ogrant.case',pg_temp.ogrant_prepare('read-office-settings')::text,true);
reset role;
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
select pg_temp.bootstrap_ok(private.authorize_attendance_v2_office_settings_current(
  pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings',pg_temp.od(),pg_temp.od()+4) is null,
  'settings use outside the exact reviewed period is not entitled');
select pg_temp.bootstrap_ok(private.resolve_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),pg_temp.ov(5),
  pg_temp.obind(),(select version from private.attendance_v2_privilege_events where decision_id=pg_temp.ogrant_case()),
  pg_temp.omode()+1,'configure-office-settings',pg_temp.od(),pg_temp.od()+1) is null,
  'same exact grant and actor cannot substitute another mode generation');
-- Preconditions above really issued separate operations through 210. Keep their
-- IDs distinct and use the configured authoritative office, not organizations.id.
select pg_catalog.set_config('test.source.configversion',(select version::text from private.attendance_v2_privilege_events where decision_id=pg_temp.ogrant_case()),true);
select pg_catalog.set_config('test.source.configadmission',(select source_id::text from private.attendance_v2_office_grant_sources where case_id=pg_temp.ogrant_case()),true);
create function pg_temp.srecord(i int, val text, lo int, hi int, head bigint default null, replaces bigint default null,
  grant_ref bigint default null, office int default 104) returns uuid language sql as $$
  select private.record_attendance_v2_office_source_decision(pg_temp.ov(1),pg_temp.ov(office),pg_temp.ov(5),pg_temp.obind(),
    coalesce(grant_ref,current_setting('test.source.configversion')::bigint),pg_temp.omode(),
    (select version from private.attendance_v2_privilege_events where kind='responsible' and holder_actor_id=pg_temp.ov(14)),
    pg_temp.ov(i),pg_temp.ov(i+300),now()-interval '1 minute',pg_catalog.clock_timestamp()+interval '5 minutes',
    'Synthetic office',val,pg_temp.od()+lo,pg_temp.od()+hi,head,replaces)
$$;
create function pg_temp.sdecision() returns uuid language sql stable as $$select current_setting('test.source.decision')::uuid$$;
create function pg_temp.sreview() returns uuid language sql stable as $$select current_setting('test.source.review')::uuid$$;
create function pg_temp.stoken(n int) returns text language sql immutable as $$select pg_catalog.lpad(n::text,43,'s')$$;
create function pg_temp.sproof(n int, purpose text default 'attendance_v2_office_source_selection_decision', p_i int default 15,
  p_session text default null) returns void language sql as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id)
  values(pg_temp.ov(p_i),coalesce(p_session,'fixture-208-'||p_i),purpose,pg_catalog.encode(extensions.digest(pg_temp.stoken(n),'sha256'),'hex'),clock_timestamp()+interval '5 minutes',
    pg_temp.ov(1),pg_temp.sdecision(),pg_temp.sreview())
$$;
create function pg_temp.sapply(n int, p_review uuid default null) returns text language sql as $$
  select public.apply_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision(),coalesce(p_review,pg_temp.sreview()),pg_temp.stoken(n))->>'status'
$$;
create function pg_temp.sapprove(n int) returns text language sql as $$
  select public.approve_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision(),pg_temp.sreview(),pg_temp.stoken(n))->>'status'
$$;
create function pg_temp.sapproved(n int) returns text language plpgsql as $$
begin
  perform pg_temp.sproof(n,'attendance_v2_office_source_selection_decision',14);
  perform pg_temp.oactor(14);
  return pg_temp.sapprove(n);
end
$$;
create function pg_temp.sread(d int default 0, office int default 104, org int default 1) returns jsonb language sql as $$
  select public.read_attendance_v2_office_source_selection(pg_temp.ov(org),pg_temp.ov(office),pg_temp.od()+d)
$$;
grant execute on function pg_temp.sdecision(),pg_temp.sreview(),pg_temp.stoken(int),pg_temp.sapply(int,uuid),pg_temp.sapprove(int),pg_temp.sread(int,int,int) to authenticated;
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_office_source_revisions),0::bigint,'no seeded office source setting');
select pg_temp.bootstrap_ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and c.relname like 'attendance_v2_office_source_%' and c.relkind='r'
    and (not c.relrowsecurity or not c.relforcerowsecurity or pg_catalog.has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE'))),
  'the source tables are forced RLS with no runtime table privileges');
-- The deferred link check runs after the browser writer has returned to
-- its request role. Only the exact fixed-path trigger from migration 336
-- may be a definer; no private function, including that guard, is granted
-- direct EXECUTE (PUBLIC, inherited access, and the four runtime roles).
select pg_temp.bootstrap_ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and p.proname like '%attendance_v2_office_source_%'
    and (pg_catalog.has_function_privilege(r.role_name,p.oid,'EXECUTE')
      or exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE')
      or (p.prosecdef and not (
        p.oid is not distinct from pg_catalog.to_regprocedure('private.attendance_v2_office_source_offer_link_guard()')::oid
        and p.prorettype='pg_catalog.trigger'::regtype
        and p.proconfig is not distinct from array['search_path=""']
        and exists(select 1 from pg_catalog.pg_trigger t
          where t.tgfoid=p.oid and t.tgname='attendance_v2_office_source_offer_link_at_commit'
            and t.tgrelid='private.attendance_v2_office_source_decisions'::regclass
            and t.tgconstraint<>0 and t.tgtype=5 -- ROW (1), AFTER INSERT (4)
            and t.tgdeferrable and t.tginitdeferred and t.tgenabled='O'))))),
  'private source resolver, reviewed authority paths and the deferred guard all deny runtime EXECUTE');
set local role authenticated;
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(pg_temp.sread(),' {"status":"denied"}'::jsonb,'responsible appointment alone cannot read the setting');
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sread()->>'status','unconfigured','authorized empty office is actually unconfigured, not denied or zero');
select pg_temp.bootstrap_is(pg_temp.sread(0,104,2),'{"status":"denied"}'::jsonb,'another organization discloses nothing');
select pg_temp.bootstrap_is(pg_temp.sread(0,1),'{"status":"denied"}'::jsonb,'workspace ID is not an office');
select pg_temp.oactor(15,true);
select pg_temp.bootstrap_is(pg_temp.sread(),'{"status":"denied"}'::jsonb,'OAuth cannot reuse the Web allowlist');
reset role;
select pg_temp.bootstrap_ok(pg_temp.srecord(271,'clock',-1,1) is null,'retroactive settings do not create even a review');
select pg_temp.bootstrap_ok(pg_temp.srecord(272,'clock',1,2,null,null,null,1) is null,'unknown office rejects a decision');
select pg_temp.bootstrap_ok(pg_temp.srecord(273,'clock',1,2,null,null,current_setting('test.ogrant.readversion')::bigint) is null,
  'read grant cannot back a setting change');
select pg_temp.bootstrap_ok(pg_temp.srecord(274,'synthetic-unknown',1,2) is null,'unsupported value is not a rule');
select pg_catalog.set_config('test.source.decision',pg_temp.srecord(275,'manual',1,2)::text,true);
select pg_catalog.set_config('test.source.review',(select review_id::text from private.attendance_v2_office_source_decisions where decision_id=pg_temp.sdecision()),true);
select pg_temp.bootstrap_ok(pg_temp.sdecision() is not null,'exact future window and named separate approver are admitted');
select pg_temp.sproof(31,'attendance_v2_privilege_decision');
select pg_temp.sproof(32,'attendance_v2_office_source_selection_decision',15,'fixture-208-other');
select pg_temp.sproof(33);
select pg_temp.sproof(37,'attendance_v2_office_source_selection_decision',14);
select pg_temp.sproof(38,'attendance_v2_office_source_selection_decision',14,'fixture-208-other');
-- The responsible person stays valid throughout; losing the distinct holder's
-- exact organization membership OR active assignment must still hide the
-- whole reviewed proposal, before consuming any password proof.
update public.organization_members set organization_id=pg_temp.ov(2) where organization_id=pg_temp.ov(1) and user_id=pg_temp.ov(15);
set local role authenticated;
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision()),'{"status":"denied"}'::jsonb,
  'a configure holder losing membership hides the ticket even from its still-current reviewer');
select pg_temp.bootstrap_is(pg_temp.sapprove(37),'denied','missing writer membership blocks independent confirmation before reauth');
reset role;
update public.organization_members set organization_id=pg_temp.ov(1) where organization_id=pg_temp.ov(2) and user_id=pg_temp.ov(15);
update public.staffs set archived_at=now() where id=pg_temp.ov(35);
set local role authenticated;
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision()),'{"status":"denied"}'::jsonb,
  'a configure holder losing the actual canonical assignment hides the ticket');
select pg_temp.bootstrap_is(pg_temp.sapprove(37),'denied','stale actual assignment blocks independent confirmation before reauth');
reset role;
update public.staffs set archived_at=null where id=pg_temp.ov(35);
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_office_source_confirmations),0::bigint,'ineligible approval left no confirmation');
select pg_temp.bootstrap_ok((select used_at is null from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.stoken(37),'sha256'),'hex')),
  'ineligible approval did not consume the named approver proof');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision())->>'status','held',
  'a protected document UUID is not an independent approval');
select pg_temp.bootstrap_is(pg_temp.sapply(33),'held','a real configure proof cannot change settings before distinct approval');
select pg_temp.bootstrap_is(pg_temp.sapprove(33),'denied','the configure holder cannot approve their own proposal');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision())->'review'->>'stage','approve',
  'the named legal-employer responsible person sees the exact approval stage');
select pg_temp.bootstrap_is(pg_temp.sapply(37),'denied','responsible person cannot apply on behalf of the assigned writer');
select pg_temp.bootstrap_is(pg_temp.sapprove(38),'held','responsible person proof does not transfer from another session');
select pg_temp.bootstrap_is(pg_temp.sapprove(37),'confirmed','the independently authenticated responsible person approves this exact proposal');
select pg_temp.bootstrap_is(pg_temp.sapprove(37),'held','responsible confirmation cannot be replayed');
reset role;
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_office_source_revisions),0::bigint,'approval does not create a setting');
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_office_source_confirmations),1::bigint,'one immutable approval stored separately');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sapply(37),'held','approver proof cannot be reused by the configure holder');
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.sdecision())->'review'->>'sourceSelection',
  'manual','the immutable proposed value comes from a protected review, not a browser parameter');
select pg_temp.bootstrap_is(pg_temp.sapply(31),'held','ordinary permission proof cannot approve the new purpose');
select pg_temp.bootstrap_is(pg_temp.sapply(32),'held','another browser session proof is not accepted');
select pg_temp.bootstrap_is(pg_temp.sapply(33,pg_temp.ov(999)),'denied','a different review reference is denied');
select pg_temp.bootstrap_is(pg_temp.sapply(33),'applied','exact and unexpired proof saves the reviewed value once');
select pg_temp.bootstrap_is(pg_temp.sapply(33),'held','a replay cannot add a second edition');
select pg_temp.bootstrap_is(pg_temp.sread()->>'status','unconfigured','future effective day is not shifted to registration day');
select pg_temp.bootstrap_is(pg_temp.sread(1)->>'sourceSelection','manual','the first effective day resolves only the recorded source');
select pg_temp.bootstrap_is(pg_temp.sread(2)->>'status','unconfigured','exclusive end day is not covered');
select pg_temp.bootstrap_ok(not (pg_temp.sread(1)->'history'->0 ?| array['approverPersonId','approvalBasisId','grantVersion']),
  'nonpersonal reader returns no approval identities or authority pins');
reset role;
select pg_catalog.set_config('test.source.first',(select revision::text from private.attendance_v2_office_source_revisions where decision_id=pg_temp.sdecision()),true);
select pg_temp.bootstrap_ok(not private.withdraw_attendance_v2_office_source_decision(pg_temp.ov(1),pg_temp.sdecision(),pg_temp.ov(297)),
  'withdrawal cannot reverse a published setting');
select pg_temp.bootstrap_ok(pg_temp.srecord(276,'clock',0,2,current_setting('test.source.first')::bigint) is null,
  'ambiguous partly overlapping periods cannot be manufactured');
select pg_temp.bootstrap_ok(pg_temp.srecord(277,'clock',1,3,current_setting('test.source.first')::bigint,current_setting('test.source.first')::bigint) is null,
  'replacing one fixed interval cannot silently widen it');
select pg_temp.bootstrap_ok(pg_temp.srecord(278,'clock',1,2,null,current_setting('test.source.first')::bigint) is null,
  'the reviewed compare-and-swap must match the current head');
select pg_catalog.set_config('test.source.decision',pg_temp.srecord(279,'clock',1,2,current_setting('test.source.first')::bigint,current_setting('test.source.first')::bigint)::text,true);
select pg_catalog.set_config('test.source.review',(select review_id::text from private.attendance_v2_office_source_decisions where decision_id=pg_temp.sdecision()),true);
select pg_temp.sproof(34);
select pg_temp.bootstrap_is(pg_temp.sapproved(39),'confirmed','the separate future replacement receives independent approval');
select pg_catalog.set_config('test.source.parallel',pg_temp.srecord(280,'care_records',2,3,current_setting('test.source.first')::bigint)::text,true);
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sapply(34),'applied','a separately approved exact future window replacement is appended');
select pg_temp.bootstrap_is(pg_temp.sread(1)->>'sourceSelection','clock','current source resolves the new approved immutable revision');
select pg_temp.bootstrap_is(pg_temp.sread(1)->'history'->1->>'sourceSelection','manual','previous source retained with its original receipt');
select pg_temp.bootstrap_is(public.review_attendance_v2_office_source_selection(pg_temp.ov(1),current_setting('test.source.parallel')::uuid)->>'status','held',
  'second preparation with the same prior head cannot apply after the first wins');
reset role;
select pg_catalog.set_config('test.source.second',(select max(revision)::text from private.attendance_v2_office_source_revisions),true);
select pg_catalog.set_config('test.source.decision',pg_temp.srecord(281,'care_records',2,3,current_setting('test.source.second')::bigint)::text,true);
select pg_catalog.set_config('test.source.review',(select review_id::text from private.attendance_v2_office_source_decisions where decision_id=pg_temp.sdecision()),true);
select pg_temp.sproof(35);
select pg_temp.bootstrap_is(pg_temp.sapproved(40),'confirmed','a confirmed proposal can still be independently withdrawn before application');
select pg_temp.bootstrap_ok(private.withdraw_attendance_v2_office_source_decision(pg_temp.ov(1),pg_temp.sdecision(),pg_temp.ov(298)),
  'protected withdrawal invalidates only a still pending approval');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sapply(35),'held','a still-valid password proof cannot override withdrawn evidence');
select pg_temp.bootstrap_is(pg_temp.sread(2)->>'status','unconfigured','withdrawn future value is not visible');
reset role;
select pg_catalog.set_config('test.source.decision',pg_temp.srecord(282,'care_records',2,3,current_setting('test.source.second')::bigint)::text,true);
select pg_catalog.set_config('test.source.review',(select review_id::text from private.attendance_v2_office_source_decisions where decision_id=pg_temp.sdecision()),true);
select pg_temp.sproof(36);
select pg_temp.bootstrap_is(pg_temp.sapproved(41),'confirmed','the adjacent version receives its own independent approval');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sapply(36),'applied','an independent adjacent policy is applied without touching the previous day');
select pg_temp.bootstrap_is(pg_temp.sread(2)->>'sourceSelection','care_records','adjacent day resolves its own rule');
reset role;
select pg_temp.bootstrap_is(private.resolve_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(104),
  pg_temp.od()+1,pg_temp.od()+3,pg_temp.omode()),'{"status":"held"}'::jsonb,'#288 periods spanning two settings never choose a winner');
select pg_temp.bootstrap_is(private.resolve_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(104),
  pg_temp.od()+1,pg_temp.od()+2,pg_temp.omode())->>'selectionRevision',current_setting('test.source.second'),
  '#288 single date consumes the same pinned revision as Web');
select pg_temp.bootstrap_is(private.resolve_attendance_v2_office_source_selection(pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(104),
  pg_temp.od()+1,pg_temp.od()+2,pg_temp.omode()+1),'{"status":"held"}'::jsonb,'unexpected mode epoch rejects the private read');
select pg_temp.bootstrap_is((select count(*) from public.audit_events where action_type='attendance_v2.office_source.applied'),3::bigint,
  'one event per applied revision; revoked/stale attempts did not write or consume');
select pg_temp.bootstrap_is((select count(*) from public.audit_events where action_type='attendance_v2.office_source.approved'),4::bigint,
  'approval audit records distinct authorized humans, including separately withdrawn proposals');
select pg_temp.bootstrap_ok((select used_at is null from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.stoken(35),'sha256'),'hex')),
  'withdrawn case does not consume the password proof');
select pg_temp.bootstrap_ok(private.withdraw_attendance_v2_office_grant_source(pg_temp.ov(1),current_setting('test.source.configadmission')::uuid,pg_temp.ov(299)),
  'the configure authorization is independently withdrawn by 210');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_authority(pg_temp.ov(1),pg_temp.ov(104),'configure-office-settings')
  and pg_temp.sread(1)->>'sourceSelection'='clock','write revocation leaves separately authorized formal read unaltered');
reset role;
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.ov(1);
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.sread(1),'{"status":"denied"}'::jsonb,'emergency stop closes the nonpersonal Web source');
reset role;
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_office_source_revisions),3::bigint,'stopping preserves all registered revisions');
select * from finish();
rollback;
