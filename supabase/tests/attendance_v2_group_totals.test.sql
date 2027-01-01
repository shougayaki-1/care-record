begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(41);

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
  pg_temp.vday()-50,pg_temp.vday()+50,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183)
from (values ('employer',5,null::integer,null::integer,null::integer,null::integer,null::integer),('employment',75,55,null,null,null,null),
  ('assignment',85,55,1,35,null,75),('payroll',95,55,null,null,null,75)) x(k,i,s,o,l,a,c)
union all
select k,pg_temp.vi(j),pg_temp.vi(5),pg_temp.vi(i+40),null,null,pg_temp.vi(a),null,'approved',
  pg_temp.vday()-50,pg_temp.vday()+50,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183)
from pg_catalog.generate_series(11,15) i cross join lateral(values('staff',i+40,null),('account',i+60,i)) y(k,j,a);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
  assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.vi(111),pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(6),'worker',pg_temp.vi(55),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and staff_id=pg_temp.vi(55) and kind='assignment'),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and staff_id=pg_temp.vi(55) and kind='employment'),
  (select version from private.attendance_v2_identity_revisions where employer_id=pg_temp.vi(5) and staff_id=pg_temp.vi(55) and kind='payroll'),
  pg_temp.vi(184),pg_temp.vday()-40,pg_temp.vday()+40,true;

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
select pg_temp.vi(1) as office,pg_temp.vi(11) as operator,pg_temp.vi(600) as release_id,
 date_trunc('month',pg_temp.vday()::timestamp)::date as first_day,
 (date_trunc('month',pg_temp.vday()::timestamp)+interval '1 month')::date as next_month \gset
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.vi(1),pg_temp.vi(i),'member' from generate_series(11,15) i;
insert into public.profiles(id,name,last_organization_id)
 select pg_temp.vi(i),'Synthetic',pg_temp.vi(1) from generate_series(11,15) i
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.staffs(id,organization_id,name)
 select pg_temp.vi(i+20),pg_temp.vi(1),'Synthetic participant' from generate_series(13,14) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
 employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.vi(id),pg_temp.vi(5),pg_temp.vi(i+40),pg_temp.vi(org),pg_temp.vi(legacy),pg_temp.vi(contract),
 'approved',pg_temp.vday()-50,pg_temp.vday()+50,now()-interval '5 days',now()-interval '4 days',pg_temp.vi(11),pg_temp.vi(183)
from generate_series(13,14) i cross join lateral(values('employment',i+60,null::int,null::int,null::int),
 ('assignment',i+70,1,i+20,i+60),('payroll',i+80,null,null,i+60)) a(k,id,org,legacy,contract);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
 assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.vi(500+i),pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(6),'worker',pg_temp.vi(i+40),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.vi(i+70) and kind='assignment'),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.vi(i+60) and kind='employment'),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.vi(i+80) and kind='payroll'),
 pg_temp.vi(450+i),pg_temp.vday()-40,pg_temp.vday()+40,true from generate_series(13,14) i;
insert into private.attendance_v2_sealed_results(organization_id,staff_id,close_kind,period_start,period_end_exclusive,mode_version,
 input_revision,rule_revision,result_revision,source_revision,confirmed_worked_seconds)
select pg_temp.vi(1),pg_temp.vi(i+40),'attendance',:'first_day',:'next_month',pg_temp.vmode(),
 'approved','ordinary','confirmed-'||i,'source',3600*(i-3) from generate_series(13,15) i;
insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,state,active_result_version)
select organization_id,staff_id,close_kind,period_start,period_end_exclusive,'finalized',result_version
from private.attendance_v2_sealed_results where organization_id=pg_temp.vi(1);
insert into private.attendance_v2_total_releases(release_id,organization_id,employer_id,office_id,group_id,period_start,
 minimum_people,bindings,results,mode_version,policy_id,approval_id,expires_at)
select pg_temp.vi(i),pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(6),pg_temp.vi(700+i),:'first_day',2,
 array_agg(b.version order by s.staff_id),array_agg(s.result_version order by s.staff_id),
 pg_temp.vmode(),pg_temp.vi(604),pg_temp.vi(900+i),now()+interval '20 minutes'
 from (values(600,array[13,14]),(601,array[13,15]),(602,array[15]),(603,array[14,15])) grp(i,ids)
 cross join lateral unnest(ids) j
 join private.attendance_v2_privilege_bindings b on b.staff_id=pg_temp.vi(j+40)
 join private.attendance_v2_sealed_results s on s.staff_id=b.staff_id
 group by i;
insert into private.attendance_v2_total_authorities(release_id,holder_id,membership_id,role_name,staff_id,
 account_version,authority_version,issuer_version,decision_id,channel,expires_at)
