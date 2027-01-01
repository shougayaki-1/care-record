-- #510 first office and recovery, only isolated synthetic evidence.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(78);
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
select pg_catalog.set_config('test.bootstrap.mode',pg_temp.omode()::text,true);
-- Production never seeds handoffs. This fixture uses the actual maintenance
-- admission function; recovery requires its own fresh evidence and authority.
create function pg_temp.bootstrap_handoff(p_action text,p_target int,p_binding bigint,p_id int,p_basis int,p_review_basis int)
returns private.attendance_v2_privilege_bootstrap_intakes language sql as $$
  select row(pg_temp.ov(p_id),pg_temp.ov(1),pg_temp.ov(118),10001,'formal',p_action,p_binding,case when p_action='recover' then (select max(version) from private.attendance_v2_privilege_events where kind='responsible') end,pg_temp.omode(),pg_temp.ov(104),
    pg_temp.ov(53),pg_temp.ov(13),pg_temp.ov(p_target+40),pg_temp.ov(p_target),
    pg_catalog.jsonb_build_object('identity',private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(53),pg_temp.ov(13)),
      'assignmentVersion',(select max(version) from private.attendance_v2_identity_revisions where entity_id=pg_temp.ov(93))),
    pg_catalog.jsonb_build_object('identity',private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(p_target+40),pg_temp.ov(p_target)),
      'assignmentVersion',(select max(version) from private.attendance_v2_identity_revisions where entity_id=pg_temp.ov(p_target+80))),
    pg_temp.ov(11),pg_temp.ov(21),a.attestation_id,a.version,
    pg_temp.ov(12),pg_temp.ov(22),f.attestation_id,f.version,pg_temp.ov(p_basis),pg_temp.ov(p_review_basis),
    'Synthetic employer','Synthetic office','Synthetic responsible person',pg_temp.od()+4,session_user,
    clock_timestamp(),clock_timestamp()+interval '20 minutes')::private.attendance_v2_privilege_bootstrap_intakes
  from lateral (select o.attestation_id,o.version from private.attendance_v2_onboarding_operator_attestations o
    where o.actor_id=pg_temp.ov(11) order by o.version desc limit 1) a
  cross join lateral (select o.attestation_id,o.version from private.attendance_v2_onboarding_operator_attestations o
    where o.actor_id=pg_temp.ov(12) order by o.version desc limit 1) f;
$$;
select pg_temp.bootstrap_is(private.admit_attendance_v2_privilege_bootstrap_intake(
  pg_temp.bootstrap_handoff('initial',14,null,120,111,112)),pg_temp.ov(120),'maintenance admits only the confirmed exact first handoff');
select pg_temp.bootstrap_ok(not pg_catalog.has_function_privilege('authenticated',
  'private.admit_attendance_v2_privilege_bootstrap_intake(private.attendance_v2_privilege_bootstrap_intakes)','EXECUTE'),
  'ordinary browser cannot admit its own handoff');


create function pg_temp.bprepare(p_action text default 'initial',p_target int default 14,p_binding bigint default null,
  p_org int default 1,p_evidence int default 111,p_mode bigint default null) returns jsonb language sql security definer set search_path='' as $$
  select private.prepare_attendance_v2_privilege_bootstrap(pg_temp.ov(p_org),p_binding,pg_temp.ov(104),p_action,
    coalesce(p_mode,current_setting('test.bootstrap.mode')::bigint),pg_temp.ov(53),pg_temp.ov(13),pg_temp.ov(p_target+40),pg_temp.ov(p_target),
    pg_temp.ov(p_evidence),pg_temp.od()+4,'Synthetic employer','Synthetic office','Synthetic responsible person','formal');
$$;
create function pg_temp.bootstrap_review_raw(p_scope uuid,p_case uuid,p_review uuid,p_token text,p_basis uuid)
returns jsonb language sql security definer set search_path='' as $$
  select private.attendance_v2_privilege_bootstrap_step(p_scope,p_case,p_review,p_token,'review',p_basis,'formal');
