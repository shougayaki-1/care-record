-- #311. This transaction uses only synthetic actors.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select no_plan();

-- BEGIN isolated keys
create temp table operation_keys as select i,gen_random_uuid() id from generate_series(1,240) i;
create function pg_temp.ov(n integer) returns uuid language sql stable as $$
  select id from operation_keys where i=n
$$;
-- END isolated keys
insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.ov(i),'authenticated','authenticated',now(),now(),'synthetic configured'
  from generate_series(18,19) i;
insert into public.organizations(id,name) values(pg_temp.ov(1),'Synthetic operating workspace');
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.ov(1),pg_temp.ov(18),'owner');
insert into public.profiles(id,name,last_organization_id)
select pg_temp.ov(i),'Operation',pg_temp.ov(1) from generate_series(18,19) i
on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'fixture-208-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from generate_series(18,19) i;
-- BEGIN isolated setup
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.ov(1),pg_temp.ov(19),'member');
insert into public.organization_roles(id,organization_id,name,permissions)
values(pg_temp.ov(211),pg_temp.ov(1),'Synthetic review', '{"management":{"reports":true}}');
insert into public.organization_member_roles(organization_id,role_id,user_id)
values(pg_temp.ov(1),pg_temp.ov(211),pg_temp.ov(19));
select set_config('test.operation.source',nextval('private.attendance_v2_identity_version')::text,true);
create function pg_temp.od() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
create function pg_temp.oactor(i integer, oauth boolean default false, alternate text default null) returns text language sql volatile
as $$select pg_catalog.set_config('request.jwt.claims',
  (pg_catalog.jsonb_build_object('sub',pg_temp.ov(i),'role','authenticated','session_id',coalesce(alternate,'fixture-208-'||i))
    || case when oauth then pg_catalog.jsonb_build_object('client_id',pg_temp.ov(90)) else '{}'::jsonb end)::text,true)$$;
create function pg_temp.omode() returns bigint language sql stable
as $$select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.ov(1)$$;
insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.ov(i),'authenticated','authenticated',now(),now(),'fixture-marker-not-a-password'
from pg_catalog.generate_series(11,17) i;

insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.ov(i+110),pg_temp.ov(1),pg_temp.ov(i),'member'
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'fixture-208-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from pg_catalog.generate_series(11,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
values(pg_temp.ov(91)::text,'fixture-208-alt',pg_temp.ov(11),now(),now()+interval '1 hour');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(1),'off');
update private.attendance_v2_office_controls set mode='setup-only' where organization_id=pg_temp.ov(1);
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
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(a),'approved',pg_temp.od()-100,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83)
from pg_catalog.generate_series(13,15) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) f(k,j,a)
union all select 'employer',pg_temp.ov(5),pg_temp.ov(5),null,null,'approved',pg_temp.od()-100,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83);

-- Synthesize a completed independent #509 onboarding issue. Its source
-- workflow is covered separately by attendance_v2_identity_onboarding.test.sql.
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.ov(i+20),pg_temp.ov(1),pg_temp.ov(i),'Synthetic onboarding worker' from (values (13),(14),(15)) x(i);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(o),pg_temp.ov(l),pg_temp.ov(c),
  'approved',pg_temp.od()-100,pg_temp.od()+8,now()-interval '4 hours',now()-interval '3 hours',pg_temp.ov(11),pg_temp.ov(86)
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
  pg_temp.ov(87),now()-interval '1 hour',pg_temp.od()-100,pg_temp.od()+8);