select r.release_id,pg_temp.vi(11),m.id,m.role::text,pg_temp.vi(51),(proof->>'accountVersion')::bigint,
 (proof->>'actorAuthorityVersion')::bigint,pg_temp.vevent(141),gen_random_uuid(),channel,now()+interval '10 minutes'
 from private.attendance_v2_total_releases r join public.organization_members m using(organization_id)
 cross join (values('api'),('web'),('cache'),('job'),('export'),('mcp')) z(channel)
 cross join lateral (select private.resolve_attendance_v2_identity_person(pg_temp.vi(5),pg_temp.vi(51),pg_temp.vi(11)) proof) v
 where m.user_id=pg_temp.vi(11);
select pg_temp.vactor(11) as user_session \gset
select 'aggregate' as action,grant_version from private.attendance_v2_total_authorities
 where release_id=:'release_id' and channel='mcp' \gset
-- Real close heads and assignment bindings. No stand-in for the release
-- authorization or the shared aggregate history.
select ok(not exists(select from (values ('anon'),('authenticated'),('mcp_import'),('service_role')) a(n)
 cross join(values('private.attendance_v2_total_artifacts'),('private.attendance_v2_total_authorities'),
 ('private.attendance_v2_total_stops'),('private.attendance_v2_total_releases')) t(v)
 where has_table_privilege(a.n,t.v,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 or has_function_privilege(a.n,'private.attendance_v2_prepare_total(bigint,text)','execute')
 or has_function_privilege(a.n,'private.attendance_v2_publish_total(uuid,uuid,text,bigint,bigint)','execute')),
 'runtime cannot mint grants, prepare or read artifacts directly');
select ok((select count(*)=4 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
 where oid in ('private.attendance_v2_total_artifacts'::regclass,'private.attendance_v2_total_releases'::regclass,
 'private.attendance_v2_total_stops'::regclass,'private.attendance_v2_total_authorities'::regclass)),'forced RLS');
create function pg_temp.total(i integer,ch text) returns jsonb language sql volatile as $$
 select public.read_attendance_group_total(pg_temp.vi(1),pg_temp.vi(i),ch)
$$;
select ok(public.has_attendance_total_access(:'office'),'authorized form without a list');
select is(pg_temp.total(600,'cache'),null::jsonb,'no cache fallback to current');
select is(pg_temp.total(600,'export'),null::jsonb,'no export fallback to current');
select is(pg_temp.total(600,'mcp'),null::jsonb,'no MCP from a web session');
select is(pg_temp.total(600,'job'),null::jsonb,'a recalculation job cannot disclose anything');
select is(public.read_attendance_group_total(pg_temp.vi(2),pg_temp.vi(600),'api'),null::jsonb,'different organization');
select pg_temp.vactor(13) as other_session \gset
select ok(not public.has_attendance_total_access(:'office'),'membership does not expose the form');
select is(pg_temp.total(600,'web'),null::jsonb,'ordinary membership confers no total');
select pg_temp.vactor(11) as original_session \gset
select private.attendance_v2_prepare_total(g.grant_version,kind) from private.attendance_v2_total_authorities g
 cross join (values('cache'),('export'),('cache')) z(kind) where channel='job';
select is((select count(*) from private.attendance_v2_total_artifacts),6::bigint,'retries are inert, small group suppressed');
select is((select count(*) from private.attendance_v2_aggregate_attempts),0::bigint,'calculation is not disclosure');
select is(pg_temp.total(600,'web'),'{"totalSeconds":75600}'::jsonb,'A07 fixed confirmed hours only, no count');
select is(pg_temp.total(600,'api'),'{"totalSeconds":75600}'::jsonb,'same release through API');
select is(pg_temp.total(600,'cache'),'{"totalSeconds":75600}'::jsonb,'only current authorized cache');
select is(pg_temp.total(600,'export'),'{"totalSeconds":75600}'::jsonb,'check again when downloading');
select is(pg_temp.total(601,'api'),null::jsonb,'A08 one-person change by API');
select is(pg_temp.total(601,'cache'),null::jsonb,'A27 one-person change by cache');
select is(pg_temp.total(601,'export'),null::jsonb,'A27 one-person change by export');
select is(pg_temp.total(602,'web'),null::jsonb,'insufficient population');
select ok((select count(*)=4 and bool_and(people='{}') from private.attendance_v2_aggregate_attempts
 where not allowed),'denials counted internally with no population');
savepoint before_revocation;

insert into private.attendance_v2_total_stops(grant_version,basis_id)
 select grant_version,gen_random_uuid() from private.attendance_v2_total_authorities
 where channel='export' and release_id=pg_temp.vi(600);
select (pg_temp.total(600,'export') is not distinct from null::jsonb) as after_change_1 \gset
select (pg_temp.total(600,'web') is not distinct from '{"totalSeconds":75600}'::jsonb) as after_change_2 \gset
insert into private.attendance_v2_total_stops(grant_version,basis_id)
 select grant_version,gen_random_uuid() from private.attendance_v2_total_authorities
 where channel='job' and release_id=pg_temp.vi(600);
select (pg_temp.total(600,'cache') is not distinct from null::jsonb) as after_change_3 \gset
select ((select count(*) from private.attendance_v2_total_artifacts) is not distinct from 6::bigint) as after_change_4 \gset
rollback to before_revocation;
update private.attendance_v2_close_heads set state='reopened',active_result_version=null
 where staff_id=pg_temp.vi(53) and close_kind='attendance';
select (pg_temp.total(600,'cache') is not distinct from null::jsonb) as after_change_5 \gset
select (pg_temp.total(600,'web') is not distinct from null::jsonb) as after_change_6 \gset
rollback to before_revocation;
insert into private.attendance_v2_dependency_receipts(source_kind,source_key,organization_id,employer_id,worker_id,
 effective_from,effective_until,effect) values('payroll-rate','rate',pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(53),
 :'first_day',:'next_month','payroll');
select (pg_temp.total(600,'web') is not distinct from '{"totalSeconds":75600}'::jsonb) as after_change_7 \gset
insert into private.attendance_v2_dependency_receipts(source_kind,source_key,organization_id,employer_id,worker_id,
 effective_from,effective_until,effect) values('actual','time',pg_temp.vi(1),pg_temp.vi(5),pg_temp.vi(53),
 :'first_day',:'next_month','time');
select (pg_temp.total(600,'export') is not distinct from null::jsonb) as after_change_8 \gset
rollback to before_revocation;
select ok(:'after_change_1'::boolean,'revoke after generation rejects retrieval');
select ok(:'after_change_2'::boolean,'other independent grant unaffected');
select ok(:'after_change_3'::boolean,'producer invalidation stops cached release');
select ok(:'after_change_4'::boolean,'previous artifacts preserved');
select ok(:'after_change_5'::boolean,'reopened source stops cached reading');
select ok(:'after_change_6'::boolean,'reopened source is not treated as zero');
select ok(:'after_change_7'::boolean,'A38 a pay-only change does not mutate attendance');
select ok(:'after_change_8'::boolean,'time re-evaluation holds the prior downloadable version');
-- Exercise the registered MCP RPC under the real OAuth role. A grant for
-- one release and channel must not disclose another release or payroll.
grant execute on function pg_temp.vi(int) to mcp_import;
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
select gen_random_uuid() as client,gen_random_uuid() as sid,gen_random_uuid() as permit \gset
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
 values(:'client','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values(gen_random_uuid(),:'operator',:'client','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
 select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where client_id=:'client';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values(:'sid',:'operator',:'client',clock_timestamp());
insert into private.attendance_v2_mcp_permits
 (permit_id,organization_id,actor_id,membership_id,membership_role,client_id,session_id,consent_at,purpose,
 resource_id,mode_version,grant_version,actor_consent_id,authority_id,approved_by,expires_at)
select :'permit',:'office',:'operator',m.id,m.role::text,:'client',:'sid',c.granted_at,'aggregate',
 :'release_id',pg_temp.vmode(),:'grant_version',gen_random_uuid(),gen_random_uuid(),pg_temp.vi(12),clock_timestamp()+interval '10 minutes'
 from public.organization_members m join auth.oauth_consents c using(user_id)
 where m.organization_id=:'office' and c.client_id=:'client';
set local role authenticated;
select is(public.attendance_connector_choices(:'office',:'permit','confirm'),'{"state":"confirmed"}'::jsonb,
 'individual consent for the reviewed aggregate');
set local role mcp_import;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'operator','role','mcp_import','exp',4102444800,
  'client_id',:'client','session_id',:'sid')::text,true) as token_context \gset
select is(public.read_mcp_attendance_review(:'office','aggregate',:'release_id'),'{"totalSeconds":75600}'::jsonb,
 'approved aggregate has exactly one field and no roster or payroll');
select is(public.read_mcp_attendance_review(:'office','own-payroll',:'release_id'),null::jsonb,'no payroll expansion');
select is(public.read_mcp_attendance_review(pg_temp.vi(2),'aggregate',:'release_id'),null::jsonb,'no cross-office aggregate');
select is(public.read_mcp_attendance_review(:'office','aggregate',pg_temp.vi(601)),null::jsonb,'no different resource');
reset role;
insert into private.attendance_v2_total_stops(grant_version,basis_id) values(:'grant_version',gen_random_uuid());
set local role mcp_import;
select is(public.read_mcp_attendance_review(:'office','aggregate',:'release_id'),null::jsonb,'source revocation invalidates even a confirmed permit');
reset role;
select * from finish();
rollback;
