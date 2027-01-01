-- #509: isolate both humans and the final authenticated registry entry.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(36);

create function pg_temp.oi(i int) returns uuid language sql immutable as $$
  select ('15100000-8100-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.ot(i int) returns text language sql immutable as $$
  select pg_catalog.lpad(i::text,43,'v')
$$;
create function pg_temp.ou(i int, faux boolean default false) returns text language sql volatile as $$
  select pg_catalog.set_config('request.jwt.claims',
    (pg_catalog.jsonb_build_object('sub',pg_temp.oi(i),'role','authenticated','session_id','fixture-onboarding-'||i)
      || case when faux then '{"app_metadata":{"attendance_v2_onboarding":{"purpose":"register"}}}'::jsonb else '{}'::jsonb end
    )::text,true)
$$;
create function pg_temp.od() returns jsonb language sql stable as $$
  select pg_catalog.jsonb_build_object(
    'employerSignerActorId',pg_temp.oi(15),'employerSignerHumanIdentityId',pg_temp.oi(125),
    'employerBasisId',pg_temp.oi(61),'issuerBasisId',pg_temp.oi(62),
    'issuerValidUntil',(statement_timestamp() at time zone 'Asia/Tokyo')::date+3,
    'operator',pg_catalog.jsonb_build_object('legacyStaffId',pg_temp.oi(13+20),'actorId',pg_temp.oi(13),
      'humanIdentityId',pg_temp.oi(123),'identityBasisId',pg_temp.oi(63),'employmentBasisId',pg_temp.oi(64),
      'effectiveFrom',(statement_timestamp() at time zone 'Asia/Tokyo')::date-1,'effectiveUntil',null),
    'reviewer',pg_catalog.jsonb_build_object('legacyStaffId',pg_temp.oi(14+20),'actorId',pg_temp.oi(14),
      'humanIdentityId',pg_temp.oi(124),'identityBasisId',pg_temp.oi(65),'employmentBasisId',pg_temp.oi(66),
      'effectiveFrom',(statement_timestamp() at time zone 'Asia/Tokyo')::date-1,'effectiveUntil',null),
    'signer',pg_catalog.jsonb_build_object('legacyStaffId',pg_temp.oi(15+20),'actorId',pg_temp.oi(15),
      'humanIdentityId',pg_temp.oi(125),'identityBasisId',pg_temp.oi(67),'employmentBasisId',pg_temp.oi(68),
      'effectiveFrom',(statement_timestamp() at time zone 'Asia/Tokyo')::date-1,'effectiveUntil',null))
$$;
create function pg_temp.oproof(i int, actor int, purpose text, p_decision uuid,p_review uuid)
returns void language sql as $$
  insert into public.reauth_grants(token_hash,user_id,auth_session_id,purpose,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_review_id)
  values(pg_catalog.encode(extensions.digest(pg_temp.ot(i),'sha256'),'hex'),pg_temp.oi(actor),
    'fixture-onboarding-'||actor,purpose,now()+interval '8 minutes',pg_temp.oi(1),p_decision,p_review)
$$;
grant execute on function pg_temp.oi(int),pg_temp.ot(int),pg_temp.ou(int,boolean),pg_temp.od() to authenticated;

select is((select count(*) from private.attendance_v2_onboarding_operator_attestations),0::bigint,'zero provisioned operators by default');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and (c.relname like 'attendance_v2_identity_onboarding_%' or c.relname like 'attendance_v2_onboarding_operator_%')
   and c.relkind='r' and (not c.relrowsecurity or not c.relforcerowsecurity
    or pg_catalog.has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE'))),'private tables force RLS without runtime ACL');
select ok(not pg_catalog.has_function_privilege('authenticated',
  'private.provision_attendance_v2_onboarding_operator(uuid,uuid,uuid,text,text,uuid,uuid,timestamptz,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role',
  'private.provision_attendance_v2_onboarding_operator(uuid,uuid,uuid,text,text,uuid,uuid,timestamptz,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import',
  'public.register_attendance_v2_identity_onboarding(uuid,uuid,uuid,text)','EXECUTE'),'no runtime provisioning or MCP registration');
insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.oi(i),'authenticated','authenticated',now(),now() from pg_catalog.generate_series(11,16) i;
insert into public.organizations(id,name) values (pg_temp.oi(1),'Synthetic first employer'),(pg_temp.oi(2),'Other workspace');
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.oi(1),pg_temp.oi(i),case when i=16 then 'owner' else 'member' end from pg_catalog.generate_series(13,16) i;
insert into public.staffs(id,organization_id,user_id,name)
values(pg_temp.oi(33),pg_temp.oi(1),pg_temp.oi(13),'Synthetic employee'),(pg_temp.oi(34),pg_temp.oi(1),pg_temp.oi(14),'Synthetic employee'),
  (pg_temp.oi(35),pg_temp.oi(1),pg_temp.oi(15),'Synthetic employer signer');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.oi(i)::text,'fixture-onboarding-'||i,pg_temp.oi(i),now(),now()+interval '1 hour' from pg_catalog.generate_series(11,16) i;
update auth.users set raw_app_meta_data=coalesce(raw_app_meta_data,'{}'::jsonb)||'{"other_private_claim":"unchanged"}' where id=pg_temp.oi(11);

set local role authenticated;
select pg_temp.ou(16,true);
select is(public.prepare_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.oi(90),1),null::jsonb,'V1 owner and JWT junk do not seed operator authority');
reset role;
select ok(private.provision_attendance_v2_onboarding_operator(pg_temp.oi(1),pg_temp.oi(11),pg_temp.oi(111),'identity-initial','register',
  pg_temp.oi(71),pg_temp.oi(199),now()+interval '1 hour',null)>0,'independent limited registrar provisioned by protected operation');
select ok(private.provision_attendance_v2_onboarding_operator(pg_temp.oi(1),pg_temp.oi(12),pg_temp.oi(112),'identity-initial','review',
  pg_temp.oi(72),pg_temp.oi(199),now()+interval '1 hour',null)>0,'separate independent human reviewer provisioned');
select is(private.read_attendance_v2_onboarding_operator_at(pg_temp.oi(1),pg_temp.oi(11),'privilege-initial','register',clock_timestamp()),
  null::jsonb,'identity authority cannot become privilege approval');
select is(private.read_attendance_v2_onboarding_operator_at(pg_temp.oi(2),pg_temp.oi(11),'identity-initial','register',clock_timestamp()),
  null::jsonb,'operator attestation does not cross organization');
select is((select raw_app_meta_data->>'other_private_claim' from auth.users where id=pg_temp.oi(11)),'unchanged','unrelated backend metadata not modified');

set local role authenticated;
select pg_temp.ou(11);
select is(public.prepare_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.oi(90),1),null::jsonb,
  'the dedicated onboarding window is closed by default even with valid operators');
