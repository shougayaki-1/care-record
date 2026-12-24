-- Synthetic-only cases for the authenticated #509 issuance entry; all rollback.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(40);

create function pg_temp.ix(i int) returns uuid language sql immutable as $$
  select ('15100000-7900-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.iday() returns date language sql stable as $$
  select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date
$$;
create function pg_temp.iactor(i int, p_mcp boolean default false) returns text language sql volatile as $$
  select pg_catalog.set_config('request.jwt.claims',(
    pg_catalog.jsonb_build_object('sub',pg_temp.ix(i),'role','authenticated','session_id','fixture-509-setup-'||i)
    || case when p_mcp then '{"client_id":"fixture-client"}'::jsonb else '{}'::jsonb end
  )::text,true)
$$;
create function pg_temp.imode() returns bigint language sql stable as $$
  select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.ix(1)
$$;
create function pg_temp.iver(k text, e int) returns bigint language sql stable as $$
  select max(version) from private.attendance_v2_identity_revisions where kind=k and entity_id=pg_temp.ix(e)
$$;
create function pg_temp.itoken(i int) returns text language sql immutable as $$
  select pg_catalog.lpad(i::text,43,'a')
$$;
create function pg_temp.igrant(i int, decision int, mv bigint, actor int default 11, org int default 1,
  purpose text default 'attendance_v2_identity_setup_decision') returns void language sql as $$
  insert into public.reauth_grants(token_hash,user_id,auth_session_id,purpose,expires_at,
    attendance_v2_organization_id,attendance_v2_decision_id,attendance_v2_mode_version)
  values(pg_catalog.encode(extensions.digest(pg_temp.itoken(i),'sha256'),'hex'),pg_temp.ix(actor),
    'fixture-509-setup-'||actor,purpose,now()+interval '8 minutes',
    pg_temp.ix(org),pg_temp.ix(decision),mv)
$$;

select is((select count(*) from private.attendance_v2_identity_setup_issuers),0::bigint,'no issuer is seeded');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and c.relname like 'attendance_v2_identity_setup_%' and c.relkind='r'
  and (not c.relrowsecurity or not c.relforcerowsecurity
    or pg_catalog.has_table_privilege(r.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE'))),'private tables force RLS and lack runtime ACL');
select ok(pg_catalog.has_function_privilege('authenticated','public.get_attendance_v2_identity_setup_decision(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon','public.get_attendance_v2_identity_setup_decision(uuid,uuid)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.apply_attendance_v2_identity_setup_decision(uuid,uuid,bigint,text)','EXECUTE'),
  'only authenticated browser entry RPCs are exposed');

insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.ix(i),'authenticated','authenticated',now(),now() from pg_catalog.generate_series(11,17) i;
insert into public.organizations(id,name) values (pg_temp.ix(1),'Synthetic employer workspace'),(pg_temp.ix(2),'Other workspace');
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.ix(case i when 16 then 2 else 1 end),pg_temp.ix(i),case i when 14 then 'owner' else 'member' end
from pg_catalog.generate_series(11,17) i;
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.ix(i+20),pg_temp.ix(case i when 16 then 2 else 1 end),pg_temp.ix(i),
  case when i=11 then 'Synthetic designated operator' when i=12 then 'Synthetic verifier' else '同名の合成職員' end
from (values(11),(12),(13),(16),(17)) x(i);
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.ix(i)::text,'fixture-509-setup-'||i,pg_temp.ix(i),now(),now()+interval '1 hour' from pg_catalog.generate_series(11,17) i;
insert into private.attendance_v2_office_controls(organization_id,mode)
values(pg_temp.ix(1),'formal'),(pg_temp.ix(2),'formal');
insert into private.attendance_v2_identity_employers
select pg_temp.ix(i),now()-interval '8 days',now()-interval '7 days',pg_temp.ix(12),pg_temp.ix(90)
from (values(5),(6)) x(i);
insert into private.attendance_v2_identity_people
select pg_temp.ix(i),now()-interval '8 days',now()-interval '7 days',pg_temp.ix(12),pg_temp.ix(91)
from (values(21),(22),(26)) x(i);
insert into private.attendance_v2_identity_staff
select pg_temp.ix(i),pg_temp.ix(e),pg_temp.ix(p),now()-interval '8 days',now()-interval '7 days',pg_temp.ix(12),pg_temp.ix(92)
from (values(51,5,21),(52,5,22),(56,6,26)) x(i,e,p);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.ix(id),pg_temp.ix(e),pg_temp.ix(s),pg_temp.ix(o),pg_temp.ix(l),pg_temp.ix(a),pg_temp.ix(c),'approved',
  pg_temp.iday()-7,null,now()-interval '7 days',now()-interval '6 days',pg_temp.ix(12),pg_temp.ix(93)
from (values
 ('employer',5,5,null::int,null::int,null::int,null::int,null::int),('employer',6,6,null,null,null,null,null),
 ('staff',51,5,51,null,null,null,null),('staff',52,5,52,null,null,null,null),('staff',56,6,56,null,null,null,null),
 ('employment',71,5,51,null,null,null,null),('employment',72,5,52,null,null,null,null),
 ('assignment',81,5,51,1,31,null,71),('assignment',82,5,52,1,32,null,72),
 ('account',61,5,51,null,null,11,null),('account',62,5,52,null,null,12,null),
 ('account',66,6,56,null,null,13,null)
) x(k,id,e,s,o,l,a,c);

insert into private.attendance_v2_identity_setup_issuers(
  designation_id,organization_id,employer_id,operator_actor_id,operator_staff_id,operator_assignment_version,
  operator_account_version,operator_authority_version,reviewer_actor_id,reviewer_staff_id,reviewer_assignment_version,
  reviewer_account_version,reviewer_authority_version,authority_basis_id,recorded_at,valid_from,valid_until)
values(pg_temp.ix(100),pg_temp.ix(1),pg_temp.ix(5),pg_temp.ix(11),pg_temp.ix(51),pg_temp.iver('assignment',81),
  pg_temp.iver('account',61),1,pg_temp.ix(12),pg_temp.ix(52),pg_temp.iver('assignment',82),pg_temp.iver('account',62),1,
  pg_temp.ix(94),now()-interval '1 day',pg_temp.iday()-1,pg_temp.iday()+7);
insert into private.attendance_v2_identity_setup_decisions(
  decision_id,designation_id,organization_id,employer_id,operation,legacy_staff_id,target_actor_id,
  mode_version,effective_from,effective_until,identity_evidence_id,recorded_at,approved_at,expires_at)
select pg_temp.ix(i),pg_temp.ix(100),pg_temp.ix(1),pg_temp.ix(5),'register',pg_temp.ix(s),pg_temp.ix(a),
  pg_temp.imode(),pg_temp.iday(),pg_temp.iday()+1,pg_temp.ix(i+80),
  now()-interval '10 minutes',now()-interval '1 minute',now()+interval '10 minutes'
from (values(101,33,13),(102,37,17),(103,36,16),(104,31,11)) x(i,s,a);
select pg_catalog.set_config('test.identity_setup_version',pg_temp.imode()::text,true);
select pg_temp.igrant(101,101,pg_temp.imode());
select pg_temp.igrant(108,101,pg_temp.imode()+1);
select pg_temp.igrant(109,102,pg_temp.imode());
select pg_temp.igrant(110,null,null,11,null,'owner_add');

grant execute on function pg_temp.ix(int),pg_temp.iactor(int,boolean),pg_temp.itoken(int) to authenticated;

set local role authenticated;
select pg_temp.iactor(11);
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(199)),null::jsonb,'missing attestation refuses');
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(2),pg_temp.ix(101)),null::jsonb,'decision never crosses workspace');
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(103)),null::jsonb,'foreign membership and staff source deny');
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(104)),null::jsonb,'cannot issue identity to self');
select pg_temp.iactor(14);
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101)),null::jsonb,'V1 owner without designation cannot read');
select pg_temp.iactor(11,true);
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101)),null::jsonb,'OAuth/MCP cannot review');
select pg_temp.iactor(11);
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101))->>'operation','register','explicit reviewed registration is available');
select ok(not (public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101))
  ?| array['targetActorId','personId','employerId','identityEvidenceId','accountVersion']),'no identity proof details are exposed');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(109)),false,'a proof for another decision is refused');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(108)),false,'a proof for a different mode version is refused');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(110)),false,'ordinary owner reauth cannot be reused');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint+1,pg_temp.itoken(101)),false,'operator expected mode mismatch refuses');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(101)),true,'the approved person is issued through session RPC');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(101)),false,'a consumed decision and proof cannot replay');
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(101)),null::jsonb,'used decision has no live review');
reset role;

