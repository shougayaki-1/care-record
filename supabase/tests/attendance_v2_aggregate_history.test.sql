-- #510 isolated synthetic, rollback on success; no runtime privileges.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
create function pg_temp.vi(i int) returns uuid language sql immutable
as $$select ('15100000-7800-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid$$;
create function pg_temp.vday() returns date language sql stable
as $$select (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date$$;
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
  (select version from private.attendance_v2_identity_revisions where kind='assignment'),
  (select version from private.attendance_v2_identity_revisions where kind='employment'),
  (select version from private.attendance_v2_identity_revisions where kind='payroll'),
  pg_temp.vi(184),pg_temp.vday()-1,pg_temp.vday()+20,true;
insert into public.organization_members(organization_id,user_id,role)
select pg_temp.vi(1),pg_temp.vi(i),'member' from generate_series(11,12) i;
create function pg_temp.reserve(a int,ch text,r int,ids int[],v bigint default 1,m int default 2)
returns boolean language plpgsql as $$
begin
 perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.vi(a),'role','authenticated')::text,true);
 return private.attendance_v2_reserve_aggregate(pg_temp.vi(5),pg_temp.vi(1),ch,pg_temp.vi(r),v,
   array(select pg_temp.vi(i) from unnest(ids) i),m);
end$$;
select plan(14);
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) x(r)
 where has_function_privilege(r,'private.attendance_v2_reserve_aggregate(uuid,uuid,text,uuid,bigint,uuid[],integer)','execute')
 or has_table_privilege(r,'private.attendance_v2_aggregate_attempts','select,insert,update,delete,truncate')),'no runtime grants');
select ok((select relrowsecurity and relforcerowsecurity from pg_class
 where oid='private.attendance_v2_aggregate_attempts'::regclass),'RLS forced');
select ok(pg_temp.reserve(11,'web',91,array[21,22,23]),'first fixed release');
select ok(pg_temp.reserve(12,'api',91,array[23,21,22]),'same immutable release reordered');
select ok(not pg_temp.reserve(12,'mcp',92,array[21,22,24]),'one changed across channels and actors');
select ok(not pg_temp.reserve(11,'export',91,array[21,22]),'no subset');
select ok(not pg_temp.reserve(11,'job',91,array[21,22,23],2),'no new version reuse');
select ok(not pg_temp.reserve(11,'cache',93,array[24]),'no singleton');
select ok(not pg_temp.reserve(11,'web',93,array[24,24]),'duplicates cannot pad');
select ok(not pg_temp.reserve(11,'api',93,array[24,98]),'unknown employee');
select ok(not pg_temp.reserve(11,'web',93,array[24,25],1,null),'unknown threshold');
select ok(pg_temp.reserve(11,'web',93,array[24,25]),'disjoint release');
select is((select count(*) from public.audit_events where action_type='attendance_v2.aggregate.reserve'
 and outcome='failure' and organization_id=pg_temp.vi(1)),7::bigint,'all seven refusals audited');
select is((select count(*) from private.attendance_v2_aggregate_attempts where allowed),3::bigint,'only committed releases');
select * from finish();
rollback;