reset role;
-- A #209 setup version is supplied only in this rolled-back test transaction.
create or replace function private.attendance_v2_identity_onboarding_window_version(p_org uuid)
returns bigint language sql stable security invoker set search_path='' as $$
  select case when p_org=pg_temp.oi(1) then current_setting('test.setup_version')::bigint end
$$;
select set_config('test.setup_version','10',true);
set local role authenticated;
select pg_temp.ou(11);
select is(public.list_attendance_v2_identity_onboarding(pg_temp.oi(1),'register'),null::jsonb,
  'an active operator with no verified source sees unavailable, not an empty directory');
select is(public.prepare_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.oi(90),1),null::jsonb,
  'an active operator cannot initiate an unknown external source');
reset role;
select ok(private.register_attendance_v2_identity_onboarding_source(pg_temp.oi(1),pg_temp.od(),pg_temp.oi(76),
  pg_catalog.repeat('a',64),pg_temp.oi(11),pg_temp.oi(12),'ONBOARD-001',pg_temp.oi(75),now()+interval '10 minutes') is not null,
  'protected intake admits the independently reviewed exact evidence package');
set local role authenticated;
select pg_temp.ou(11);
select is(public.list_attendance_v2_identity_onboarding(pg_temp.oi(2),'register'),null::jsonb,
  'a source selection cannot list other scoped organizations');
select is(public.list_attendance_v2_identity_onboarding(pg_temp.oi(1),'review'),null::jsonb,
  'the registration operator cannot list reviewing cases');
select set_config('test.onboarding.selection',public.list_attendance_v2_identity_onboarding(pg_temp.oi(1),'register')::text,true);
select is(current_setting('test.onboarding.selection')::jsonb->'cases'->0->>'caseCode','ONBOARD-001',
  'registered human sees only the source packet case code and selection');
select is(public.prepare_attendance_v2_identity_onboarding(pg_temp.oi(1),
  (current_setting('test.onboarding.selection')::jsonb->'cases'->0->>'sourceId')::uuid,
  (current_setting('test.onboarding.selection')::jsonb->'cases'->0->>'sourceVersion')::bigint+1),null::jsonb,
  'a substituted source version is not admitted');
select set_config('test.onboarding.draft',public.prepare_attendance_v2_identity_onboarding(pg_temp.oi(1),
  (current_setting('test.onboarding.selection')::jsonb->'cases'->0->>'sourceId')::uuid,
  (current_setting('test.onboarding.selection')::jsonb->'cases'->0->>'sourceVersion')::bigint)::text,true);