select is((select count(*) from private.attendance_v2_identity_setup_consumptions),1::bigint,'a single consumption was recorded');
select is((select count(*) from private.attendance_v2_identity_revisions
  where employer_id=pg_temp.ix(5) and (actor_id=pg_temp.ix(13) or legacy_staff_id=pg_temp.ix(33))),2::bigint,
  'one scoped account and assignment are append-only facts');
select ok((select s.person_id<>pg_temp.ix(26) from private.attendance_v2_identity_staff s join
  private.attendance_v2_identity_revisions r on r.staff_id=s.staff_id
  where r.actor_id=pg_temp.ix(13) and r.employer_id=pg_temp.ix(5)),'other employer and same account do not automatically merge identities');
select is((select count(*) from private.attendance_v2_identity_revisions where kind='payroll'),0::bigint,'issuer does not guess payroll contracts');
select is((select count(*) from private.attendance_v2_privilege_events),0::bigint,'identity issuance grants no business permissions');
select is((select count(*) from public.audit_events where action_type='attendance_v2.identity.register'
  and organization_id=pg_temp.ix(1) and actor_id=pg_temp.ix(11)),1::bigint,'successful registration is audited once');

-- Reviewed V1 update happened elsewhere. The canonical issue retains the
-- original source and authors, and issues a separate account lineage.
update public.staffs set user_id=pg_temp.ix(15) where id=pg_temp.ix(33);
create function pg_temp.irelink(i int) returns void language sql as $$
  insert into private.attendance_v2_identity_setup_decisions(
    decision_id,designation_id,organization_id,employer_id,operation,legacy_staff_id,target_actor_id,staff_id,
    expected_employment_version,expected_assignment_version,expected_account_version,expected_account_authority_version,
    expected_account_incident_version,mode_version,effective_from,identity_evidence_id,recorded_at,approved_at,expires_at)
  select pg_temp.ix(i),pg_temp.ix(100),pg_temp.ix(1),r.employer_id,'rebind',a.legacy_staff_id,pg_temp.ix(15),r.staff_id,
    e.version,a.version,r.version,(proof->>'actorAuthorityVersion')::bigint,(proof->>'incidentVersion')::bigint,
    pg_temp.imode(),pg_temp.iday(),pg_temp.ix(i+80),now()-interval '1 minute',now(),now()+interval '10 minutes'
  from private.attendance_v2_identity_actor_account(pg_temp.ix(5),pg_temp.ix(13),clock_timestamp(),pg_temp.iday()) r
  join private.attendance_v2_identity_revisions a on (r.employer_id,r.staff_id)=(a.employer_id,a.staff_id) and a.kind='assignment'
  join private.attendance_v2_identity_revisions e on (a.employer_id,a.staff_id,a.employment_contract_id)=(e.employer_id,e.staff_id,e.entity_id)
  cross join lateral (select private.resolve_attendance_v2_identity_person(r.employer_id,r.staff_id,r.actor_id) as proof) p
  where proof is not null