select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(11),pg_temp.ov(21),'privilege-initial','register',
  pg_temp.ov(105),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(12),pg_temp.ov(22),'privilege-initial','review',
  pg_temp.ov(106),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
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
select pg_temp.ov(118),current_setting('test.operation.source')::bigint,pg_temp.ov(1),'FIXTURE-208',pg_temp.ov(16),pg_temp.ov(26),operator.attestation_id,operator.version,
  jsonb_build_object('employerSignerActorId',pg_temp.ov(13),'employerSignerHumanIdentityId',pg_temp.ov(23)),
  pg_temp.ov(23),'employer-reviewed-identity-and-employment',pg_temp.ov(119),private.attendance_v2_month_close_hash(to_jsonb(pg_temp.ov(119))),pg_temp.ov(17),pg_temp.ov(27),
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
  select row(pg_temp.ov(p_id),pg_temp.ov(1),pg_temp.ov(118),current_setting('test.operation.source')::bigint,'setup-only',p_action,p_binding,case when p_action='recover' then (select max(version) from private.attendance_v2_privilege_events where kind='responsible') end,pg_temp.omode(),pg_temp.ov(104),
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
select private.admit_attendance_v2_privilege_bootstrap_intake(
  pg_temp.bootstrap_handoff('initial',14,null,120,111,112));
create function pg_temp.bcase() returns uuid language sql stable as $$select (current_setting('test.bootstrap.case')::jsonb->>'caseId')::uuid$$;
create function pg_temp.breview() returns uuid language sql stable as $$select (current_setting('test.bootstrap.review')::jsonb->>'reviewId')::uuid$$;
create function pg_temp.bdecision() returns uuid language sql stable as $$select (current_setting('test.bootstrap.registered')::jsonb->>'decisionId')::uuid$$;
create function pg_temp.btoken(n integer) returns text language sql stable as $$select pg_catalog.lpad(n::text,43,replace(pg_temp.ov(1)::text,'-',''))$$;
create function pg_temp.bproof(n integer,a integer,p text,d uuid,r uuid) returns void language sql as $$
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id)
  values(pg_temp.ov(a),'fixture-208-'||a,p,pg_catalog.encode(extensions.digest(pg_temp.btoken(n),'sha256'),'hex'),now()+interval '4 minutes',pg_temp.ov(1),d,r);
$$;
select pg_temp.oactor(11);
select set_config('test.bootstrap.case',public.attendance_v2_privilege_bootstrap_prepare_from_intake_setup(pg_temp.ov(1),pg_temp.ov(120))::text,true);
select pg_temp.oactor(12);
select set_config('test.bootstrap.review',public.read_attendance_v2_privilege_bootstrap_setup(pg_temp.ov(1),pg_temp.bcase())::text,true);
select pg_temp.bproof(2,12,'attendance_v2_privilege_bootstrap_review',pg_temp.bcase(),pg_temp.breview());
select public.attendance_v2_privilege_bootstrap_review_from_intake_setup(pg_temp.ov(1),pg_temp.ov(120),pg_temp.breview(),pg_temp.btoken(2));
select pg_temp.oactor(11);
select pg_temp.bproof(3,11,'attendance_v2_privilege_bootstrap_register',pg_temp.bcase(),pg_temp.breview());
select set_config('test.bootstrap.registered',public.register_attendance_v2_privilege_bootstrap_setup(pg_temp.ov(1),pg_temp.bcase(),pg_temp.breview(),pg_temp.btoken(3))::text,true);
select pg_temp.oactor(13);
select set_config('test.bootstrap.legal_review',public.review_attendance_v2_setup_initial_responsible(pg_temp.ov(1),pg_temp.bdecision())::text,true);
select pg_temp.bproof(4,13,'attendance_v2_privilege_decision',pg_temp.bdecision(),(current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid);
select public.apply_attendance_v2_setup_initial_responsible(pg_temp.ov(1),pg_temp.bdecision(),
  (current_setting('test.bootstrap.legal_review')::jsonb->'review'->>'reviewId')::uuid,pg_temp.btoken(4));

-- End the setup through #209, before issuing any formal-operation decision.
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(i),pg_temp.ov(i+10),'setup-window',
  case i when 11 then 'register' else 'review' end,gen_random_uuid(),pg_temp.ov(90),clock_timestamp()+interval '1 hour',
  (select max(version) from private.attendance_v2_onboarding_operator_attestations where actor_id=pg_temp.ov(i)))
from generate_series(11,12) i;
select pg_temp.oactor(11);
select private.record_attendance_v2_setup_mode_decision(pg_temp.ov(1),'finish',pg_temp.omode(),pg_temp.ov(11),pg_temp.ov(12),
  pg_temp.ov(206),clock_timestamp()+interval '5 minutes');
