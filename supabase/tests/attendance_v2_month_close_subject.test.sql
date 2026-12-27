-- #291. Real #201 gates in a rolled-back fixture. A staff administrator
-- can legitimately change both public.staffs.name and user_id on one row.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(13);
with methods(name) as (values
  ('private.attendance_v2_month_close_subject_current(private.attendance_v2_month_close_cases,date)'),
  ('private.attendance_v2_month_close_grants(private.attendance_v2_month_close_cases)'),
  ('private.attendance_v2_month_revision_scope(private.attendance_v2_month_close_cases,text)'))
select ok(not p.prosecdef and p.provolatile='v'
  and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
  and not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_function_privilege(r.actor,p.oid,'EXECUTE')),name||' remains private')
from methods join pg_catalog.pg_proc p on p.oid=methods.name::regprocedure;

create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('58000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Asia/Tokyo')::date
$$;
create function pg_temp.sign_in(i int) returns void language sql volatile as $$
  select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(i),'role','authenticated',
    'session_id','fixture-580-'||i)::text,true)
$$;
insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.k(i),'authenticated','authenticated',now(),now() from generate_series(11,15) i;
insert into public.organizations(id,name) values (pg_temp.k(1),'Synthetic A'),(pg_temp.k(2),'Synthetic B');
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.k(1),pg_temp.k(i),'member' from generate_series(11,15) i;
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.k(2),pg_temp.k(15),'member');
insert into public.profiles(id,name,last_organization_id) values(pg_temp.k(14),'Operator',pg_temp.k(1))
  on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.staffs(id,organization_id,user_id,name) values
  (pg_temp.k(35),pg_temp.k(1),pg_temp.k(15),'Synthetic original'),
  (pg_temp.k(36),pg_temp.k(2),pg_temp.k(15),'Synthetic second workplace');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.k(i)::text,'fixture-580-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(11,15) i;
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
    ('assignment',85,55,1,35,null,75),('assignment',86,55,2,36,null,75)) r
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
select pg_temp.issue(122,12,14,'attendance-finalize',:responsible) as finalize \gset
select pg_temp.issue(123,12,14,'attendance-reopen',:responsible) as reopen \gset
select private.record_attendance_v2_month_close_case(pg_temp.k(1),pg_temp.k(5),pg_temp.k(6),pg_temp.k(55),
  (date_trunc('month',pg_temp.today()::timestamp)-interval '1 month')::date,:detail,:finalize,'Synthetic A',now()+interval '10 minutes')
  as ticket \gset
select pg_temp.sign_in(14);
select is(public.list_attendance_v2_assigned_close_cases(pg_temp.k(1))#>>'{items,0,workerLabel}','Synthetic original',
  'a second workplace for the same canonical worker does not hide a valid initial ticket');
select is(public.read_attendance_v2_month_close_case(pg_temp.k(1),:'ticket')->>'workerLabel','Synthetic original',
  'the incomplete month already requires a verified label');
select ok(private.attendance_v2_month_revision_scope(c,'attendance-reopen') is not null
  and private.attendance_v2_month_revision_scope(c,'attendance-finalize') is not null,'both revision grants are valid')
  from private.attendance_v2_month_close_cases c where c.case_id=:'ticket';

update public.staffs set user_id=pg_temp.k(13),name='Synthetic replacement' where id=pg_temp.k(35);
select is(public.list_attendance_v2_assigned_close_cases(pg_temp.k(1)),null::jsonb,'another active member cannot inherit a ticket');
select is(public.read_attendance_v2_month_close_case(pg_temp.k(1),:'ticket'),null::jsonb,'the old ticket link cannot disclose the new name');
select ok(private.attendance_v2_month_revision_scope(c,'attendance-reopen') is null
  and private.attendance_v2_month_revision_scope(c,'attendance-finalize') is null,'no reopening or resealing under a reassigned name')
  from private.attendance_v2_month_close_cases c where c.case_id=:'ticket';
update public.staffs set user_id=null where id=pg_temp.k(35);
select is(public.read_attendance_v2_month_close_case(pg_temp.k(1),:'ticket'),null::jsonb,'unlinked staff are withheld');
update public.staffs set user_id=pg_temp.k(15),name='Synthetic renamed' where id=pg_temp.k(35);
select is(public.read_attendance_v2_month_close_case(pg_temp.k(1),:'ticket')->>'workerLabel','Synthetic renamed',
  'the same verified person may change their display name');
update auth.users set banned_until=now()+interval '1 day' where id=pg_temp.k(15);
select is(public.list_attendance_v2_assigned_close_cases(pg_temp.k(1)),null::jsonb,'a suspended canonical actor is withheld');
select is(public.read_attendance_v2_month_close_case(pg_temp.k(1),:'ticket'),null::jsonb,'a suspended actor cannot appear in detail');
select * from finish();
rollback;