$$;
select pg_temp.irelink(106);
select pg_temp.igrant(106,106,pg_temp.imode());
-- A reviewed incident followed by a clearance must not revive old approval.
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,impact_until,state,
  registered_at,approved_at,approved_by,approval_basis_id)
select pg_temp.ix(190),r.employer_id,r.staff_id,pg_temp.iday(),null,'blocked',
  clock_timestamp(),clock_timestamp(),pg_temp.ix(12),pg_temp.ix(191)
from private.attendance_v2_identity_actor_account(pg_temp.ix(5),pg_temp.ix(13),clock_timestamp(),pg_temp.iday()) r;
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,impact_until,state,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select incident_id,employer_id,staff_id,impact_from,impact_until,'cleared',clock_timestamp(),clock_timestamp(),
  pg_temp.ix(12),pg_temp.ix(192),version from private.attendance_v2_identity_incidents where incident_id=pg_temp.ix(190);
set local role authenticated;
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(106)),null::jsonb,
  'a cleared incident does not revive a review pinned before the incident');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(106),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(106)),false,
  'a cleared incident does not revive the old rebind decision');
reset role;
select pg_temp.irelink(107);
select pg_temp.igrant(107,107,pg_temp.imode());
-- A temporary overlapping account leaves a new authority generation even if
-- the original account row is again the only usable one.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
  registered_at,approved_at,approved_by,approval_basis_id)
