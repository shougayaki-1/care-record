-- Catalog/negative provenance tests only. The genuine four closing states
-- are exercised separately with a real worker account and protected writers.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);

select ok(pg_catalog.has_function_privilege('authenticated',
  'public.read_attendance_v2_own_month_closure_status(uuid,date,bigint,bigint)','execute')
  and not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(name) where
    pg_catalog.has_function_privilege(r.name,'public.read_attendance_v2_own_month_closure_status(uuid,date,bigint,bigint)','execute')),
  'the application entry is current browser only');
select ok(not exists(select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(name) where
  pg_catalog.has_function_privilege(r.name,'private.attendance_v2_own_month_closure_state(uuid,uuid,uuid,uuid,date,date,bigint,bigint)','execute')),
  'no application role can supply scopes to the inner reader');
select is(public.read_attendance_v2_own_month_closure_status(null,date '2026-06-01',1,1),null::jsonb,'a missing organization is denied');
select is(public.read_attendance_v2_own_month_closure_status('a2910000-0000-4000-8000-000000000001',date '2026-06-02',1,1),
  null::jsonb,'only a monthly boundary is accepted');
select is(public.read_attendance_v2_own_month_closure_status('a2910000-0000-4000-8000-000000000001',date '2026-06-01',null,1),
  null::jsonb,'missing mode version is denied');

insert into public.organizations(id,name) values('a2910000-0000-4000-8000-000000000001','Synthetic close status');
insert into private.attendance_v2_office_controls(organization_id,mode) values('a2910000-0000-4000-8000-000000000001','formal');

create function pg_temp.closure_state(p_binding bigint default 1,p_office uuid default 'a2910000-0000-4000-8000-000000000003')
returns text language sql as $$
  select private.attendance_v2_own_month_closure_state(c.organization_id,'a2910000-0000-4000-8000-000000000002',p_office,
    'a2910000-0000-4000-8000-000000000004',date '2026-06-01',date '2026-07-01',c.state_version,p_binding)
  from private.attendance_v2_office_controls c where c.organization_id='a2910000-0000-4000-8000-000000000001';
$$;
select is(pg_temp.closure_state(),'not-confirmed','no attendance head does not claim an empty amount');
insert into private.attendance_v2_close_heads(organization_id,staff_id,close_kind,period_start,period_end_exclusive,state,head_version)
values('a2910000-0000-4000-8000-000000000001','a2910000-0000-4000-8000-000000000004','attendance','2026-06-01','2026-07-01','open',1);
select is(pg_temp.closure_state(),'not-confirmed','a prepared head is not a verified seal');

with s as (
  insert into private.attendance_v2_sealed_results(organization_id,staff_id,close_kind,period_start,period_end_exclusive,
    result_version,mode_version,input_revision,rule_revision,result_revision,source_revision,confirmed_worked_seconds)
  select c.organization_id,'a2910000-0000-4000-8000-000000000004','attendance','2026-06-01','2026-07-01',1,c.state_version,
    'synthetic-input','synthetic-rule','synthetic-result','synthetic-source',3600
  from private.attendance_v2_office_controls c where c.organization_id='a2910000-0000-4000-8000-000000000001' returning result_version
) select pg_catalog.set_config('test.a291_result',s.result_version::text,true) from s;
-- Separate statements let the native head trigger verify the pointer.
update private.attendance_v2_close_heads set state='finalized',active_result_version=current_setting('test.a291_result')::bigint
  where organization_id='a2910000-0000-4000-8000-000000000001' and close_kind='attendance';
select is(pg_temp.closure_state(),'unavailable','a generic sealed row without the scoped native case is not a result');

-- Insert a retained, synthetic archive with no underlying authority. This
-- must never pass the current native manifest reader or act as a case grant.
with c as (
  insert into private.attendance_v2_month_close_cases(organization_id,employer_id,office_id,worker_id,period_start,binding_version,
    read_grant,finalize_grant,operator_id,mode_version,office_label,recorded_at,expires_at,recorded_by_role)
  select x.organization_id,'a2910000-0000-4000-8000-000000000002','a2910000-0000-4000-8000-000000000003',
    'a2910000-0000-4000-8000-000000000004','2026-06-01',1,2,3,'a2910000-0000-4000-8000-000000000005',
    x.state_version,'Synthetic',transaction_timestamp(),transaction_timestamp()+interval '10 minutes',current_user
  from private.attendance_v2_office_controls x where x.organization_id='a2910000-0000-4000-8000-000000000001' returning *
)
insert into private.attendance_v2_month_close_artifacts(result_version,case_id,organization_id,employer_id,office_id,worker_id,
  period_start,period_end_exclusive,mode_version,head_version,days,sealed_at)
select h.active_result_version,c.case_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,
  h.period_end_exclusive,c.mode_version,h.head_version,(select jsonb_agg(jsonb_build_object('synthetic',i)) from generate_series(1,30) g(i)),
  transaction_timestamp()
from c join private.attendance_v2_close_heads h on (h.organization_id,h.staff_id,h.close_kind,h.period_start)
  =(c.organization_id,c.worker_id,'attendance',c.period_start);
select is(pg_temp.closure_state(),'retained-unverified','an old native-shaped receipt is not proof of current inputs');
select is(pg_temp.closure_state(2,'a2910000-0000-4000-8000-000000000009'),'unavailable','another binding and office do not expose a retained receipt');
select is(public.read_attendance_v2_own_month_closure_status('a2910000-0000-4000-8000-000000000001',date '2026-06-01',1,1),
  null::jsonb,'a retained receipt alone grants no unauthenticated access');
update private.attendance_v2_close_heads set state='reopened',active_result_version=null
  where organization_id='a2910000-0000-4000-8000-000000000001' and close_kind='attendance';
select is(pg_temp.closure_state(),'unavailable','a changed head without a scoped protected reopen event does not attest to reclosure');

select * from finish();
rollback;