$$;
create function pg_temp.bootstrap_authorize_raw(p_legal int,p_recipient int,p_lane text,p_action text)
returns jsonb language sql security definer set search_path='' as $$
  select private.prepare_attendance_v2_privilege_bootstrap(pg_temp.ov(1),null,pg_temp.ov(104),p_action,
    current_setting('test.bootstrap.mode')::bigint,pg_temp.ov(p_legal+40),pg_temp.ov(p_legal),pg_temp.ov(p_recipient+40),pg_temp.ov(p_recipient),
    pg_temp.ov(111),pg_temp.od()+4,'Synthetic employer','Synthetic office','Synthetic responsible person',p_lane);
$$;
create function pg_temp.bcase() returns uuid language sql stable as $$select (current_setting('test.bootstrap.case')::jsonb->>'caseId')::uuid$$;
create function pg_temp.breview() returns uuid language sql stable as $$select (current_setting('test.bootstrap.review')::jsonb->>'reviewId')::uuid$$;
create function pg_temp.bdecision() returns uuid language sql stable as $$select (current_setting('test.bootstrap.registered')::jsonb->>'decisionId')::uuid$$;
create function pg_temp.btoken(n integer) returns text language sql immutable as $$select pg_catalog.lpad(n::text,43,'r')$$;
create function pg_temp.bproof(n integer,a integer,p text,d uuid,r uuid) returns void language sql as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id)
  values(pg_temp.ov(a),'fixture-208-'||a,p,pg_catalog.encode(extensions.digest(pg_temp.btoken(n),'sha256'),'hex'),now()+interval '4 minutes',pg_temp.ov(1),d,r);
$$;
grant execute on function pg_temp.bootstrap_review_raw(uuid,uuid,uuid,text,uuid),pg_temp.bootstrap_authorize_raw(int,int,text,text),pg_temp.bootstrap_is(anyelement,anyelement,text),pg_temp.bootstrap_ok(boolean,text),pg_temp.ov(int),pg_temp.od(),pg_temp.oactor(int,boolean,text),pg_temp.btoken(int),
  pg_temp.bprepare(text,int,bigint,int,int,bigint),pg_temp.bcase(),pg_temp.breview(),pg_temp.bdecision() to authenticated;

select pg_temp.bootstrap_ok(not pg_catalog.has_table_privilege('authenticated','private.attendance_v2_privilege_bootstrap_cases','INSERT')
  and not pg_catalog.has_function_privilege('mcp_import',
    'public.register_attendance_v2_privilege_bootstrap(uuid,uuid,uuid,text)','EXECUTE'),'registration tables/paths are not MCP or raw app writes');
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.bprepare()->>'status','denied','owner cannot stand in for an operational registrar');
select pg_temp.oactor(11,true);
select pg_temp.bootstrap_is(pg_temp.bprepare()->>'status','denied','OAuth cannot pretend to be the independent registrar');
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(pg_temp.bprepare('initial',14,null,2)->>'status','denied','platform attestation does not cross into a different organization');
select pg_temp.bootstrap_is(pg_temp.bprepare('initial',11)->>'status','held','registrar cannot become its own designated responsible person');
select pg_temp.bootstrap_is(pg_temp.bprepare('initial',14,null,1,111,current_setting('test.bootstrap.mode')::bigint+1)->>'status','held','a stale mode cannot prepare an initial case');
select pg_temp.bootstrap_is(pg_temp.bootstrap_authorize_raw(15,14,'formal','initial')->>'status','held',
  'another canonical employee, including owner, cannot stand in for authorized signer');
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(pg_temp.ov(1),pg_temp.ov(120))->>'status','denied',
  'explicit setup preparation does not fall back to an existing formal handoff');
select pg_temp.bootstrap_is(pg_temp.bootstrap_authorize_raw(13,14,'setup-only','recover')->>'status','denied',
  'recovery is not a setup operation');