select pg_temp.bproof(5,11,'attendance_v2_setup_mode_decision',decision_id,review_id)
  from private.attendance_v2_setup_mode_decisions where independent_basis_id=pg_temp.ov(206);
select public.apply_attendance_v2_setup_mode_decision(pg_temp.ov(1),decision_id,review_id,pg_temp.btoken(5))
  from private.attendance_v2_setup_mode_decisions where independent_basis_id=pg_temp.ov(206);
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(i),pg_temp.ov(i+10),'formal-operation',
  case i when 18 then 'register' else 'review' end,gen_random_uuid(),pg_temp.ov(90),clock_timestamp()+interval '1 hour',null)
from generate_series(18,19) i;
-- END isolated setup

create function pg_temp.month_start() returns date language sql stable as $$
  select (date_trunc('month',pg_temp.od()::timestamp)-interval '1 month')::date
$$;
-- BEGIN decision intake
create function pg_temp.intake(p_org uuid,p_action text,p_start date default null)
returns uuid language sql volatile as $$
  select private.record_attendance_v2_formal_mode_decision(
    p_org,b.employer_id,b.office_id,p_action,m.state_version,
    case when p_action='activate' then s.decision_id end,
    case when p_action in ('activate','resume') then e.version end,
    prior.decision_id,op.actor_id,reviewer.actor_id,gen_random_uuid(),
    private.attendance_v2_month_close_hash(to_jsonb(gen_random_uuid())),
    clock_timestamp()+interval '10 minutes',p_start)
  from private.attendance_v2_office_controls m
  join private.attendance_v2_privilege_events e on e.organization_id=m.organization_id and e.kind='responsible'
  join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
  join private.attendance_v2_setup_mode_decisions s on s.organization_id=m.organization_id and s.action='finish'
  join private.attendance_v2_onboarding_operator_attestations op
    on (op.organization_id,op.scope,op.purpose)=(p_org,'formal-operation','register')
  join private.attendance_v2_onboarding_operator_attestations reviewer
    on (reviewer.organization_id,reviewer.scope,reviewer.purpose)=(p_org,'formal-operation','review')
  left join private.attendance_v2_formal_mode_applications prior on prior.next_mode_version=m.state_version
  where m.organization_id=p_org
$$;
-- END decision intake
create function pg_temp.current_decision() returns uuid language sql stable as $$
  select current_setting('test.operation.decision')::uuid
$$;
create function pg_temp.step(stage text) returns text language plpgsql as $$
declare
  d private.attendance_v2_formal_mode_decisions%rowtype;
  i int:=case when stage='review' then 19 else 18 end; review uuid;
  token text:=left(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),43);
begin
  select * into strict d from private.attendance_v2_formal_mode_decisions where decision_id=pg_temp.current_decision();
  review:=case when stage='review' then d.confirmation_review_id else d.review_id end;
  perform pg_temp.oactor(i);
  insert into public.reauth_grants(user_id,auth_session_id,purpose,token_hash,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id,attendance_v2_mode_version)
  values(pg_temp.ov(i),'fixture-208-'||i,'attendance_v2_formal_mode_decision',encode(extensions.digest(token,'sha256'),'hex'),
    now()+interval '4 minutes',pg_temp.ov(1),d.decision_id,review,d.expected_mode_version);
  return case when stage='review' then
    public.confirm_attendance_v2_formal_mode_decision(pg_temp.ov(1),d.decision_id,review,token)->>'status'
  else public.apply_attendance_v2_formal_mode_decision(pg_temp.ov(1),d.decision_id,review,token)->>'status' end;
end $$;
create function pg_temp.prepare(action text, first_day date default null) returns text language plpgsql as $$
begin
  perform set_config('test.operation.decision',pg_temp.intake(pg_temp.ov(1),action,first_day)::text,true);
  return pg_temp.step('review');
end $$;
create function pg_temp.inbox() returns jsonb language sql volatile as $$
  select public.read_attendance_v2_formal_mode_inbox(pg_temp.ov(1))
