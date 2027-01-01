-- #510 isolated synthetic, rollback on success; no runtime privileges.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(75);

create function pg_temp.vi(i int) returns uuid language sql immutable
as $$select ('15100000-7800-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid$$;
create function pg_temp.vday() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
create function pg_temp.vactor(i int) returns text language sql volatile
as $$select pg_catalog.set_config('request.jwt.claims',
  pg_catalog.jsonb_build_object('sub',pg_temp.vi(i),'role','authenticated','session_id','fixture-510-'||i)::text,true)$$;
create function pg_temp.vmode() returns bigint language sql stable
as $$select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.vi(1)$$;
create function pg_temp.vbind() returns bigint language sql stable
as $$select version from private.attendance_v2_privilege_bindings where binding_id=pg_temp.vi(111)$$;
create function pg_temp.vevent(i int) returns bigint language sql stable
as $$select pg_catalog.max(version) from private.attendance_v2_privilege_events where record_id=pg_temp.vi(i)$$;

select is((select pg_catalog.count(*) from private.attendance_v2_privilege_decisions),0::bigint,'no seeded employer decisions');
select is((select pg_catalog.count(*) from private.attendance_v2_privilege_events),0::bigint,'no seeded use or issuance rights');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname like 'attendance_v2_privilege_%' and c.relkind='r'
  and (not c.relrowsecurity or not c.relforcerowsecurity)),'all private lifecycle tables force RLS');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and c.relname like 'attendance_v2_privilege_%' and c.relkind='r'
  and pg_catalog.has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE')),'no runtime role table ACL');
select ok(not exists(select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and p.proname like 'attendance_v2_privilege_%'
  and (p.prosecdef or pg_catalog.has_function_privilege(r.role_name,p.oid,'EXECUTE'))),'no definer or runtime execute');

insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.vi(i),'authenticated','authenticated',now(),now() from pg_catalog.generate_series(11,15) i;
insert into public.organizations(id,name) values (pg_temp.vi(1),'Fixture 510'),(pg_temp.vi(2),'Fixture 510 alternate');
insert into public.staffs(id,organization_id,name) values(pg_temp.vi(35),pg_temp.vi(1),'Synthetic Subject');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.vi(i)::text,'fixture-510-'||i,pg_temp.vi(i),now(),now()+interval '1 hour' from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.vi(1),'formal');
insert into private.attendance_v2_identity_people
select pg_temp.vi(i+10),now()-interval '12 days',now()-interval '10 days',pg_temp.vi(11),pg_temp.vi(180)
from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_identity_employers
values(pg_temp.vi(5),now()-interval '12 days',now()-interval '10 days',pg_temp.vi(11),pg_temp.vi(181));
insert into private.attendance_v2_identity_staff
select pg_temp.vi(i+40),pg_temp.vi(5),pg_temp.vi(i+10),now()-interval '12 days',now()-interval '10 days',pg_temp.vi(11),pg_temp.vi(182)
from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
  actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.vi(i),pg_temp.vi(5),pg_temp.vi(s),pg_temp.vi(o),pg_temp.vi(l),pg_temp.vi(a),pg_temp.vi(c),'approved',
  pg_temp.vday()-10,pg_temp.vday()+30,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183)
from (values ('employer',5,null::integer,null::integer,null::integer,null::integer,null::integer),('employment',75,55,null,null,null,null),
  ('assignment',85,55,1,35,null,75),('payroll',95,55,null,null,null,75)) x(k,i,s,o,l,a,c)
union all
select k,pg_temp.vi(j),pg_temp.vi(5),pg_temp.vi(i+40),null,null,pg_temp.vi(a),null,'approved',
  pg_temp.vday()-10,pg_temp.vday()+30,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183)
from pg_catalog.generate_series(11,15) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) y(k,j,a);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
  assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.vi(111),pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(6),'worker',pg_temp.vi(55),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and kind='assignment'),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and kind='employment'),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and kind='payroll'),
  pg_temp.vi(184),pg_temp.vday()-1,pg_temp.vday()+20,true;