reset role;
-- Controlled state changes in the isolated fixture, before any case exists.
-- Browser queries keep generic results while the pending protected handoff is unsafe.
update auth.users set banned_until=clock_timestamp()+interval '5 minutes' where id=pg_temp.ov(12);
set local role authenticated;
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_inbox(pg_temp.ov(1)),'{"status":"held"}'::jsonb,
  'independent reviewer inactivity returns no ready state, labels, or receipt');
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_prepare_from_intake(pg_temp.ov(1),pg_temp.ov(120))->>'status','denied',
  'same stale scope cannot prepare through a known opaque receipt');
reset role;
update auth.users set banned_until=null where id=pg_temp.ov(12);
select pg_catalog.set_config('test.bootstrap.original_metadata',(select raw_app_meta_data::text from auth.users where id=pg_temp.ov(12)),true);
update auth.users set raw_app_meta_data=jsonb_set(raw_app_meta_data,'{attendance_v2_onboarding,version}','9999999') where id=pg_temp.ov(12);
set local role authenticated;
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_inbox(pg_temp.ov(1)),'{"status":"held"}'::jsonb,
  'a different reviewer attestation generation discloses no stale proposal');
reset role;
update auth.users set raw_app_meta_data=current_setting('test.bootstrap.original_metadata')::jsonb where id=pg_temp.ov(12);
update public.staffs set archived_at=clock_timestamp() where id=pg_temp.ov(34);
set local role authenticated;
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_inbox(pg_temp.ov(1)),'{"status":"held"}'::jsonb,
  'a now-inactive recipient assignment discloses no stale proposal');
reset role;
update public.staffs set archived_at=null where id=pg_temp.ov(34);
savepoint replace_recipient_assignment;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,'approved',
  effective_from,effective_until,now()-interval '1 minute',now()-interval '30 seconds',pg_temp.ov(13),pg_temp.ov(188),version
from private.attendance_v2_identity_revisions where kind='assignment' and entity_id=pg_temp.ov(94);
set local role authenticated;
select pg_temp.oactor(11);
select public.attendance_v2_privilege_bootstrap_inbox(pg_temp.ov(1)) as stale_assignment_projection \gset
rollback to replace_recipient_assignment;
release replace_recipient_assignment;
select pg_temp.bootstrap_is(:'stale_assignment_projection'::jsonb,'{"status":"held"}'::jsonb,
  'an approved newer assignment also invalidates the originally admitted scope');

select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_privilege_bootstrap_cases),0::bigint,
  'no rejected stale handoff created any write candidate');
set local role authenticated;
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_inbox(pg_temp.ov(1))->>'intakeId',pg_temp.ov(120)::text,
  'the exact registered actor sees the one opaque admitted handoff');
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_prepare_from_intake(pg_temp.ov(1),pg_temp.ov(999))->>'status','denied',
  'an unrelated receipt cannot select a different pending case');
select pg_catalog.set_config('test.bootstrap.case',public.attendance_v2_privilege_bootstrap_prepare_from_intake(pg_temp.ov(1),pg_temp.ov(120))::text,true);
select pg_temp.bootstrap_ok(pg_temp.bcase() is not null,'authentic external registrar with no business staff prepares exact first office');
select pg_temp.bootstrap_is(public.read_attendance_v2_privilege_bootstrap_setup(pg_temp.ov(1),pg_temp.bcase())->>'status','denied',
  'setup lookup never reads an existing formal case');

select pg_temp.bootstrap_is(public.read_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase())->>'status','held','registrar cannot read or act as the independent reviewer');
select pg_temp.oactor(12);
select pg_catalog.set_config('test.bootstrap.review',public.read_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase())::text,true);
select pg_temp.bootstrap_is(current_setting('test.bootstrap.review')::jsonb->>'stage','review','separate platform human receives only review role for same case');
reset role;
select pg_temp.bproof(1,12,'attendance_v2_privilege_bootstrap_register',pg_temp.bcase(),pg_temp.breview());
select pg_temp.bproof(2,12,'attendance_v2_privilege_bootstrap_review',pg_temp.bcase(),pg_temp.breview());
set local role authenticated;
select pg_temp.oactor(12);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_review_from_intake(pg_temp.ov(1),pg_temp.ov(120),pg_temp.breview(),pg_temp.btoken(1))->>'status','held',
  'registration proof cannot be consumed by human review');
