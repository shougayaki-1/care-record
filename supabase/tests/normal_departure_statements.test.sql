-- #281 / #301. Payroll after a pre-existing signed departure. All legacy
-- public RPCs stay revoked. The only historical fixture is the minimum
-- protected issuer / worker evidence for the original #510 departure writer.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select no_plan();
select ok(not exists(select from pg_proc p where p.pronamespace='public'::regnamespace
  and p.proname ~ '(^|_)attendance_v2_' and has_function_privilege('authenticated',p.oid,'execute')),
  'the former worker path does not depend on a legacy Web RPC');

create function pg_temp.ov(i integer) returns uuid language sql immutable
as $$select ('30100000-7300-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid$$;
create function pg_temp.od() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
create function pg_temp.oactor(i integer) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.ov(i),'role','authenticated',
   'session_id','departure-final-'||i)::text,true)
$$;
create function pg_temp.omode() returns bigint language sql stable
as $$select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.ov(1)$$;
create function pg_temp.obind() returns bigint language sql stable
as $$select version from private.attendance_v2_privilege_bindings where binding_id=pg_temp.ov(101)$$;

-- The reviewer (13), departing worker (14), current owner (15) and
-- independent historical identity registrars (16/17) remain distinct.
insert into auth.users(id,aud,role,created_at,updated_at,encrypted_password)
select pg_temp.ov(i),'authenticated','authenticated',now(),now(),'fixture-marker-not-a-password'
from pg_catalog.generate_series(11,17) i;
insert into public.organizations(id,name) values (pg_temp.ov(1),'Synthetic final payroll');
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.ov(i+110),pg_temp.ov(1),pg_temp.ov(i),case when i=15 then 'owner' else 'member' end
from generate_series(13,15) i;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ov(i)::text,'departure-final-'||i,pg_temp.ov(i),now(),now()+interval '1 hour'
from generate_series(13,15) i;
insert into public.profiles(id,name) select pg_temp.ov(i),'Synthetic worker' from generate_series(13,15) i
  on conflict(id) do nothing;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.ov(1),'formal');
insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(80)
from generate_series(13,14) i;
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.ov(5),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(81));
insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ov(i+40),pg_temp.ov(5),pg_temp.ov(i+10),now()-interval '12 hours',now()-interval '10 hours',pg_temp.ov(11),pg_temp.ov(82)
from generate_series(13,14) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(a),'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83)
from generate_series(13,14) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) f(k,j,a)
union all select 'employer',pg_temp.ov(5),pg_temp.ov(5),null,null,'approved',pg_temp.od()-1,pg_temp.od()+8,
  now()-interval '10 hours',now()-interval '9 hours',pg_temp.ov(11),pg_temp.ov(83);
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.ov(i+20),pg_temp.ov(1),pg_temp.ov(i),'Synthetic onboarding worker' from generate_series(13,14) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ov(j),pg_temp.ov(5),pg_temp.ov(i+40),pg_temp.ov(o),pg_temp.ov(l),pg_temp.ov(c),
  'approved',pg_temp.od()-1,pg_temp.od()+8,now()-interval '4 hours',now()-interval '3 hours',pg_temp.ov(11),pg_temp.ov(86)
from generate_series(13,14) i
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

select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(16),pg_temp.ov(26),'identity-initial','register',
  pg_temp.ov(116),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
select private.provision_attendance_v2_onboarding_operator(pg_temp.ov(1),pg_temp.ov(17),pg_temp.ov(27),'identity-initial','review',
  pg_temp.ov(117),pg_temp.ov(90),pg_catalog.clock_timestamp()+interval '1 hour',null);
insert into private.attendance_v2_identity_onboarding_sources(source_id,source_version,organization_id,case_code,registration_actor_id,registration_identity_id,
  registration_attestation_id,registration_version,draft,
  source_issuer_identity_id,source_kind,document_ref,document_fingerprint,checked_by_actor_id,checked_by_identity_id,
  checked_attestation_id,checked_attestation_version,independent_review_basis_id,checked_at,expires_at,recorded_by_role)
select pg_temp.ov(118),nextval('private.attendance_v2_identity_version'),pg_temp.ov(1),'FIXTURE-301',pg_temp.ov(16),pg_temp.ov(26),operator.attestation_id,operator.version,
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

-- A synthetic historical designation, through the append-only constraints.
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

create function pg_temp.retire() returns boolean language plpgsql as $$
begin
 update public.staffs set archived_at=clock_timestamp() where id=pg_temp.ov(34);
 return private.record_attendance_v2_responsible_departure(pg_temp.ov(1),pg_temp.ov(5),pg_temp.omode(),
 (select version from private.attendance_v2_privilege_events where record_id=pg_temp.ov(222)),pg_temp.ov(34),
 (select jsonb_agg(version order by version) from private.attendance_v2_identity_live_revisions(pg_temp.ov(5),pg_temp.ov(54),clock_timestamp())
    where kind<>'employer' and (effective_until is null or effective_until>pg_temp.od())),pg_temp.od(),
 private.attendance_v2_ordinary_reviewer_pin(pg_temp.ov(1),pg_temp.ov(5),clock_timestamp(),true),
 pg_temp.ov(603),clock_timestamp()+interval '15 minutes');