select ok((current_setting('test.onboarding.draft')::jsonb->>'intentId') is not null,'designated registrar can submit exact reviewed-input draft');
select is(public.get_attendance_v2_identity_onboarding(pg_temp.oi(1),
  (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid,
  (current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid,'review'),null::jsonb,'registrar cannot review own draft');
select is(public.get_attendance_v2_identity_onboarding(pg_temp.oi(1),
  (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid,
  (current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid,'register'),null::jsonb,'registration cannot proceed before separate review');
reset role;
select pg_temp.oproof(1,12,'attendance_v2_identity_onboarding_review',
  (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid,(current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid);
select pg_temp.oproof(2,11,'attendance_v2_identity_onboarding_register',
  (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid,(current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid);
select pg_temp.oproof(3,12,'attendance_v2_identity_onboarding_register',
  (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid,(current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid);
create function pg_temp.intent_ref() returns uuid language sql stable as $$
  select (current_setting('test.onboarding.draft')::jsonb->>'intentId')::uuid
$$;
create function pg_temp.review_ref() returns uuid language sql stable as $$
  select (current_setting('test.onboarding.draft')::jsonb->>'reviewId')::uuid
$$;
grant execute on function pg_temp.intent_ref(),pg_temp.review_ref() to authenticated;

set local role authenticated;
select pg_temp.ou(12);
select is(public.list_attendance_v2_identity_onboarding(pg_temp.oi(1),'review')->'cases'->0->>'state','review',
  'matching independent reviewer obtains only the current prepared case');
select set_config('test.setup_version','11',true);
select is(public.get_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),'review'),
  null::jsonb,'a different setup epoch never admits an existing onboarding case');
select set_config('test.setup_version','10',true);
select ok(not (public.get_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),'review')
  ?| array['targetActorId','operatorIdentityId','draft','raw_app_meta_data']),'separate reviewer receives only the bounded preview');
select is(public.review_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.oi(75),pg_temp.ot(3)),
  false,'register-purpose proof is rejected for independent review');
select is(public.review_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.oi(93),pg_temp.ot(1)),
  false,'a different UUID is not a protected independent basis and is refused');
select is(public.review_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.oi(75),pg_temp.ot(1)),
  true,'different human approves one immutable draft with independent basis');
select is(public.register_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.ot(3)),
  false,'reviewer may not additionally register');
select pg_temp.ou(11);
select is(public.register_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.oi(1),pg_temp.ot(2)),
  false,'registration scope cannot substitute review receipt');
select is(public.register_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.ot(2)),
  true,'exact registrar fresh step-up records first identity authoring roots');
select is(public.register_attendance_v2_identity_onboarding(pg_temp.oi(1),pg_temp.intent_ref(),pg_temp.review_ref(),pg_temp.ot(2)),
  false,'already registered root and proof cannot be replayed');
reset role;

select is((select count(*) from private.attendance_v2_identity_onboarding_issues where organization_id=pg_temp.oi(1)),1::bigint,'one immutable organization registration');
select is((select count(*) from private.attendance_v2_identity_people where person_id in (pg_temp.oi(123),pg_temp.oi(124),pg_temp.oi(125))),
  3::bigint,'two distinct issuer members and an independently witnessed legal signer');
select ok((select private.read_attendance_v2_identity_onboarding_issuer_at(pg_temp.oi(1),g.employer_id,clock_timestamp())->>'employerSignerHumanIdentityId'
  = pg_temp.oi(125)::text from private.attendance_v2_identity_onboarding_issues g where g.organization_id=pg_temp.oi(1)),
  'current protected source enables the narrow proof of the distinct legal signer');

select ok(not exists(select 1 from private.attendance_v2_privilege_events)
  and not exists(select 1 from private.attendance_v2_identity_revisions where kind='payroll')
  and not exists(select 1 from private.attendance_v2_office_controls where organization_id=pg_temp.oi(1)),
  'no business permission, payroll fact, or office activation is installed');
select is((select count(*) from public.audit_events where organization_id=pg_temp.oi(1)
  and action_type in ('attendance_v2.identity_onboarding.review','attendance_v2.identity_onboarding.register')),
  2::bigint,'independent review and registration each have one audit event');
select private.withdraw_attendance_v2_identity_onboarding_source(pg_temp.oi(1),
  (select source_id from private.attendance_v2_identity_onboarding_sources where organization_id=pg_temp.oi(1)),pg_temp.oi(94));
select is((select private.read_attendance_v2_identity_onboarding_issuer_at(pg_temp.oi(1),g.employer_id,clock_timestamp())
  from private.attendance_v2_identity_onboarding_issues g where g.organization_id=pg_temp.oi(1)),null::jsonb,
  'a withdrawn source cannot supply the downstream qualification proof');

select * from finish();
rollback;