select pg_temp.bootstrap_is(pg_temp.bootstrap_review_raw(pg_temp.ov(1),pg_temp.bcase(),pg_temp.breview(),pg_temp.btoken(2),pg_temp.ov(111))->>'status','held',
  'reviewer cannot reuse the registrant source reference as independent proof');
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_review_from_intake(pg_temp.ov(1),pg_temp.ov(120),pg_temp.breview(),pg_temp.btoken(2))->>'status','confirmed',
  'independent reviewer confirms with own same-case scoped credential');
select pg_temp.bootstrap_is(public.register_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase(),pg_temp.breview(),pg_temp.btoken(1))->>'status','held',
  'reviewer cannot additionally register');
reset role;
select pg_temp.bproof(3,11,'attendance_v2_privilege_bootstrap_register',pg_temp.bcase(),pg_temp.breview());
set local role authenticated;
select pg_temp.oactor(11);
select pg_catalog.set_config('test.bootstrap.registered',public.register_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase(),pg_temp.breview(),pg_temp.btoken(3))::text,true);
select pg_temp.bootstrap_ok(pg_temp.bdecision() is not null,'operator registers office and exact review without exercising legal human responsibility');
select pg_temp.bootstrap_is(public.read_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase())->>'status','registered',
  'registered result can be read back without replay while the exact scope is still current');

select pg_temp.bootstrap_is(public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision())->>'status','denied','platform registrar has no legal execution or payroll privilege');
reset role;
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_privilege_events),0::bigint,'registration wrote no authority event');
select pg_temp.bootstrap_is((select office_id from private.attendance_v2_privilege_bindings where organization_id=pg_temp.ov(1)),pg_temp.ov(104),'initial binding comes only from the exact explicitly reviewed office, not organization ID');
select pg_temp.oactor(13);
select pg_catalog.set_config('test.bootstrap.legal_review',public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision())::text,true);
select pg_temp.bproof(4,13,'attendance_v2_privilege_decision',pg_temp.bdecision(),(current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid);
set local role authenticated;
select pg_temp.oactor(13);
select pg_temp.bootstrap_is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision(),
  (current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid,pg_temp.btoken(4))->>'status','applied',
  'legitimate employer actor applies separately with existing 206 password proof');
select pg_temp.oactor(14);
select pg_temp.bootstrap_ok(not public.check_attendance_v2_office_settings_privilege(pg_temp.ov(1)),'designated responsible person did not receive office read privilege');
reset role;

-- A23: one remaining designation. A V1 archive is not a departure.
create function pg_temp.departure_versions() returns jsonb language sql stable as $$
 select jsonb_agg(version order by version) from private.attendance_v2_identity_live_revisions(pg_temp.ov(5),pg_temp.ov(54),clock_timestamp())
 where kind<>'employer' and (effective_until is null or effective_until>pg_temp.od())
$$;
create function pg_temp.departure(versions jsonb,first_former date default pg_temp.od()) returns boolean language sql volatile as $$
 select private.record_attendance_v2_responsible_departure(pg_temp.ov(1),pg_temp.ov(5),pg_temp.omode(),
   (select max(version) from private.attendance_v2_privilege_events where kind='responsible'),
   pg_temp.ov(34),versions,first_former,private.attendance_v2_ordinary_reviewer_pin(pg_temp.ov(1),pg_temp.ov(5),clock_timestamp(),true),
   pg_temp.ov(603),clock_timestamp()+interval '15 minutes')