create function pg_temp.vchange(i integer, r integer, command text, k text, a integer, t integer, en boolean,
  op text, rel text, basis bigint default null, prior bigint default null, rats bigint default null, inventory bigint default null)
returns bigint language plpgsql as $$
declare v bigint; aproof jsonb; tproof jsonb; subj uuid;
begin
  perform pg_temp.vactor(a);
  aproof:=private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(a+40),pg_temp.vi(a));
  if en then
    tproof:=private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(t+40),pg_temp.vi(t));
  else
    select pg_catalog.jsonb_build_object('accountVersion',e.holder_account_version,'actorAuthorityVersion',e.holder_authority_version)
      into tproof from private.attendance_v2_privilege_events e where e.version=prior;
  end if;
  subj:=case when rel in ('own','other') then pg_temp.vi(25) else null end;
  insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
    actor_person_id,actor_account_version,actor_authority_version,actor_incident_version,binding_version,expected_inventory_version,target_record_id,target_actor_id,
    target_staff_id,target_person_id,target_account_version,target_authority_version,target_incident_version,subject_person_id,operation,relation,
    independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
  values(pg_temp.vi(i),pg_temp.vi(1),pg_temp.vi(5),command,pg_temp.vi(a),pg_temp.vi(a+40),pg_temp.vi(a+10),
    (aproof->>'accountVersion')::bigint,(aproof->>'actorAuthorityVersion')::bigint,null,pg_temp.vbind(),inventory,pg_temp.vi(r),pg_temp.vi(t),pg_temp.vi(t+40),pg_temp.vi(t+10),
    (tproof->>'accountVersion')::bigint,(tproof->>'actorAuthorityVersion')::bigint,null,subj,op,rel,pg_temp.vi(185),pg_temp.vday(),now()-interval '2 minutes',now()-interval '1 minutes',
    now()+interval '5 minutes','fixture only');
  if k='envelope' then
    if op is not null then
      insert into private.attendance_v2_privilege_directives values(pg_temp.vi(i),basis,prior,rats,pg_temp.vmode(),
        pg_temp.vday(),pg_temp.vday()+8,pg_temp.vday(),pg_temp.vday()+8);
    end if;
    insert into private.attendance_v2_authority_reviews(review_id,decision_id,employer_label,office_label,
      recipient_label,subject_label,mode_version,responsible_from,responsible_until,prior_responsible)
    values(pg_temp.vi(i+1000),pg_temp.vi(i),'合成雇用主','合成事業所','合成担当者',
      case when op is not null then '対象職員の合成氏名' end,pg_temp.vmode(),
      case when op is null then pg_temp.vday() end,case when op is null then pg_temp.vday()+8 end,
      case when op is null then prior end);
    return i;
  end if;
  if k in ('delegation','grant','ratification') then
    insert into private.attendance_v2_privilege_directives values(pg_temp.vi(i),basis,prior,rats,pg_temp.vmode(),
      pg_temp.vday(),pg_temp.vday()+8,pg_temp.vday(),pg_temp.vday()+8);
    return private.attendance_v2_privilege_apply_directive(pg_temp.vi(1),pg_temp.vi(i));
  end if;
  insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
    holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,relation,binding_version,
    scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,ratifies_grant_version,replaces_version,mode_version)
  values(pg_temp.vi(r),pg_temp.vi(1),pg_temp.vi(5),k,en,pg_temp.vi(i),pg_temp.vi(t),pg_temp.vi(t+10),pg_temp.vi(t+40),
    (tproof->>'accountVersion')::bigint,(tproof->>'actorAuthorityVersion')::bigint,null,subj,op,rel,pg_temp.vbind(),pg_temp.vday(),pg_temp.vday()+8,
    pg_temp.vday(),pg_temp.vday()+8,pg_temp.vi(a+10),basis,rats,prior,pg_temp.vmode())
  returning version into v;
  return v;
end $$;

