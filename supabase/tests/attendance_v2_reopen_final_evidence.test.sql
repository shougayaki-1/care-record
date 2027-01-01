-- #292 retained native writes with last-operation freshness checks.
-- Source-order assertion supplements, not substitutes for, genuine race tests.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
-- Keep the two body-order assertions on the actual prior definitions in previous/.
select ok(to_regprocedure('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)') is null,
 'the legacy reopen endpoint is not available');
select ok(to_regprocedure('public.prepare_attendance_v2_month_reseal(uuid,uuid)') is null,
 'the legacy reseal endpoint is not available');
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(actor)
  cross join (values ('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)'),
    ('public.prepare_attendance_v2_month_reseal(uuid,uuid)')) a(signature)
  where to_regprocedure(a.signature) is not null),
  'reopen and reseal remain unavailable to MCP and unprivileged roles');
select throws_ok($retired$select public.confirm_attendance_v2_month_reopen(
  '29200000-0000-4000-8000-000000000001','29200000-0000-4000-8000-000000000002',
  '29200000-0000-4000-8000-000000000003',null,null,'synthetic reason')$retired$,'42883',null,'retired RPC unavailable · no authorized scope cannot reopen');
select throws_ok($retired$select public.prepare_attendance_v2_month_reseal(
  '29200000-0000-4000-8000-000000000001','29200000-0000-4000-8000-000000000002')$retired$,'42883',null,'retired RPC unavailable · no authorized scope cannot prepare a reseal');
select * from finish();
rollback;