$$;
select pg_temp.bootstrap_ok(not exists(select from (values('authenticated'),('service_role'),('anon'),('mcp_import')) a(role_name)
  where has_function_privilege(role_name,'private.admit_attendance_v2_later_recovery(private.attendance_v2_privilege_bootstrap_intakes)','EXECUTE')
     or has_function_privilege(role_name,'private.record_attendance_v2_responsible_departure(uuid,uuid,bigint,bigint,uuid,jsonb,date,jsonb,uuid,timestamptz)','EXECUTE')),
  'the application cannot sign an exit or admit a recovery');
select pg_temp.bootstrap_ok(not pg_temp.departure(pg_temp.departure_versions()),'active staff cannot be ended through the archived staff intake');

-- #301. Use the real A23 departure, including its new account generation.
-- Yesterday is the only day of employment and the contractual cutoff.
-- Seal it either before departure (read the original statement) or after
-- departure (issue a final statement). Neither path gets a roster exit.
insert into public.profiles(id,name) select pg_temp.ov(i),'Synthetic worker' from generate_series(13,15) i
  on conflict(id) do nothing;
select set_config('test.pay.start',period_start::text,true)
from private.payroll_cycle(pg_temp.od()-1,extract(day from pg_temp.od())::int-1,'last');
create function pg_temp.final_salary(stage text) returns text language plpgsql as $$
declare
 org uuid:=pg_temp.ov(1); staff uuid:=pg_temp.ov(34); day date:=pg_temp.od()-1;
 lo date:=current_setting('test.pay.start')::date; contract uuid; card jsonb; receipt jsonb;