create function pg_temp.vread(a int,org int,op text,rel text,m bigint default null, until_offset int default 8, authday date default null, grant_record int default 143)
returns jsonb language plpgsql as $$
begin
  perform pg_temp.vactor(a);
  return private.attendance_v2_privilege_read_candidate(pg_temp.vi(org),pg_temp.vi(5),pg_temp.vevent(grant_record),pg_temp.vbind(),
    op,rel,pg_temp.vday(),pg_temp.vday()+until_offset,coalesce(m,pg_temp.vmode()),coalesce(authday,pg_temp.vday()));
end $$;

select lives_ok($$select pg_temp.vchange(120,141,'initial','responsible',11,12,true,null,null)$$,'explicit first employer responsibility');
-- #510: own decisions require a second prior employer decision and a live single-person web session.

insert into public.organization_members(organization_id,user_id,role)
select pg_temp.vi(1),pg_temp.vi(i),'member' from generate_series(11,15) i;
-- The original lifecycle fixture and identity histories are shared with
-- the local browser test. An envelope does not itself issue an event.

insert into public.profiles(id,name,last_organization_id)
 select pg_temp.vi(i),'合成担当者',pg_temp.vi(1) from generate_series(11,15) i
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
select is(pg_temp.vchange(450,451,'delegate','envelope',12,13,true,'attendance-approve','other',pg_temp.vevent(141)),
 450::bigint,'independent delegation instruction');
select ok(public.list_attendance_v2_authority_reviews(pg_temp.vi(1))->0 @>
 jsonb_build_object('decision',pg_temp.vi(450),'review',pg_temp.vi(1450),'action','delegate','operation','attendance-approve',
   'binding',pg_temp.vbind(),'relation','other','basis',pg_temp.vevent(141)),'one pinned review');
select throws_ok($retired$select public.apply_attendance_v2_authority_review(pg_temp.vi(1),pg_temp.vi(450),pg_temp.vi(1450),null)$retired$,'42883',null,'retired RPC unavailable · fresh proof required');
select throws_ok($retired$select public.apply_attendance_v2_authority_review(pg_temp.vi(1),pg_temp.vi(450),pg_temp.vi(1451),'wrong')$retired$,'42883',null,'retired RPC unavailable · review mismatch');
select is(pg_temp.vevent(451),null::bigint,'reading and invalid proofs do not apply');
select is(public.list_attendance_v2_authority_reviews(pg_temp.vi(2)),'[]'::jsonb,'other tenant denied');
select ok(pg_temp.vactor(13) is not null and private.attendance_v2_authority_card(pg_temp.vi(1),pg_temp.vi(1450)) is null,
  'recipient cannot exercise own delegation');
select is(pg_temp.vchange(452,141,'replace','envelope',12,13,true,null,null,null,pg_temp.vevent(141),null,pg_temp.vevent(141)),
 452::bigint,'successor is a separate decision');
select ok(private.attendance_v2_authority_card(pg_temp.vi(1),pg_temp.vi(1452)) @> '{"action":"replace","subject":null}'::jsonb,
  'current holder sees only the reviewed succession');
select is(pg_temp.vchange(453,454,'recover','envelope',11,13,true,null,null,null,null,null,pg_temp.vevent(141)),
 453::bigint,'a recovery request can be presented for review');
select is(private.attendance_v2_authority_card(pg_temp.vi(1),pg_temp.vi(1453)),null::jsonb,
  'no recovery while a responsible person remains');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(n)
  where has_table_privilege(n,'private.attendance_v2_authority_reviews','select,insert,update,delete,truncate')
  or has_function_privilege(n,'private.attendance_v2_authority_card(uuid,uuid)','execute')
  or (n<>'authenticated' and ((pg_catalog.to_regprocedure('public.apply_attendance_v2_authority_review(uuid,uuid,uuid,text)') is not null)
   or has_function_privilege(n,'public.list_attendance_v2_authority_reviews(uuid)','execute')))), 'no service, connector or direct authority path');