$$;
select ok(not has_function_privilege('authenticated','private.record_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text,bigint,uuid,bigint,uuid,uuid,uuid,uuid,text,timestamptz,date)','execute')
  and not has_function_privilege('service_role','private.attendance_v2_resume_basis(uuid)','execute')
  and not has_function_privilege('anon','public.read_attendance_v2_formal_mode_inbox(uuid)','execute')
  and not has_function_privilege('mcp_import','public.read_attendance_v2_stopped_history(uuid)','execute'),
  'maintenance admission stays private and neither anonymous nor MCP callers can read the operation');
select pg_temp.oactor(19);
select is(pg_temp.inbox()->>'mode','off','setup completion leaves the office off');
select is(pg_temp.intake(pg_temp.ov(1),'activate'),null::uuid,'undated activation is denied');
select is(pg_temp.intake(pg_temp.ov(1),'activate',pg_temp.od()+1),null::uuid,'no premature start');
select set_config('test.operation.decision',pg_temp.intake(pg_temp.ov(1),'activate',pg_temp.month_start()+14)::text,true);
select is(pg_temp.inbox()#>>'{items,0,lane}','review','reviewer sees own independent step');
select is(public.read_attendance_v2_formal_mode_inbox(pg_temp.ov(2)),null::jsonb,'other workspace cannot be selected');
select pg_temp.oactor(15);
select is(pg_temp.inbox(),null::jsonb,'member cannot operate the switch');
select pg_temp.oactor(18);
select is(pg_temp.inbox()->'items','[]'::jsonb,'operator cannot act before the independent decision');
select is(pg_temp.step('apply'),'held','early application is denied even with a bound proof');
select is(pg_temp.step('review'),'confirmed','independent operator confirms activation');
select is(pg_temp.step('apply'),'applied','register applies activation');
select is(pg_temp.inbox()->>'mode','formal','settings show the actual formal generation');
select is(private.attendance_v2_formal_start(pg_temp.ov(1),pg_temp.omode()),pg_temp.month_start()+14,'start date preserved');
select ok(not private.attendance_v2_period_admissible(pg_temp.ov(1),pg_temp.omode(),pg_temp.month_start()+14),
 'a period ending on the start day is not part of launch');
select ok(private.attendance_v2_period_admissible(pg_temp.ov(1),pg_temp.omode(),pg_temp.month_start()+15),
 'a period including the start day is eligible in full');
select ok(not private.attendance_v2_period_admissible(pg_temp.ov(1),pg_temp.omode()-1,pg_temp.month_start()+15),
 'a prior generation cannot register periods');
select is(pg_temp.step('apply'),'held','replay rejected');
select is(public.review_attendance_v2_formal_mode_decision(pg_temp.ov(1),pg_temp.current_decision())->>'status',
  'applied','readback still available without redispatch');

-- A real pending #455 lease, a previously finalized result and another tenant.
select set_config('test.operation.epoch',pg_temp.omode()::text,true);
insert into public.organizations(id,name) values(pg_temp.ov(2),'Unrelated workspace');
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(2),'off');
select set_config('test.operation.job',private.attendance_v2_recalc_register(pg_temp.ov(1),pg_temp.ov(5),
  pg_temp.ov(104),pg_temp.ov(55),'week',pg_temp.month_start()+11,pg_temp.month_start()+18,pg_temp.month_start()+11,pg_temp.month_start()+18,'time')::text,true);
create function pg_temp.job() returns uuid language sql stable as $$select current_setting('test.operation.job')::uuid$$;
select private.attendance_v2_recalc_step(pg_temp.job(),'sweep');
select set_config('test.operation.lease',private.attendance_v2_recalc_step(pg_temp.job(),'claim',null,null,300000)->>'lease',true);
select ok(length(current_setting('test.operation.lease'))=36,'active lease before stop spans the original start day');
insert into private.attendance_v2_sealed_results(organization_id,staff_id,close_kind,period_start,period_end_exclusive,
 mode_version,input_revision,rule_revision,result_revision,source_revision,confirmed_worked_seconds)
values(pg_temp.ov(1),pg_temp.ov(55),'attendance',pg_temp.month_start(),(pg_temp.month_start()+interval '1 month')::date,pg_temp.omode(),'i','r','v','s',3600);
insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,
 state,active_result_version)
select organization_id,staff_id,close_kind,period_start,period_end_exclusive,'finalized',result_version
 from private.attendance_v2_sealed_results where organization_id=pg_temp.ov(1);