end $$;

create function pg_temp.authorize_former() returns void language sql as $$
 insert into private.attendance_v2_identity_former_grants(grant_id,organization_id,employer_id,staff_id,actor_id,
   account_version,ended_employment_version,first_former_date,business_revoked_at,granted_at,approved_by,approval_basis_id)
 select pg_temp.ov(604),pg_temp.ov(1),pg_temp.ov(5),pg_temp.ov(54),pg_temp.ov(14),
   a.version,e.version,e.effective_until,clock_timestamp(),clock_timestamp(),pg_temp.ov(13),pg_temp.ov(605)
   from private.attendance_v2_identity_revisions a cross join private.attendance_v2_identity_revisions e
   where (a.kind,a.approval_basis_id)=('account',pg_temp.ov(603))
     and (e.kind,e.approval_basis_id)=('employment',pg_temp.ov(603));
$$;

-- One actual hour of work yesterday, the only eligible day. The cutoff
-- is yesterday even across the first of a month. The helper never elevates.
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
grant execute on function pg_temp.ov(integer),pg_temp.od(),pg_temp.oactor(integer),pg_temp.final_salary(text) to authenticated;

-- An earlier release makes the negative read meaningful: the statement
-- exists, was signed and was already visible before the account change.
savepoint prior_release;
set local role authenticated;
select pg_temp.oactor(15);
select is(pg_temp.final_salary('prepare'),'applied','seal the last day before leaving');
select is(pg_temp.final_salary('review'),'recorded','review the original');
select is(pg_temp.final_salary('finalize'),'recorded','finalize the original');
select is(pg_temp.final_salary('release'),'recorded','publish the original');
select pg_temp.oactor(14);
select set_config('test.previous',public.read_payroll_statements(pg_temp.ov(1),null,false)#>>'{0,id}',true);
select ok(nullif(current_setting('test.previous'),'') is not null,'the current employee could read the release');
reset role;
select ok(pg_temp.retire(),'register the historical departure after publication');
set local role authenticated;
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'no former authorization for the new account yet');
reset role;
select pg_temp.authorize_former();
set local role authenticated;
select is(public.read_payroll_statements(null,null,true)#>>'{0,id}',current_setting('test.previous'),
 'the exact original remains visible after authorization, without reissue');
rollback to prior_release;

-- The final payroll can also be computed entirely after departure.
select ok(pg_temp.retire(),'register the historical departure before final payroll');
select is((select count(*) from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(603)),
 4::bigint,'employment, assignment, staff and account revisions are retained');
set local role authenticated;
select pg_temp.oactor(15);
select is(pg_temp.final_salary('prepare'),'applied','seal the actual day after formal departure');
select is(pg_temp.final_salary('review'),'recorded','review final salary after departure');
select is(pg_temp.final_salary('finalize'),'recorded','finalize final salary after departure');
select is(pg_temp.final_salary('canPublish'),'false','formal retirement with no independent grant cannot offer publication');
select is(pg_temp.final_salary('release'),'recipient','direct publication also requires the independent grant');
select pg_temp.oactor(14);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'the new account version alone cannot read a statement');
reset role;
select is((select count(*) from private.attendance_v2_statement_events e
 join private.attendance_v2_statements d using(statement_id)
 where e.stage='release' and (d.organization_id,d.staff_id)=(pg_temp.ov(1),pg_temp.ov(34))),
 0::bigint,'blocked publication created no release');

select pg_temp.authorize_former();
set local role authenticated;
select pg_temp.oactor(15);
select is(pg_temp.final_salary('canPublish'),'true','the manager is offered a valid final publication');
select is(pg_temp.final_salary('release'),'recorded','release even though the business staff revision has ended');
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'the owner is not the payee');
select pg_temp.oactor(14);
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'the former reader can retrieve the final statement with the latest approved account authority');
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600','reread after publication');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
 effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,
   clock_timestamp(),clock_timestamp(),approved_by,pg_temp.ov(607),version
 from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(603) and kind='account';
set local role authenticated;
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'revocation of the current account bars access even within the standard window');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
 effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'approved',effective_from,effective_until,
   clock_timestamp(),clock_timestamp(),approved_by,pg_temp.ov(608),version
 from private.attendance_v2_identity_revisions where approval_basis_id=pg_temp.ov(607) and kind='account';
set local role authenticated;
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 're-approval cannot transfer the old grant to a different account version');
reset role;
select * from finish();
rollback;