select lives_ok($$select pg_temp.vchange(601,701,'issue','grant',12,15,true,'attendance-approve','own',pg_temp.vevent(141))$$,'own operation independently granted');
create function pg_temp.own_proof(o int default 1,x int default 702,d integer default 0,t timestamptz default clock_timestamp())
returns jsonb language sql volatile as $$
 select private.attendance_v2_self_approval_policy(pg_temp.vi(o),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vbind(),
   pg_temp.vevent(701),pg_temp.vevent(x),pg_temp.vday()+d,pg_temp.vmode(),t)
$$;
select pg_temp.vactor(15) as signed \gset
select is(pg_temp.own_proof(),null::jsonb,'a grant alone never authorizes own approval');
select lives_ok($$select pg_temp.vchange(602,702,'exception','exception',12,15,true,'attendance-approve','own',pg_temp.vevent(141))$$,'independent prior, scoped exception');
select is(pg_temp.own_proof(),null::jsonb,'issuer cannot act in their place');
select pg_temp.vactor(15) as signed \gset
select ok(pg_temp.own_proof() @> jsonb_build_object('reasonDecisionId',pg_temp.vi(602),'issuerVersion',pg_temp.vevent(141),
 'operation','attendance-approve','from',pg_temp.vday(),'until',pg_temp.vday()+8),'exact prior reason, operation and validity, with independent issuer');
select is(pg_temp.own_proof(1,702,0,now()-interval '1 day'),null::jsonb,'no retroactive exception');
select is(pg_temp.own_proof(1,702,8),null::jsonb,'period end excluded');
select is(pg_temp.own_proof(2),null::jsonb,'organization binding is exact');
select is(pg_temp.own_proof(1,701),null::jsonb,'a second use of the grant is not an exception');
select is(pg_temp.vread(15,1,'attendance-approve','own',null,8,null,701),null::jsonb,'ordinary/bulk candidate stays closed');
select set_config('request.jwt.claims',(auth.jwt()||jsonb_build_object('client_id',pg_temp.vi(523)))::text,true) as signed \gset
select is(pg_temp.own_proof(),null::jsonb,'OAuth connector cannot consume the exception');
select pg_temp.vactor(14) as signed \gset
select is(pg_temp.own_proof(),null::jsonb,'different account cannot use a named exception');
select lives_ok($$select pg_temp.vchange(603,702,'revoke-exception','exception',12,15,false,'attendance-approve','own',
  pg_temp.vevent(141),pg_temp.vevent(702))$$,'withdraw exception without erasing the decision');
select pg_temp.vactor(15) as signed \gset
select is(pg_temp.own_proof(),null::jsonb,'revoked, even with an active grant');
select ok(not has_function_privilege('authenticated','private.attendance_v2_self_approval_policy(uuid,uuid,uuid,bigint,bigint,bigint,date,bigint,timestamptz)','execute'),
  'cannot call from PostgREST directly');
select throws_ok($$select pg_temp.vchange(121,151,'initial','responsible',11,13,true,null,null)$$,
  '23514','attendance privilege transition unavailable','second initial grant cannot replace existing responsibility');
select throws_ok($$select pg_temp.vchange(133,161,'issue','grant',12,14,true,
  'attendance-view-own','other',pg_temp.vevent(141))$$,'23514','attendance privilege transition unavailable',
  'private issuance cannot publish own-read to a different worker');
select throws_ok($$select pg_temp.vchange(134,162,'issue','grant',12,15,true,
  'attendance-view-detail','own',pg_temp.vevent(141))$$,'23514','attendance privilege transition unavailable',
  'private issuance cannot publish the other-worker detail operation as a personal read');
select lives_ok($$select pg_temp.vchange(135,163,'issue','grant',12,15,true,
  'attendance-view-own','own',pg_temp.vevent(141))$$,'explicit exact personal read is allowed inside the private candidate');
select ok(pg_temp.vread(15,1,'attendance-view-own','own',null,8,null,163) is not null,
  'authorized personal-read receipt uses the same operation/relation rule');