select set_config('test.operation.head',(select head_version::text from private.attendance_v2_close_heads
 where organization_id=pg_temp.ov(1)),true);
-- An independently scoped own grant and native month receipt for worker 55.
insert into public.profiles(id,name,last_organization_id)
values(pg_temp.ov(15),'Synthetic worker',pg_temp.ov(1))
on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
  assignment_version,employment_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.ov(181),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(104),'worker',pg_temp.ov(55),
  (select version from private.attendance_v2_identity_revisions where kind='assignment' and entity_id=pg_temp.ov(95)),
  (select version from private.attendance_v2_identity_revisions where kind='employment' and entity_id=pg_temp.ov(85)),
  pg_temp.ov(182),pg_temp.od()-90,pg_temp.od()+5,true;
select pg_temp.oactor(14);
insert into private.attendance_v2_ordinary_approval_cases(case_id,organization_id,employer_id,office_id,mode_version,
 issuer_version,issuer_actor_id,reviewer_actor_id,reviewer_pin,operation,action,binding_version,worker_id,worker_person_id,
 target_actor_id,target_staff_id,target_pin,target_assignment_version,office_label,worker_label,target_label,scope_from,
 scope_until,valid_from,valid_until,evidence_id,fingerprint,reason,recorded_at,expires_at)
select pg_temp.ov(171),b.organization_id,b.employer_id,b.office_id,pg_temp.omode(),e.version,pg_temp.ov(14),pg_temp.ov(13),
 jsonb_build_object('identity',jsonb_build_object('personId',pg_temp.ov(23))),'attendance-view-own','issue',b.version,pg_temp.ov(55),pg_temp.ov(25),pg_temp.ov(15),pg_temp.ov(55),private.resolve_attendance_v2_identity_person(pg_temp.ov(5),pg_temp.ov(55),pg_temp.ov(15)),
 b.assignment_version,'Office','Worker','Worker',pg_temp.od()-80,pg_temp.od()+2,pg_temp.od(),pg_temp.od()+2,
 pg_temp.ov(172),repeat('a',64),'Synthetic',now()-interval '3 minutes',now()+interval '10 minutes'
from private.attendance_v2_privilege_bindings b join private.attendance_v2_privilege_events e
 on e.organization_id=b.organization_id and e.kind='responsible' where b.binding_id=pg_temp.ov(181);
insert into private.attendance_v2_ordinary_offers(offer_id,organization_id,employer_id,office_id,issuer_version,
 issuer_actor_id,reviewer_pin,mode_version,binding_version,operation,action,target_actor_id,target_staff_id,scope_from,
 scope_until,valid_from,valid_until,evidence_id,independent_basis_id,document_reference,fingerprint,reason,admitted_at,expires_at)
select pg_temp.ov(174),organization_id,employer_id,office_id,issuer_version,issuer_actor_id,reviewer_pin,mode_version,
 binding_version,operation,action,target_actor_id,target_staff_id,scope_from,scope_until,valid_from,valid_until,evidence_id,
 pg_temp.ov(175),pg_temp.ov(176)::text,fingerprint,reason,recorded_at,expires_at
from private.attendance_v2_ordinary_approval_cases where case_id=pg_temp.ov(171);
insert into private.attendance_v2_ordinary_offer_starts values(pg_temp.ov(174),pg_temp.ov(171),now()-interval '3 minutes');
insert into private.attendance_v2_ordinary_approval_confirmations values(pg_temp.ov(171),pg_temp.ov(13),now()-interval '2 minutes');
insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
 actor_person_id,actor_account_version,actor_authority_version,binding_version,target_record_id,target_actor_id,target_staff_id,
 target_person_id,target_account_version,target_authority_version,subject_person_id,operation,relation,
 independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
select c.case_id,c.organization_id,c.employer_id,'issue',pg_temp.ov(14),pg_temp.ov(54),pg_temp.ov(24),e.holder_account_version,
 e.holder_authority_version,c.binding_version,pg_temp.ov(173),c.target_actor_id,c.target_staff_id,c.worker_person_id,
 (r.holder->>'accountVersion')::bigint,(r.holder->>'actorAuthorityVersion')::bigint,c.worker_person_id,c.operation,'own',c.evidence_id,
 pg_temp.od(),now()-interval '2 minutes',now()-interval '1 minute',c.expires_at,'Synthetic'