begin
 if stage='prepare' then
   perform public.set_attendance_office(org,0,true,false,false);
   perform public.set_attendance_work_settings(org,gen_random_uuid(),public.read_attendance_work_settings(org)->>'pin',
     jsonb_build_object('kind','rule','regime','ordinary','effectiveFrom',day,
       'weekStart',extract(dow from day)::int,'weeklyHours',40,'premiumStart',1,'holiday',extract(dow from day+1)::int));
   perform public.save_payroll_terms(org,staff,null,null,day,null,
     '{"source":"internal","shortMonth":"last","unit":"hour","baseYen":"1600","visitYen":null,"internalYen":null,
      "supplementYen":null,"premiumBasisYen":null,"premiumBps":[2500,5000,3500,2500],"leave":"hold",
      "leaveYen":null,"partial":"actual","rounding":"none","items":[]}'::jsonb ||
      jsonb_build_object('closingDay',extract(day from day+1)::int-1),null,gen_random_uuid());
   perform public.record_attendance_event(org,staff,day,gen_random_uuid(),
     public.read_attendance_work(org,day,day+1,false,staff::text)#>>'{staff,0,days,0,pin}',false,
     '{"verb":"submit","kind":"work","start":32400,"end":36000,"reason":"会議"}');
   receipt:=public.close_attendance_period(org,staff,day,day+1,
     public.read_attendance_work(org,day,day+1,false,staff::text)#>>'{staff,0,period,pin}',gen_random_uuid());
 else
   select (s#>>'{terms,0,contractId}')::uuid into strict contract
     from jsonb_array_elements(public.read_payroll_terms(org)->'staff') s where (s->>'staffId')::uuid=staff;
   card:=public.read_payroll_target(org,staff,contract,lo,day+1);
   if stage='canPublish' then return card->>'canPublish';end if;
   receipt:=public.apply_payroll_operation(org,staff,contract,lo,day+1,stage,card->>'pin',
      (card#>>'{history,0,id}')::uuid,gen_random_uuid());
 end if;
 return coalesce(receipt->>'reason',receipt->>'status');
end $$;
grant execute on function pg_temp.final_salary(text) to authenticated;
create function pg_temp.former_permission() returns void language sql as $$
 insert into private.attendance_v2_identity_former_grants(grant_id,organization_id,employer_id,staff_id,actor_id,
   account_version,ended_employment_version,first_former_date,business_revoked_at,granted_at,approved_by,approval_basis_id)
 select pg_temp.ov(604),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(54),pg_temp.ov(14),
   a.version,e.version,e.effective_until,clock_timestamp(),clock_timestamp(),pg_temp.ov(13),pg_temp.ov(605)
   from private.attendance_v2_identity_revisions a cross join private.attendance_v2_identity_revisions e
   where (a.kind,a.approval_basis_id)=('account',pg_temp.ov(603))
     and (e.kind,e.approval_basis_id)=('employment',pg_temp.ov(603))
$$;
savepoint already_released;
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.final_salary('prepare'),'applied','seal the final worked day before departure');
select pg_temp.bootstrap_is(pg_temp.final_salary('review'),'recorded','review the first edition');
select pg_temp.bootstrap_is(pg_temp.final_salary('finalize'),'recorded','finalize the first edition');
select pg_temp.bootstrap_is(pg_temp.final_salary('release'),'recorded','release before the formal departure');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.read_payroll_statements(pg_temp.ov(1),null,false)#>>'{0,detail,gross}','1600',
  'the active employee sees their own publication');
reset role;
update public.staffs set archived_at=clock_timestamp() where id=pg_temp.ov(34);
select pg_temp.bootstrap_ok(pg_temp.departure(pg_temp.departure_versions()),'register a real retirement after publication');
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'a re-attested account after formal departure cannot read even an earlier release without a former grant');
reset role;
select pg_temp.former_permission();
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'a termination-only assignment replacement preserves the signed earlier statement for the authorized former payee');
reset role;
update public.staffs set archived_at=null where id=pg_temp.ov(34);
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(pg_temp.ov(1),null,false),'[]'::jsonb,
 'restoring the roster does not restore the active payroll channel');
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'roster restoration leaves the authorized former channel intact');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
 legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,
 approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,state,
   effective_from-1,effective_until,clock_timestamp(),clock_timestamp(),approved_by,pg_temp.ov(606),version
 from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(603) and kind='assignment';
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'an additional change to the start of the assignment cannot pass as a closing boundary');
rollback to already_released;
update public.staffs set archived_at=clock_timestamp() where id=pg_temp.ov(34);
select pg_temp.bootstrap_ok(not private.attendance_v2_privilege_bootstrap_available(pg_temp.ov(1),pg_temp.ov(5),'recover',
  (select max(version) from private.attendance_v2_privilege_events where kind='responsible'),clock_timestamp()),
  'V1 archive alone is not a signed loss of authority');
select pg_temp.bootstrap_ok(not pg_temp.departure('[]'::jsonb) and not pg_temp.departure(pg_temp.departure_versions(),pg_temp.od()-1),
 'incomplete contract inventory and backdating cannot retire a person');
select pg_catalog.set_config('test.bootstrap.exit',pg_temp.departure_versions()::text,true);
select pg_temp.bootstrap_ok(pg_temp.departure(current_setting('test.bootstrap.exit')::jsonb),'independently approved departure advances the four pinned sources');
select pg_temp.bootstrap_ok(not pg_temp.departure(current_setting('test.bootstrap.exit')::jsonb)
  and (select count(*) from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(603))=4
  and (select count(*) from public.audit_events where action_type='attendance_v2.privilege.departure' and request_id=pg_temp.ov(603)::text)=1,
  'original sources retained, no repeat and one audit receipt');
savepoint final_after_departure;
set local role authenticated;
select pg_temp.oactor(15);
select pg_temp.bootstrap_is(pg_temp.final_salary('prepare'),'applied','seal the actual day after formal departure');
select pg_temp.bootstrap_is(pg_temp.final_salary('review'),'recorded','review final salary after departure');
select pg_temp.bootstrap_is(pg_temp.final_salary('finalize'),'recorded','finalize final salary after departure');
select pg_temp.bootstrap_is(pg_temp.final_salary('canPublish'),'false','formal retirement with no independent grant cannot offer publication');
select pg_temp.bootstrap_is(pg_temp.final_salary('release'),'recipient','direct publication also requires the independent grant');
reset role;
select pg_temp.bootstrap_is((select count(*) from private.attendance_v2_statement_events r
  join private.attendance_v2_statements d using(statement_id)
  where r.stage='release' and (d.organization_id,d.staff_id)=(pg_temp.ov(1),pg_temp.ov(34))),0::bigint,
 'an unapproved release leaves no publication event');