select lives_ok($$select pg_temp.vchange(122,142,'delegate','delegation',12,13,true,
  'attendance-approve','other',pg_temp.vevent(141))$$,'one exact delegable action');
select throws_ok($$select pg_temp.vchange(123,154,'delegate','delegation',13,14,true,
  'attendance-approve','other',pg_temp.vevent(142))$$,'23514','attendance privilege transition unavailable','delegates cannot create another delegation');
select throws_ok($$select pg_temp.vchange(124,155,'issue','grant',13,12,true,
  'attendance-approve','other',pg_temp.vevent(142))$$,'23514','attendance privilege transition unavailable','indirect self expansion back to issuing responsible');
select throws_ok($$select pg_temp.vchange(125,156,'issue','grant',13,14,true,
  'attendance-finalize','other',pg_temp.vevent(142))$$,'23514','attendance privilege transition unavailable','scope is not combined with a separate operation');
select lives_ok($$select pg_temp.vchange(126,143,'issue','grant',13,14,true,
  'attendance-approve','other',pg_temp.vevent(142))$$,'exact current delegation can issue a use grant');
select ok(pg_temp.vread(14,1,'attendance-approve','other') is not null,'exact holder has an internal authority candidate');
select ok(pg_temp.vread(13,1,'attendance-approve','other') is null and pg_temp.vread(14,2,'attendance-approve','other') is null,
  'other account and tenant get identical hold');
select ok(pg_temp.vread(14,1,'attendance-approve','other',null,8,pg_temp.vday()-1) is null,
  'the same grant and mode do not accept a previous JST authorization date');
select ok(pg_temp.vread(14,1,'attendance-finalize','other') is null
  and pg_temp.vread(14,1,'attendance-approve','other',null,9) is null,'other action or effective dates held');
-- Actor has current identity but the older designation/delegation issuer
-- pin is stale; a fresh decision alone cannot override that stale authority.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('account',pg_temp.vi(196),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(13),'approved',
  pg_temp.vday()-3,pg_temp.vday()-1,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183));
select throws_ok($$select pg_temp.vchange(136,164,'issue','grant',13,14,true,
  'attendance-approve','other',pg_temp.vevent(142))$$,'23514','attendance privilege transition unavailable',
  'a current person with a stale stored delegation issuer pin cannot issue');
select lives_ok($$select pg_temp.vchange(127,142,'revoke-delegation','delegation',12,13,false,
  'attendance-approve','other',pg_temp.vevent(141),pg_temp.vevent(142))$$,'revocation appends and changes the head');
select ok(pg_temp.vread(14,1,'attendance-approve','other') is null,'existing grant requires independent employer re-evaluation after revoke');
select throws_ok($$select pg_temp.vchange(128,157,'issue','grant',13,14,true,
  'attendance-approve','other',(select pg_catalog.min(version) from private.attendance_v2_privilege_events where record_id=pg_temp.vi(142)))$$,
  '23514','attendance privilege transition unavailable','revoked delegation cannot issue');
select lives_ok($$select pg_temp.vchange(129,144,'ratify','ratification',12,14,true,
  'attendance-approve','other',pg_temp.vevent(141),null,pg_temp.vevent(143))$$,'employer can independently record exact existing scope after revocation');
select ok(pg_temp.vread(14,1,'attendance-approve','other')->>'ratificationVersion' is not null,'ratified current candidate carries the new basis');
select is(private.attendance_v2_privilege_apply_directive(pg_temp.vi(1),pg_temp.vi(129)),null::bigint,
 'no replay by the grantee');
select pg_temp.vactor(12) as actor_claims \gset
select is(private.attendance_v2_privilege_apply_directive(pg_temp.vi(1),pg_temp.vi(129)),null::bigint,
 'no repeat by the ratifying actor');
-- A temporary collision for the very same account changes its own authority
-- history. Clearing the extra account link does not renew an older use grant.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('account',pg_temp.vi(199),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(14),'approved',
  pg_temp.vday(),pg_temp.vday()+5,now()-interval '1 day',now()-interval '1 hour',pg_temp.vi(11),pg_temp.vi(183));