from private.attendance_v2_ordinary_approval_cases c join private.attendance_v2_privilege_events e on e.version=c.issuer_version
cross join lateral (select private.resolve_attendance_v2_identity_person(c.employer_id,c.worker_id,c.target_actor_id) holder) r
where c.case_id=pg_temp.ov(171);
insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
 holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,subject_person_id,operation,relation,binding_version,
 scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,mode_version)
select d.target_record_id,d.organization_id,d.employer_id,'grant',true,d.decision_id,d.target_actor_id,d.target_person_id,
 d.target_staff_id,d.target_account_version,d.target_authority_version,d.subject_person_id,d.operation,d.relation,d.binding_version,
 c.scope_from,c.scope_until,c.valid_from,c.valid_until,d.actor_person_id,c.issuer_version,c.mode_version
from private.attendance_v2_privilege_decisions d join private.attendance_v2_ordinary_approval_cases c on c.case_id=d.decision_id
where c.case_id=pg_temp.ov(171);
select ok((select private.attendance_v2_ordinary_grant_provenance(version,clock_timestamp())
  from private.attendance_v2_privilege_events where decision_id=pg_temp.ov(171)),'own grant has protected signed custody');
with c as (
  insert into private.attendance_v2_month_close_cases(organization_id,employer_id,office_id,worker_id,period_start,binding_version,
    read_grant,finalize_grant,operator_id,mode_version,office_label,recorded_at,expires_at,recorded_by_role)
  select b.organization_id,b.employer_id,b.office_id,b.staff_id,pg_temp.month_start(),b.version,2,3,pg_temp.ov(13),
    pg_temp.omode(),'Synthetic',now(),now()+interval '10 minutes',current_user
  from private.attendance_v2_privilege_bindings b where binding_id=pg_temp.ov(181) returning *
)
insert into private.attendance_v2_month_close_artifacts(result_version,case_id,organization_id,employer_id,office_id,worker_id,
  period_start,period_end_exclusive,mode_version,head_version,days,sealed_at)
select h.active_result_version,c.case_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,
  h.period_end_exclusive,c.mode_version,h.head_version,(select jsonb_agg(jsonb_build_object('synthetic',i))
    from generate_series(1,h.period_end_exclusive-c.period_start) g(i)),now()
from c join private.attendance_v2_close_heads h on (h.organization_id,h.staff_id,h.close_kind,h.period_start)
  =(c.organization_id,c.worker_id,'attendance',c.period_start);
select pg_temp.oactor(15);
select is(public.read_attendance_own_closes(pg_temp.ov(1))->'entries',
  jsonb_build_array(jsonb_build_object('month',pg_temp.month_start(),'reopened',false)),
  'current signed full-month own authority can still see a retained receipt');
select pg_temp.oactor(14);
select is(pg_temp.prepare('stop'),'confirmed','normal stop independently authorized');
select is(pg_temp.step('apply'),'applied','normal stop applied');
select is(pg_temp.inbox()->>'mode','normal-stop','normal stop reread');
select is(private.attendance_v2_formal_start(pg_temp.ov(1),current_setting('test.operation.epoch')::bigint),null::date,
 'prior generation is no longer eligible');
select is(public.read_attendance_v2_stopped_history(pg_temp.ov(1)),null::jsonb,'operator does not inherit own-month permission');
select throws_ok($$select public.read_attendance_own_closes(pg_temp.ov(1))$$,'42501','attendance_denied',
  'the operator does not inherit the worker’s roster identity');
select pg_temp.oactor(15);
select is(public.read_attendance_v2_stopped_history(pg_temp.ov(1)),
  jsonb_build_array(jsonb_build_object('month',pg_temp.month_start(),'reopened',false)),
  'only the previously closed own month is disclosed while normally stopped');