select pg_temp.former_permission();
set local role authenticated;
select pg_temp.bootstrap_is(pg_temp.final_salary('canPublish'),'true','the manager is offered a valid final publication');
select pg_temp.bootstrap_is(pg_temp.final_salary('release'),'recorded','release even though the business staff revision has ended');
select pg_temp.oactor(14);
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'the former reader can retrieve the final statement with the latest approved account authority');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
 effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,
   clock_timestamp(),clock_timestamp(),approved_by,pg_temp.ov(607),version
 from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(603) and kind='account';
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'revocation of the current account bars access even within the standard window');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
 effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'approved',effective_from,effective_until,
   clock_timestamp(),clock_timestamp(),approved_by,pg_temp.ov(608),version
 from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(607) and kind='account';
set local role authenticated;
select pg_temp.bootstrap_is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 're-approval cannot transfer the old grant to a different account version');
rollback to final_after_departure;
update public.staffs set archived_at=null where id=pg_temp.ov(34);
select pg_temp.bootstrap_ok(private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(54),pg_temp.ov(14)) is null
  and not exists(select from private.attendance_v2_identity_former_grants where staff_id=pg_temp.ov(54)),
 'V1 restoration revives neither business authority nor former payroll access');

-- Loss of the original responsible person's own account freshness does not
-- resurrect old rights. Recovery must bind the existing office, independently.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,clock_timestamp(),
  clock_timestamp(),pg_temp.ov(13),pg_temp.ov(88),version
from private.attendance_v2_identity_revisions where kind='account' and actor_id=pg_temp.ov(14) and approval_basis_id=pg_temp.ov(603);
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(11),pg_temp.ov(21),'privilege-recovery','register',
  pg_temp.ov(107),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',
  (select max(version) from private.attendance_v2_onboarding_operator_attestations where actor_id=pg_temp.ov(11)));
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(12),pg_temp.ov(22),'privilege-recovery','review',
  pg_temp.ov(108),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',
  (select max(version) from private.attendance_v2_onboarding_operator_attestations where actor_id=pg_temp.ov(12)));
select pg_catalog.set_config('test.bootstrap.binding',(select version::text from private.attendance_v2_privilege_bindings where office_id=pg_temp.ov(104)),true);
select pg_temp.bootstrap_ok(private.admit_attendance_v2_privilege_bootstrap_intake(pg_temp.bootstrap_handoff(
  'recover',15,current_setting('test.bootstrap.binding')::bigint,121,113,114)) is null,
  'ordinary admission cannot fabricate a later independent recovery source');
select pg_temp.bootstrap_ok(private.admit_attendance_v2_later_recovery(pg_temp.bootstrap_handoff(
  'recover',15,null,121,113,114)) is null,'no recovery without the exact current office binding');
select pg_temp.bootstrap_ok(private.admit_attendance_v2_later_recovery(pg_temp.bootstrap_handoff(
  'recover',15,current_setting('test.bootstrap.binding')::bigint,121,112,113)) is null,
  'the original review evidence cannot be substituted as the new primary source');
select pg_temp.bootstrap_is(private.admit_attendance_v2_later_recovery(pg_temp.bootstrap_handoff(
  'recover',15,current_setting('test.bootstrap.binding')::bigint,121,113,114)),pg_temp.ov(121),
  'new current employer proof and fresh two-person evidence admit the independent recovery');
select pg_temp.bootstrap_ok(private.admit_attendance_v2_later_recovery(pg_temp.bootstrap_handoff(
  'recover',15,current_setting('test.bootstrap.binding')::bigint,121,113,114)) is null,
  'duplicate intake is refused');