select ok(pg_temp.vread(14,1,'attendance-approve','other') is null,'same-employer account ambiguity rejects the admitted grant');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,effective_until,
  now()-interval '20 minutes',now()-interval '19 minutes',pg_temp.vi(11),pg_temp.vi(183),version
from private.attendance_v2_identity_revisions where entity_id=pg_temp.vi(199) and state='approved';
select ok(
  (private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(54),pg_temp.vi(14))->>'accountVersion')::bigint
    = (select holder_account_version from private.attendance_v2_privilege_events where record_id=pg_temp.vi(143))
  and (private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(54),pg_temp.vi(14))->>'actorAuthorityVersion')::bigint
    > (select holder_authority_version from private.attendance_v2_privilege_events where record_id=pg_temp.vi(143))
  and pg_temp.vread(14,1,'attendance-approve','other') is null,
  'selected account row can return after ambiguity clears, but its old use grant cannot revive');
select lives_ok($$select pg_temp.vchange(132,149,'issue','grant',12,14,true,
  'attendance-approve','other',pg_temp.vevent(141))$$,'a separate employer decision can issue a fresh current grant');
select ok(pg_temp.vread(14,1,'attendance-approve','other',null,8,null,149) is not null,
  'new same-person grant is pinned to the newly accrued authority history');
-- Naturally ended evidence is not a live alternative, but it does not
-- unwind the independently accrued ledger count or revive an older grant.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('account',pg_temp.vi(198),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(14),'approved',
  pg_temp.vday()-3,pg_temp.vday()-1,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183));
select ok(
  (private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(54),pg_temp.vi(14))->>'accountVersion')::bigint
    = (select holder_account_version from private.attendance_v2_privilege_events where record_id=pg_temp.vi(149))
  and (private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(54),pg_temp.vi(14))->>'actorAuthorityVersion')::bigint
    > (select holder_authority_version from private.attendance_v2_privilege_events where record_id=pg_temp.vi(149))
  and pg_temp.vread(14,1,'attendance-approve','other',null,8,null,149) is null,
  'naturally ended alternative link is still accrued; old grant cannot revive');
select throws_ok($$update private.attendance_v2_privilege_events set active=false where record_id=pg_temp.vi(143)$$,
  '55000','attendance privilege evidence is append-only','already recorded events cannot be rewritten');
update public.user_session_activity set revoked_at=now() where user_id=pg_temp.vi(15);
select ok(pg_temp.vread(15,1,'attendance-view-own','own',null,8,null,163) is null,
  'an active prior receipt is not usable after exact session revocation');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
  effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
values('account',pg_temp.vi(197),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(12),'approved',
  pg_temp.vday()-3,pg_temp.vday()-1,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183));
select throws_ok($$select pg_temp.vchange(137,165,'issue','grant',12,14,true,
  'attendance-approve','other',pg_temp.vevent(141))$$,'23514','attendance privilege transition unavailable',
  'a current person with a stale stored responsible issuer pin cannot issue');
-- 218 references the ledger: ordinary TRUNCATE stops at the foreign key.
-- CASCADE reaches the ledger's append-only trigger and is still denied.
create temp table privilege_events_before_truncate as
  select count(*) as event_count from private.attendance_v2_privilege_events;
select throws_ok($$truncate table private.attendance_v2_privilege_events$$,'0A000',
  'cannot truncate a table referenced in a foreign key constraint','the dependent identity evidence blocks an ordinary truncate');
select throws_ok($$truncate table private.attendance_v2_privilege_events cascade$$,'55000',
  'attendance privilege evidence is append-only','the private history still rejects a cascading truncate');
select is((select count(*) from private.attendance_v2_privilege_events),
  (select event_count from privilege_events_before_truncate),'both denied attempts preserve the private event history');
