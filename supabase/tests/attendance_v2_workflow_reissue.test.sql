-- #291. Exercise the actual #510 grants and the ordinary submit/approval
-- RPCs. A second pending case is backdated solely to test deadline expiry.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(20);
select ok((select relrowsecurity and relforcerowsecurity and not exists(
  select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where has_table_privilege(role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE'))
  from pg_class c where c.oid='private.attendance_v2_workflow_reissues'::regclass),'no direct access to the audit chain');
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values('private.attendance_v2_workflow_reviewer(private.attendance_v2_workflow_cases,timestamptz)'),
                    ('private.attendance_v2_reissue_plan(private.attendance_v2_workflow_cases)'),
                    ('private.attendance_v2_reserved_leave(uuid)'),
                    ('private.attendance_v2_leave_recovery_plan(private.attendance_v2_workflow_cases)'),
                    ('private.reissue_attendance_v2_workflow(uuid,uuid)'),
                    ('public.reissue_attendance_v2_workflow(uuid,uuid)'),
                    ('public.list_attendance_v2_workflow_reissues(uuid)')) f(signature)
  where has_function_privilege(role_name,signature::regprocedure,'EXECUTE')
       is distinct from (role_name='authenticated' and signature like 'public.%')), 'only authenticated may invoke the two public RPCs');
create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('29100000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Tokyo')::date
$$;
create function pg_temp.sign_in(i int) returns void language sql volatile as $$
  select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(i),'role','authenticated',
    'session_id','fixture-291-'||i)::text,true)
$$;
insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.k(i),'authenticated','authenticated',now(),now() from generate_series(11,15) i;
insert into public.organizations(id,name) values (pg_temp.k(1),'Synthetic A'),(pg_temp.k(2),'Synthetic B');
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.k(1),pg_temp.k(i),'member' from generate_series(11,15) i;
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.k(2),pg_temp.k(15),'member');
insert into public.profiles(id,name,last_organization_id) values(pg_temp.k(14),'Operator',pg_temp.k(1)),(pg_temp.k(15),'Applicant',pg_temp.k(1)),(pg_temp.k(13),'Previous',pg_temp.k(1))
  on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.staffs(id,organization_id,user_id,name) values
  (pg_temp.k(34),pg_temp.k(1),pg_temp.k(14),'New reviewer'),
  (pg_temp.k(33),pg_temp.k(1),pg_temp.k(13),'First reviewer'),
  (pg_temp.k(35),pg_temp.k(1),pg_temp.k(15),'Synthetic original'),
  (pg_temp.k(36),pg_temp.k(2),pg_temp.k(15),'Synthetic second workplace');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.k(i)::text,'fixture-291-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(11,15) i;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.k(1),'formal');
insert into private.attendance_v2_identity_people
select pg_temp.k(i+10),now()-interval '120 days',now()-interval '100 days',pg_temp.k(11),pg_temp.k(180)
from generate_series(11,15) i;
insert into private.attendance_v2_identity_employers
values(pg_temp.k(5),now()-interval '120 days',now()-interval '100 days',pg_temp.k(11),pg_temp.k(181));
insert into private.attendance_v2_identity_staff
select pg_temp.k(i+40),pg_temp.k(5),pg_temp.k(i+10),now()-interval '120 days',now()-interval '100 days',pg_temp.k(11),pg_temp.k(182)
from generate_series(11,15) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,
  actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select kind,pg_temp.k(id),pg_temp.k(5),pg_temp.k(staff),pg_temp.k(org),pg_temp.k(legacy),pg_temp.k(actor),pg_temp.k(contract),
  'approved',pg_temp.today()-100,pg_temp.today()+30,now()-interval '99 days',now()-interval '98 days',pg_temp.k(11),pg_temp.k(183)
from (
  select * from (values ('employer',5,null::int,null::int,null::int,null::int,null::int),('employment',75,55,null,null,null,null),
    ('assignment',85,55,1,35,null,75),('assignment',86,55,2,36,null,75),
    ('employment',74,54,null,null,null,null),('assignment',84,54,1,34,null,74),
    ('employment',73,53,null,null,null,null),('assignment',83,53,1,33,null,73)) r
  union all
  select k,j,i+40,null,null,a,null from generate_series(11,15) i
    cross join lateral (values('staff',i+40,null),('account',i+60,i)) s(k,j,a)
) x(kind,id,staff,org,legacy,actor,contract);
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
  assignment_version,employment_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.k(111),pg_temp.k(1),pg_temp.k(5),pg_temp.k(6),'worker',pg_temp.k(55),
  (select version from private.attendance_v2_identity_revisions where kind='assignment' and entity_id=pg_temp.k(85)),
  (select version from private.attendance_v2_identity_revisions where kind='employment' and entity_id=pg_temp.k(75)),
  pg_temp.k(184),pg_temp.today()-90,pg_temp.today()+20,true;