select set_config('test.own.org',pg_temp.ov(1)::text,true);
select set_config('test.own.month',pg_temp.month_start()::text,true);
set local role authenticated;
select is(public.read_attendance_own_closes(current_setting('test.own.org')::uuid),
  jsonb_build_object('before',null,'entries',jsonb_build_array(
    jsonb_build_object('month',current_setting('test.own.month'),'reopened',false))),
  'my attendance reads the same stopped month without old RPC privileges or worker identifiers');
reset role;
create function pg_temp.reopen_history() returns jsonb language plpgsql as $$
declare result jsonb;
begin
  begin
    update private.attendance_v2_close_heads set state='reopened',active_result_version=null
      where (organization_id,staff_id,close_kind,period_start)=(pg_temp.ov(1),pg_temp.ov(55),'attendance',pg_temp.month_start());
    result:=public.read_attendance_own_closes(pg_temp.ov(1));
    raise exception using errcode='P0285';
  exception when sqlstate 'P0285' then null; end;
  return result;
end $$;
select is(pg_temp.reopen_history()#>>'{entries,0,reopened}','true','my attendance preserves the reopening of the stopped month');
select is(private.attendance_v2_recalc_step(pg_temp.job(),'claim',null,null,300000)->>'status','unavailable',
 'normal stop blocks claims');
select is(pg_temp.prepare('emergency'),'confirmed','escalation independently authorized');
select is(pg_temp.step('apply'),'applied','emergency stop applied');
select is(pg_temp.inbox()->>'mode','emergency-stop','emergency stop reread');
select pg_temp.oactor(15);
select is(public.read_attendance_v2_stopped_history(pg_temp.ov(1)),null::jsonb,'emergency blocks own history');
select is(public.read_attendance_own_closes(pg_temp.ov(1))->'entries','[]'::jsonb,'emergency still suppresses the old month in my attendance');
select is(pg_temp.intake(pg_temp.ov(1),'resume',pg_temp.od()),null::uuid,'cannot reset start day to restart');
select is(pg_temp.prepare('resume'),'confirmed','resume decision binds closed head, current grants and unfinished job');
select private.attendance_v2_capture_dependency_change('office-source',pg_temp.ov(203)::text,pg_temp.ov(1),
  pg_temp.ov(5),pg_temp.ov(104),null,pg_temp.od()-1,pg_temp.od()+3,'time');
select is(pg_temp.step('apply'),'held','new settings after confirmation require rechecking');
select is(pg_temp.inbox()->>'mode','emergency-stop','stale authorization cannot resume the office');
select is(pg_temp.prepare('resume'),'confirmed','fresh decision reviews latest generation');
select is(pg_temp.step('apply'),'applied','resume applied');
select is(pg_temp.inbox()->>'mode','formal','formal readback on new generation');
select is(private.attendance_v2_formal_start(pg_temp.ov(1),pg_temp.omode()),pg_temp.month_start()+14,'original start date remains unchanged');
select is((select status from private.attendance_v2_recalc_events where target_id=pg_temp.job() order by revision desc limit 1),
  'held','old work not silently adopted');
select is(private.attendance_v2_recalc_step(pg_temp.job(),'observed',current_setting('test.operation.lease')::uuid)->>'status',
  'stale','old lease cannot finish');
select is((select (private.attendance_v2_privilege_current_event(version,clock_timestamp())).version
 from private.attendance_v2_privilege_events where decision_id=pg_temp.ov(171)),null::bigint,'previous grant not resurrected');
select is(pg_temp.prepare('emergency'),'confirmed','another emergency directly from formal is supported');
select is(pg_temp.step('apply'),'applied','direct emergency applied');
select is((select mode from private.attendance_v2_office_controls where organization_id=pg_temp.ov(2)),'off','other tenant untouched');
select is((select h.head_version::text from private.attendance_v2_close_heads h join private.attendance_v2_sealed_results r
 on r.result_version=h.active_result_version where h.organization_id=pg_temp.ov(1) and r.confirmed_worked_seconds=3600),
 current_setting('test.operation.head'),'prior sealed result and exact head retained unchanged');
select is((select count(*) from public.audit_events where organization_id=pg_temp.ov(1)
  and action_type like 'attendance_v2.formal-mode.%' and outcome='success'),11::bigint,'only successful confirmations and applications audited');
select * from finish();
rollback;