select 'account',pg_temp.ix(193),r.employer_id,r.staff_id,r.actor_id,'approved',pg_temp.iday(),
  clock_timestamp(),clock_timestamp(),pg_temp.ix(12),pg_temp.ix(194)
from private.attendance_v2_identity_actor_account(pg_temp.ix(5),pg_temp.ix(13),clock_timestamp(),pg_temp.iday()) r;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,clock_timestamp(),clock_timestamp(),
  pg_temp.ix(12),pg_temp.ix(195),version from private.attendance_v2_identity_revisions where kind='account' and entity_id=pg_temp.ix(193);
set local role authenticated;
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(107)),null::jsonb,
  'restoring the original account does not restore its prior authority generation');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(107),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(107)),false,
  'a rebind approved before an intervening account conflict is refused');
reset role;
select pg_temp.irelink(105);
select pg_temp.igrant(105,105,pg_temp.imode());

set local role authenticated;
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(105))->>'operation','rebind','review exposes only the approved rebind');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(105),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(105)),true,'rebind writes new account and old revocation atomically');
reset role;
select is((select count(*) from private.attendance_v2_identity_actor_account(pg_temp.ix(5),pg_temp.ix(13),clock_timestamp(),pg_temp.iday())),
  0::bigint,'old employer-scoped actor cannot resolve');
select is((select count(*) from private.attendance_v2_identity_actor_account(pg_temp.ix(6),pg_temp.ix(13),clock_timestamp(),pg_temp.iday())),
  1::bigint,'old actor remains independent in other employer');
select is((select count(*) from private.attendance_v2_identity_actor_account(pg_temp.ix(5),pg_temp.ix(15),clock_timestamp(),pg_temp.iday())),
  1::bigint,'new actor has exactly one account');
select is((select count(*) from private.attendance_v2_identity_revisions where kind='assignment' and legacy_staff_id=pg_temp.ix(33)),
  1::bigint,'rebind does not rewrite or duplicate assignment history');
select is((select count(*) from private.attendance_v2_identity_revisions
  where kind='account' and employer_id=pg_temp.ix(5) and actor_id=pg_temp.ix(13) and state='approved'
    and entity_id<>pg_temp.ix(193)),
  1::bigint,'original approval and actors retained in history');
select is((select count(*) from public.audit_events where action_type='attendance_v2.identity.rebind'
  and organization_id=pg_temp.ix(1) and actor_id=pg_temp.ix(11)),1::bigint,'successful relink audited exactly once');

insert into private.attendance_v2_identity_setup_retractions values(pg_temp.ix(100),pg_temp.ix(1),pg_temp.ix(5),pg_temp.ix(187));

set local role authenticated;
select is(public.get_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(102)),null::jsonb,'retracted designation closes review');
select is(public.apply_attendance_v2_identity_setup_decision(pg_temp.ix(1),pg_temp.ix(102),
  current_setting('test.identity_setup_version')::bigint,pg_temp.itoken(109)),false,'retraction closes even still-fresh token');
reset role;
select ok((select used_at is null from public.reauth_grants where token_hash=
  encode(extensions.digest(pg_temp.itoken(109),'sha256'),'hex')),'denial does not consume a capability');
select is((select count(*) from private.attendance_v2_identity_setup_consumptions),2::bigint,'only the explicit registration and relink were consumed');

select * from finish();
rollback;