create function pg_temp.issue(i int,a int,t int,op text,basis bigint) returns bigint language plpgsql as $$
declare
  issuer jsonb; holder jsonb; grant_id bigint; subject uuid; relation_name text;
  binding bigint:=(select version from private.attendance_v2_privilege_bindings where binding_id=pg_temp.k(111));
begin
  perform pg_temp.sign_in(a);
  issuer:=private.resolve_attendance_v2_identity_person(pg_temp.k(5),pg_temp.k(a+40),pg_temp.k(a));
  holder:=private.resolve_attendance_v2_identity_person(pg_temp.k(5),pg_temp.k(t+40),pg_temp.k(t));
  if op is not null then subject:=pg_temp.k(25); relation_name:='other'; end if;
  insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
    actor_person_id,actor_account_version,actor_authority_version,binding_version,target_record_id,target_actor_id,
    target_staff_id,target_person_id,target_account_version,target_authority_version,subject_person_id,operation,relation,
    independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
  values(pg_temp.k(i),pg_temp.k(1),pg_temp.k(5),case when op is null then 'initial' else 'issue' end,pg_temp.k(a),pg_temp.k(a+40),
    pg_temp.k(a+10),(issuer->>'accountVersion')::bigint,(issuer->>'actorAuthorityVersion')::bigint,binding,pg_temp.k(i+10),pg_temp.k(t),
    pg_temp.k(t+40),pg_temp.k(t+10),(holder->>'accountVersion')::bigint,(holder->>'actorAuthorityVersion')::bigint,subject,op,relation_name,
    pg_temp.k(i+20),pg_temp.today(),now()-interval '2 minutes',now()-interval '1 minute',now()+interval '5 minutes','Synthetic');
  insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
    holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,subject_person_id,operation,relation,binding_version,
    scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,mode_version)
  values(pg_temp.k(i+10),pg_temp.k(1),pg_temp.k(5),case when op is null then 'responsible' else 'grant' end,true,pg_temp.k(i),pg_temp.k(t),
    pg_temp.k(t+10),pg_temp.k(t+40),(holder->>'accountVersion')::bigint,(holder->>'actorAuthorityVersion')::bigint,
    subject,op,relation_name,binding,pg_temp.today()-80,pg_temp.today()+8,pg_temp.today(),pg_temp.today()+8,pg_temp.k(a+10),basis,
    (select state_version from private.attendance_v2_office_controls where organization_id=pg_temp.k(1))) returning version into grant_id;
  return grant_id;
end $$;
select pg_temp.issue(120,11,12,null,null) as responsible \gset
select pg_temp.issue(121,12,14,'attendance-view-detail',:responsible) as detail \gset
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
 select pg_temp.k(1),pg_temp.k(15),id,pg_temp.k(35) from public.organization_members
 where organization_id=pg_temp.k(1) and user_id=pg_temp.k(15);
insert into private.attendance_v2_workflow_cases(ticket,organization_id,employer_id,worker_id,actor_id,reviewer,
 reviewer_staff,reviewer_assignment,reviewer_proof,actor_proof,grant_version,mode_version,assignment_version,
 authority_id,source_version,purpose,effective_day,expires_at)
 select pg_temp.k(i),pg_temp.k(1),pg_temp.k(5),pg_temp.k(55),pg_temp.k(15),pg_temp.k(13),pg_temp.k(53),
   (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(83)),
   private.resolve_attendance_v2_identity_person(pg_temp.k(5),pg_temp.k(53),pg_temp.k(13)),
   private.resolve_attendance_v2_identity_person(pg_temp.k(5),pg_temp.k(55),pg_temp.k(15)),
   g.grant_version,o.state_version,a.version,gen_random_uuid(),pg_temp.k(i+10),'work_limit',
   (date_trunc('month',pg_temp.today()::timestamp)-interval '1 month')::date,
   case when i=201 then now()-interval '10 seconds' else now()+interval '1 hour' end
 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o using(organization_id)
 join private.attendance_v2_identity_revisions a on a.entity_id=pg_temp.k(85)
 cross join generate_series(200,203) i where o.organization_id=pg_temp.k(1);
