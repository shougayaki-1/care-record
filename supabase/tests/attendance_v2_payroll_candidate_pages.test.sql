begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(21);

select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x(r)
 where has_table_privilege(x.r,'private.attendance_v2_payroll_candidate_queue','select,insert,update,delete')),
 'the coarse queue cannot be accessed by application roles');
select ok(exists(select 1 from pg_class c where c.oid='private.attendance_v2_payroll_candidate_queue'::regclass
  and 'security_invoker=true'=any(c.reloptions)), 'the coarse filter is an invoker view');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x(r)
 where has_function_privilege(x.r,'public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid)','execute')
   is distinct from (x.r='authenticated')), 'only authenticated sessions have the public entry point');
select ok(exists(select 1 from pg_proc p where p.oid='public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid)'::regprocedure
 and p.prosecdef and exists(select 1 from unnest(p.proconfig) x(c) where c in ('search_path=""','search_path='))),
 'RPC locks its definer search path');
select is(public.list_attendance_v2_ordinary_payroll_candidate_page(gen_random_uuid()),
 '{"status":"denied"}'::jsonb,'no anonymous list');

-- As in the 422 observation-order suite, isolate navigation in this
-- rolled-back transaction. Controlled coarse rows and per-case responses
-- are not real business grants or proof of an authorized payroll run.
create function pg_temp.queue_id(n int) returns uuid language sql immutable as $$
 select ('54000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,aud,role,created_at,updated_at) values(pg_temp.queue_id(1001),'authenticated','authenticated',now(),now());
insert into public.organizations(id,name) values(pg_temp.queue_id(1002),'Synthetic queue');
insert into public.profiles(id,name,last_organization_id) values(pg_temp.queue_id(1001),'Synthetic reader',pg_temp.queue_id(1002))
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values(pg_temp.queue_id(1003)::text,'fixture-540',pg_temp.queue_id(1001),now(),now()+interval '1 hour');
select set_config('request.jwt.claims',
 '{"role":"authenticated","sub":"54000000-0000-4000-8000-000000001001","session_id":"fixture-540"}',true);
select is(public.list_attendance_v2_ordinary_payroll_candidate_page(pg_temp.queue_id(1002)),
 '{"status":"denied"}'::jsonb,'a live session and workspace alone cannot list ungranted payroll');

-- Deliberately interleave month order, case order and employer. The first
-- 41 raw candidates are all inadmissible and must be invisible to the reader.
create or replace view private.attendance_v2_payroll_candidate_queue with (security_invoker=true) as
 select '54000000-0000-4000-8000-000000001002'::uuid organization_id,
   case when i<=82 then '54000000-0000-4000-8000-000000001003'::uuid
        else '54000000-0000-4000-8000-000000001004'::uuid end employer_id,
   case when i<=41 or i>82 then date '2024-04-01' when i<=62 then date '2024-02-01' else date '2024-03-01' end period_start,
   ('54000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid case_id
 from generate_series(1,90) i;
create or replace function private.attendance_v2_ordinary_payroll_candidate_context(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare q record; revision int:=1;
begin
  if p_case<=pg_temp.queue_id(41) or p_case::text=current_setting('test.queue_revoked',true) then return null; end if;
  select x.* into strict q from private.attendance_v2_payroll_candidate_queue x
   where (x.organization_id,x.case_id)=(p_org,p_case);
  if p_case::text=current_setting('test.queue_drift',true) then
    if current_setting('test.queue_observed',true)='1' then revision:=2; end if;
    perform set_config('test.queue_observed','1',true);
  end if;
  return jsonb_build_object('caseId',p_case,'workerLabel','Synthetic','employerId',q.employer_id,'periodStart',q.period_start,
    'periodEndExclusive',(q.period_start+interval '1 month')::date,'expiresAt',transaction_timestamp()+interval '5 minutes',
    'sealVersion',revision,'privatePin','must-not-leave');
exception when no_data_found then return null;
end $$;

create function pg_temp.queue_page(direction text,anchor int default null,drift int default null,revoked int default null)
returns jsonb language plpgsql volatile as $$
begin
 perform set_config('test.queue_observed','0',true);
 perform set_config('test.queue_drift',coalesce(pg_temp.queue_id(drift)::text,''),true);
 perform set_config('test.queue_revoked',coalesce(pg_temp.queue_id(revoked)::text,''),true);
 return public.list_attendance_v2_ordinary_payroll_candidate_page(pg_temp.queue_id(1002),direction,pg_temp.queue_id(anchor));
end $$;
create temp table synthetic_pages as select pg_temp.queue_page('first') first_page,
  pg_temp.queue_page('after',82) middle_page,pg_temp.queue_page('after',61) last_page;
select is(jsonb_array_length(pg_temp.queue_page('entry')->'cases'),1,'entry requires one fully admitted case');
select ok(jsonb_array_length(first_page->'cases')=20 and first_page#>>'{cases,0,caseId}'=pg_temp.queue_id(63)::text
 and first_page->'previousCaseId'='null'::jsonb and first_page->>'nextCaseId'=pg_temp.queue_id(82)::text,
 'newest month comes first after 41 hidden candidates, continuation is the last visible card') from synthetic_pages;
select ok(jsonb_array_length(middle_page->'cases')=20 and middle_page->>'previousCaseId'=pg_temp.queue_id(42)::text
 and middle_page->>'nextCaseId'=pg_temp.queue_id(61)::text,'next month uses both admitted page edges') from synthetic_pages;
select ok(jsonb_array_length(last_page->'cases')=9 and last_page->>'previousCaseId'=pg_temp.queue_id(62)::text
 and last_page->'nextCaseId'='null'::jsonb and last_page#>>'{cases,1,caseId}'=pg_temp.queue_id(83)::text,
 'continuation crosses employer while preserving order and the final page has no witness') from synthetic_pages;
select is(pg_temp.queue_page('before',62),middle_page,'backward navigation recovers exactly the preceding page') from synthetic_pages;
select is(pg_temp.queue_page('before',42),first_page,'predecessor of the middle page restores the first page') from synthetic_pages;
select ok((select count(*)=49 and count(distinct v->>'caseId')=49
  from jsonb_array_elements((first_page->'cases')||(middle_page->'cases')||(last_page->'cases')) x(v)),
 'all currently admitted cards appear exactly once') from synthetic_pages;
select ok(first_page::text not like '%privatePin%' and first_page::text not like '%sealVersion%'
 and first_page::text not like '%'||pg_temp.queue_id(42)::text||'%' and first_page::text not like '%'||pg_temp.queue_id(1)::text||'%',
 'no private proof, invalid candidate ID or hidden continuation witness appears in the reply') from synthetic_pages;
select is(pg_temp.queue_page('after',1),'{"status":"denied"}'::jsonb,'ineligible cursor rejected');
select is(pg_temp.queue_page('after',82,null,82),'{"status":"denied"}'::jsonb,'consumed or expired cursor rejected');
select is(pg_temp.queue_page('after',90),'{"status":"denied"}'::jsonb,'nothing may be disclosed past a consumed end');
select is(pg_temp.queue_page('after',82,82),'{"status":"denied"}'::jsonb,'cursor seal drift invalidates the full page');
select is(pg_temp.queue_page('first',null,72),'{"status":"denied"}'::jsonb,'even an undisplayed proof change rejects a card');
select is(pg_temp.queue_page('first',null,42),'{"status":"denied"}'::jsonb,'witness seal drift cancels continuation and page');
select is(pg_temp.queue_page('first',82),'{"status":"denied"}'::jsonb,'an unexpected anchor cannot control the first page');
select * from finish();
rollback;
