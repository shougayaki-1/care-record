-- #290. The positive integration test is tests/visit-reconciliation.spec.ts.
-- These are privilege boundaries and the same projection used by closing.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(14);
select ok((select count(*)=3 and bool_and(c.relrowsecurity and c.relforcerowsecurity) from pg_class c
 where c.relnamespace='private'::regnamespace and c.relname in
 ('attendance_v2_visit_claims','attendance_v2_visit_extensions','attendance_v2_visit_returns')),'forced RLS on all evidence');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join unnest(array['attendance_v2_visit_claims','attendance_v2_visit_extensions','attendance_v2_visit_returns']) t
 where has_table_privilege(r,'private.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no direct read or mutation');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 join pg_proc p on p.pronamespace='private'::regnamespace where p.proname in
 ('attendance_v2_visit_claim_head','attendance_v2_visit_claim_state','attendance_v2_visit_claims_clear',
  'attendance_v2_visit_comparisons','attendance_v2_visit_duty_approved_snapshot','attendance_v2_multi_office_visit',
  'attendance_v2_visit_duty_before_claim','attendance_v2_multi_visit_before_claim')
 and has_function_privilege(r,p.oid,'EXECUTE')),'no raw V1 or worker scope reader');
select ok((select count(*)=3 and bool_and(p.prosecdef and p.proconfig@>array['search_path=""']
 and has_function_privilege('authenticated',p.oid,'EXECUTE') and not exists(
 select from unnest(array['anon','service_role','mcp_import']) r where has_function_privilege(r,p.oid,'EXECUTE')))
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
 ('attendance_v2_visit_reconciliation','attendance_v2_visit_correction','submit_attendance_v2_visit_extension')),
 'session-only RPCs with fixed search path');
select is(public.attendance_v2_visit_reconciliation(gen_random_uuid(),current_date-1,'list','{}'),null::jsonb,'no guest claim display');
select is(public.attendance_v2_visit_correction(gen_random_uuid(),current_date-1,'submit','{}'),null::jsonb,'no guest report mutation');
create function pg_temp.decision(b int,e int,changed boolean default false) returns text language plpgsql as $$
declare c private.attendance_v2_visit_claims%rowtype;
begin
 c.id:=gen_random_uuid();c.report_id:=gen_random_uuid();c.provision_revision:=gen_random_uuid();
 c.billed_seconds:=b;c.burden_seconds:=e;if e>0 then c.burden_id:=gen_random_uuid();end if;
 return private.attendance_v2_visit_claim_state(c,jsonb_build_object(
   'reportId',c.report_id,'sourceRevisionId',case when changed then gen_random_uuid() else c.provision_revision end,
   'startSecond',32400,'endSecond',37800));
end$$;
select is(private.attendance_v2_visit_claim_state(null,'{}'),'unlinked','no inferred claim for an unlinked office');
select is(pg_temp.decision(null,0),'pending','explicitly missing approved quantity');
select is(pg_temp.decision(3600,0),'pending','unexplained difference is not a burden');
select is(pg_temp.decision(3600,1800),'excluded','confirmed 30 minutes excluded from billing, not from work');
select is(pg_temp.decision(0,5400),'excluded','explicitly non-billable with verified basis');
select is(pg_temp.decision(5400,0),'matched','no additional confirmation');
select is(pg_temp.decision(3601,1800),'conflict','even a one-second excess is a contradiction');
select is(pg_temp.decision(3600,1800,true),'stale','missing equivalent source invalidates the former agreement');
select * from finish();
rollback;