-- Same JST calendar day, different elapsed approval instant. The
-- resolved permission must follow the captured clock, not reevaluate now.
create function pg_temp.vprevious_clock(p_time time) returns timestamptz language sql stable
as $$select ((pg_temp.vday()-1)+p_time) at time zone 'Asia/Tokyo'$$;
create temp table reconcile_510 as
select r.version as account_version,
  (private.resolve_attendance_v2_identity_person_at(pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(15),
    pg_temp.vprevious_clock('10:00'))->>'actorAuthorityVersion')::bigint as actor_version
from private.attendance_v2_identity_revisions r where r.kind='account' and r.actor_id=pg_temp.vi(15);
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,impact_until,state,
  registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.vi(200),pg_temp.vi(5),pg_temp.vi(55),pg_temp.vday()-1,pg_temp.vday(),'blocked',
  pg_temp.vprevious_clock('11:00'),pg_temp.vprevious_clock('12:00'),pg_temp.vi(11),pg_temp.vi(185));
select ok(private.attendance_v2_privilege_actor_is_current(pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(15),pg_temp.vi(25),
  (select account_version from reconcile_510),(select actor_version from reconcile_510),null,pg_temp.vprevious_clock('10:00')),
  'scoped issuer resolution uses the exact captured instant before the same-day approval');
select ok(not private.attendance_v2_privilege_actor_is_current(pg_temp.vi(5),pg_temp.vi(55),pg_temp.vi(15),pg_temp.vi(25),
  (select account_version from reconcile_510),(select actor_version from reconcile_510),null,pg_temp.vprevious_clock('13:00')),
  'same day after the incident approval does not produce a mixed authorization');

create temp table old_mode_510 as select pg_temp.vmode() as version;
update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.vi(1);
select ok(pg_temp.vread(14,1,'attendance-approve','other',(select version from old_mode_510)) is null
  and pg_temp.vread(14,1,'attendance-approve','other') is null,'both old pin and newly stopped mode are denied');
select lives_ok($$select pg_temp.vchange(130,141,'end-responsible','responsible',11,12,false,null,null,
  null,pg_temp.vevent(141))$$,'a separately proven revocation can remove the last responsible while already stopped');
update private.attendance_v2_office_controls set mode='formal' where organization_id=pg_temp.vi(1);
select ok(pg_temp.vread(14,1,'attendance-approve','other') is null,
  'reopening does not restore authority after last responsible loss');
select lives_ok($$select pg_temp.vchange(131,145,'recover','responsible',11,13,true,null,null,
  null,null,null,pg_temp.vevent(141))$$,'independent last-responsible recovery accepts only the current inventory head');
select ok(pg_temp.vread(13,1,'attendance-approve','other') is null and pg_temp.vread(14,1,'attendance-approve','other') is null,
  'recovery gives no use privilege and does not revive old payroll or attendance grants');
select is((select array_agg(a.action_type order by a.request_id) from public.audit_events a
 where resource_type='attendance_v2_privilege' and a.request_id in(pg_temp.vi(601)::text,pg_temp.vi(602)::text,pg_temp.vi(603)::text)
 and a.outcome='success' and a.actor_id=pg_temp.vi(12) and not (a.details ? 'reason')),
 array['attendance_v2.privilege.issue','attendance_v2.privilege.exception','attendance_v2.privilege.revoke-exception'],
 'one audit per grant, exception and withdrawal without copying the reason');
select is((select pg_catalog.count(*) from public.audit_events where resource_type='attendance_v2_privilege'),12::bigint,
  'successful changes produce atomic audit, rejected changes leave no audit event');
select * from finish();
rollback;

-- An old snapshot is not interchangeable with the lock-then-fresh-read
-- protocol. The transition rejects the isolation level before touching data.
begin isolation level repeatable read;
do $$
begin
  begin
    insert into private.attendance_v2_privilege_events default values;
    raise exception 'expected an isolation-level rejection';
  exception when sqlstate '25001' then
    if sqlerrm<>'attendance privilege transition unavailable' then raise; end if;
  end;
end
$$;
rollback;