insert into private.attendance_v2_work_limit_requests
 select pg_temp.k(i),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'{[0,18000)}','{[0,36000)}',36000,90
 from generate_series(210,213) i;
insert into private.attendance_v2_workflow_events(ticket,actor_id,action,recorded_at)
 values(pg_temp.k(201),pg_temp.k(15),'submit',now()-interval '1 minute');
select pg_temp.sign_in(15);
select is(public.attendance_v2_workflow(pg_temp.k(1),pg_temp.k(200),'submit')->>'phase','submit','normal submission');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(200)),null::jsonb,'valid review cannot be replaced');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(201)),null::jsonb,'view grant alone cannot replace an expired case');
select is(public.attendance_v2_workflow(pg_temp.k(1),pg_temp.k(202),'submit')->>'phase','submit','unrelated submission');
select pg_temp.sign_in(13);
select is(public.attendance_v2_workflow(pg_temp.k(1),pg_temp.k(202),'reject')->>'phase','reject','other case already decided');
update public.staffs set archived_at=now() where id=pg_temp.k(33);
select pg_temp.issue(122,12,14,'attendance-approve',:responsible) as approval \gset
select pg_temp.sign_in(15);
select is(public.list_attendance_v2_workflow_reissues(pg_temp.k(1)),
  jsonb_build_array(jsonb_build_object('ticket',pg_temp.k(200),'purpose','work_limit','reason','reviewer',
    'day',(date_trunc('month',pg_temp.today()::timestamp)-interval '1 month')::date),
   jsonb_build_object('ticket',pg_temp.k(201),'purpose','work_limit','reason','expired',
    'day',(date_trunc('month',pg_temp.today()::timestamp)-interval '1 month')::date)),
  'only pending stale cases, no figures, grant or reviewer metadata');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(2),pg_temp.k(200)),null::jsonb,'wrong office denied');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(202)),null::jsonb,'reject cannot be reopened');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(203)),null::jsonb,'draft is not submitted');
create temp table recovery as select public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(200)) result;
select ok((select result->>'ticket' is not null from recovery),'new ticket');
select is(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(200)),(select result from recovery),'retry returns one successor');
select ok(public.reissue_attendance_v2_workflow(pg_temp.k(1),pg_temp.k(201)) is not null,'expired ticket also reissued');
select is(public.list_attendance_v2_workflow_reissues(pg_temp.k(1)),'[]'::jsonb,'no consumed tickets remain');
select is(public.attendance_v2_workflow(pg_temp.k(1),(select (result->>'ticket')::uuid from recovery),'approve'),null::jsonb,'applicant cannot approve');
select pg_temp.sign_in(13);
select is(public.attendance_v2_workflow(pg_temp.k(1),pg_temp.k(200),'approve'),null::jsonb,'no approval on retired instruction');
select pg_temp.sign_in(14);
select is(public.attendance_v2_workflow(pg_temp.k(1),(select (result->>'ticket')::uuid from recovery),'approve')->>'phase','approve',
 'current person approves through the existing RPC');
select is(public.attendance_v2_workflow(pg_temp.k(1),(select (result->>'ticket')::uuid from recovery),'approve'),null::jsonb,'approval cannot repeat');
select pg_temp.sign_in(15);
select ok((select count(*)=1 from private.attendance_v2_workflow_applied a join private.attendance_v2_workflow_reissues r using(ticket)
    where r.organization_id=pg_temp.k(1))
  and (select count(*)=2 from public.audit_events where organization_id=pg_temp.k(1) and action_type='attendance_v2.workflow.reissue')
  and (select count(*)=2 from public.notifications where organization_id=pg_temp.k(1) and event_type='attendance.pending' and user_id=pg_temp.k(14))
  and (select count(*)=1 from private.attendance_v2_workflow_events where ticket=pg_temp.k(200) and action='submit')
  and public.attendance_v2_workflow(pg_temp.k(1),(select (result->>'ticket')::uuid from recovery),'read')->>'phase'='approve',
  'one applied result, one audit and notice per reissue, preserved history, applicant reads result');
select * from finish();
rollback;
