-- #573. Exercise the installed prefilter separately from #540's
-- navigation and #402's locked authorization. No synthetic grant is
-- installed in the real ledgers. Staff, accounts and memberships are
-- real rows in this rollback-only test.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(10);
create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('69500000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
$$;
insert into auth.users(id,aud,role,created_at,updated_at)
  select pg_temp.k(i),'authenticated','authenticated',now(),now() from generate_series(10,13) i;
insert into public.organizations(id,name) values(pg_temp.k(1),'Synthetic queue');
insert into public.organization_members(organization_id,user_id,role)
  select pg_temp.k(1),pg_temp.k(i),'member' from generate_series(10,13) i;
insert into public.staffs(id,organization_id,user_id,name)
  select pg_temp.k(30+i),pg_temp.k(1),pg_temp.k(10+i),'Synthetic worker' from generate_series(1,2) i;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.k(10),'role','authenticated')::text,true);

-- Run the actual SELECT against transaction-local copies of the private
-- table shapes. Keep the auth and V1 relations and membership check intact.
do $$
declare
  q text:=pg_get_viewdef('private.attendance_v2_payroll_candidate_queue'::regclass);
  t text;
begin
  foreach t in array array['month_close_artifacts','close_heads','month_close_cases','privilege_bindings',
    'office_controls','identity_revisions','privilege_events','worker_binding_case_applications','worker_binding_cases']
  loop
    t:='attendance_v2_'||t;
    execute format('create temp table %I as table private.%I with no data',t,t);
    q:=replace(q,'private.'||t,'pg_temp.'||t);
  end loop;
  execute 'create temp view candidates as '||q;
end $$;
insert into pg_temp.attendance_v2_office_controls(organization_id,state_version,mode) values(pg_temp.k(1),1,'formal');
insert into pg_temp.attendance_v2_identity_revisions(version,organization_id,employer_id,staff_id,kind,state,legacy_staff_id)
  select 40+i,pg_temp.k(1),pg_temp.k(2),pg_temp.k(20+i),'assignment','approved',pg_temp.k(30+i)
  from generate_series(1,2) i;
-- Different bindings for closing, time and payroll. Only the time
-- binding carries #330's applied decision, whose intake deadline passed.
insert into pg_temp.attendance_v2_privilege_bindings(version,organization_id,employer_id,office_id,binding_kind,
  staff_id,assignment_version,employment_version,payroll_version,active,valid_from,valid_until)
  select b+i,pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),'worker',pg_temp.k(20+i),40+i,50+i,
    case when b=80 then 90+i end,true,'2000-01-01',current_date+30
  from generate_series(1,2) i cross join (values(60),(70),(80)) z(b);
insert into pg_temp.attendance_v2_worker_binding_cases(case_id,action,organization_id,employer_id,office_id,
  worker_id,assignment_version,employment_version,worker_actor_id,expires_at)
  select pg_temp.k(70+i),'issue',pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(20+i),
    40+i,50+i,pg_temp.k(10+i),now()-interval '1 day' from generate_series(1,2) i;
insert into pg_temp.attendance_v2_worker_binding_case_applications(case_id,binding_version)
  select pg_temp.k(70+i),70+i from generate_series(1,2) i;
insert into pg_temp.attendance_v2_privilege_events(version,binding_version,organization_id,employer_id,
  holder_actor_id,kind,relation,mode_version,operation,active,scope_from,scope_until,valid_from,valid_until)
  select version+100,version,organization_id,employer_id,pg_temp.k(10),'grant','other',1,
    case when payroll_version is null then 'attendance-ordinary-calculation-read' else 'payroll-ordinary-candidate-read' end,
    true,valid_from,valid_until,valid_from,valid_until
  from pg_temp.attendance_v2_privilege_bindings where version>=71;
-- The second worker is the oldest entry after 200 newer worker-months.
insert into pg_temp.attendance_v2_month_close_artifacts(organization_id,employer_id,office_id,worker_id,period_start,
  period_end_exclusive,case_id,mode_version,result_version,head_version)
  select pg_temp.k(1),pg_temp.k(2),pg_temp.k(3),pg_temp.k(case when i=0 then 22 else 21 end),
    date '2000-01-01'+i*interval '1 month',date '2000-02-01'+i*interval '1 month',pg_temp.k(1000+i),1,1+i,1+i
  from generate_series(0,200) i;
insert into pg_temp.attendance_v2_month_close_cases(case_id,binding_version)
  select case_id,case when worker_id=pg_temp.k(21) then 61 else 62 end from pg_temp.attendance_v2_month_close_artifacts;
insert into pg_temp.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,
  active_result_version,head_version,state)
  select organization_id,worker_id,'attendance',period_start,period_end_exclusive,result_version,head_version,'finalized'
  from pg_temp.attendance_v2_month_close_artifacts;

select is((select count(*) from pg_temp.candidates),201::bigint,'all linked workers with both grant types are candidates');
update public.staffs set archived_at=now() where id=pg_temp.k(31);
select is((select array_agg(case_id) from pg_temp.candidates),array[pg_temp.k(1000)],
  '200 archived cases cannot hide a live worker behind the search bound');
update public.staffs set archived_at=null,user_id=pg_temp.k(13) where id=pg_temp.k(31);
select is((select count(*) from pg_temp.candidates),1::bigint,'replacement member cannot inherit the old assignment');
update public.staffs set user_id=null where id=pg_temp.k(31);
select is((select count(*) from pg_temp.candidates),1::bigint,'unlinked rows are skipped');
update public.staffs set user_id=pg_temp.k(11),name='Renamed' where id=pg_temp.k(31);
select is((select count(*) from pg_temp.candidates),201::bigint,'restoring the original worker restores all cases');
update public.staffs set deleted_at=now() where id=pg_temp.k(31);
select is((select count(*) from pg_temp.candidates),1::bigint,'soft deleted rows are skipped');
update auth.users set banned_until=now()+interval '1 day' where id=pg_temp.k(12);
select is((select count(*) from pg_temp.candidates),0::bigint,'suspended worker accounts are skipped');
update auth.users set banned_until=null where id=pg_temp.k(12);
update pg_temp.attendance_v2_worker_binding_case_applications set binding_version=62 where binding_version=72;
select is((select count(*) from pg_temp.candidates),0::bigint,'the original closing binding cannot replace the time proof');
update pg_temp.attendance_v2_worker_binding_case_applications set binding_version=72 where binding_version=62;
update pg_temp.attendance_v2_privilege_events set active=false where binding_version=82;
select is((select count(*) from pg_temp.candidates),0::bigint,'the time proof cannot replace the payroll grant');
update pg_temp.attendance_v2_privilege_events set active=(binding_version=82) where binding_version in (72,82);
select is((select count(*) from pg_temp.candidates),0::bigint,'the payroll grant cannot replace the time proof');
select * from finish();
rollback;