set local role authenticated;
select pg_temp.oactor(11);
select pg_temp.bootstrap_is(pg_temp.bprepare('recover',15,null,1,113)->>'status','held','recovery cannot create a new office binding');
select pg_catalog.set_config('test.bootstrap.case',pg_temp.bprepare('recover',15,current_setting('test.bootstrap.binding')::bigint,1,113)::text,true);
select pg_temp.bootstrap_ok(pg_temp.bcase() is not null,'independent recovery uses exactly existing office');
select pg_temp.oactor(12);
select pg_catalog.set_config('test.bootstrap.review',public.read_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase())::text,true);
reset role;
select pg_temp.bproof(5,12,'attendance_v2_privilege_bootstrap_review',pg_temp.bcase(),pg_temp.breview());
select pg_temp.bproof(6,11,'attendance_v2_privilege_bootstrap_register',pg_temp.bcase(),pg_temp.breview());
set local role authenticated;
select pg_temp.oactor(12);
select pg_temp.bootstrap_is(public.attendance_v2_privilege_bootstrap_review_from_intake(pg_temp.ov(1),pg_temp.ov(121),pg_temp.breview(),pg_temp.btoken(5))->>'status','confirmed','different human corroborates recovery');
select pg_temp.oactor(11);
select pg_catalog.set_config('test.bootstrap.registered',public.register_attendance_v2_privilege_bootstrap(pg_temp.ov(1),pg_temp.bcase(),pg_temp.breview(),pg_temp.btoken(6))::text,true);
select pg_temp.bootstrap_ok(pg_temp.bdecision() is not null,'recover case staged for legal human, not promoted by operator');
reset role;
select pg_temp.oactor(13);
select pg_catalog.set_config('test.bootstrap.legal_review',public.review_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision())::text,true);
select pg_temp.bproof(7,13,'attendance_v2_privilege_decision',pg_temp.bdecision(),(current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid);
-- Exercise the positive path using a subtransaction before the late veto.
-- Roll it back so both branches see exactly the same proof and inventory.
create function pg_temp.try_recovery() returns boolean language plpgsql as $$
declare answer text;
begin
 begin
  answer:=public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision(),
    (current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid,pg_temp.btoken(7))->>'status';
  if answer is distinct from 'applied'
    or (select count(*) from private.attendance_v2_privilege_events where kind='responsible')<>2
    or not exists(select from private.attendance_v2_privilege_events
       where decision_id=pg_temp.bdecision() and holder_actor_id=pg_temp.ov(15) and kind='responsible' and active)
    or exists(select from private.attendance_v2_privilege_events where kind<>'responsible')
  then return false;end if;
  raise exception using errcode='CR510';
 exception when sqlstate 'CR510' then return true;
 end;
end $$;
select pg_temp.bootstrap_ok(pg_temp.try_recovery(),'legal signature appoints exactly one new holder with no extra grant');
select pg_temp.bootstrap_ok(private.revoke_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(12),
  (select max(version) from private.attendance_v2_onboarding_operator_attestations where actor_id=pg_temp.ov(12)),pg_temp.ov(115)),
  'the approved human reviewer loses its attestation before legal activation');
set local role authenticated;
select pg_temp.oactor(13);
select pg_temp.bootstrap_is(public.apply_attendance_v2_privilege_office_decision(pg_temp.ov(1),pg_temp.bdecision(),
  (current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid,pg_temp.btoken(7))->>'status','held',
  'revocation after staged registration prevents legal activation');
reset role;
select pg_temp.bootstrap_ok((select count(*) from private.attendance_v2_privilege_events)=1
  and exists(select 1 from public.reauth_grants where token_hash=pg_catalog.encode(extensions.digest(pg_temp.btoken(7),'sha256'),'hex') and used_at is null),
  'late stop appends no new role and rolls back proof consumption');
select * from finish();
rollback;
