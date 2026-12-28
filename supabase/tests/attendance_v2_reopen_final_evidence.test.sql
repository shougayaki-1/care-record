-- #292 retained native writes with last-operation freshness checks.
-- Source-order assertion supplements, not substitutes for, genuine race tests.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(5);
select ok(
  position('attendance_v2.month_close.reopened' in body) <
    position('after_scope:=private.attendance_v2_month_revision_scope' in body)
  and position('after_scope:=private.attendance_v2_month_revision_scope' in body) <
    position('return pg_catalog.jsonb_build_object(''status'',''reopened''' in body)
  and position('private.attendance_v2_month_close_manifest(c) is distinct from prior_manifest' in body) >
    position('attendance_v2.month_close.reopened' in body),
  'reopen checks authority and exact manifest after the immutable audit, before success')
from (select pg_get_functiondef('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)'::regprocedure) body) f;
select ok(position('attendance_v2.month_close.reseal_prepared' in body) <
  position('private.attendance_v2_month_close_manifest(c) is distinct from manifest' in body)
  and position('private.attendance_v2_month_close_manifest(c) is distinct from manifest' in body) <
    position('return pg_catalog.jsonb_build_object(''status'',''prepared''' in body),
  'reseal rechecks change evidence after case intake and audit')
from (select pg_get_functiondef('public.prepare_attendance_v2_month_reseal(uuid,uuid)'::regprocedure) body) f;
select ok(not exists(select 1 from (values ('anon'),('service_role'),('mcp_import')) r(actor)
  cross join (values ('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)'),
    ('public.prepare_attendance_v2_month_reseal(uuid,uuid)')) a(signature)
  where has_function_privilege(r.actor,a.signature,'EXECUTE')),
  'reopen and reseal remain unavailable to MCP and unprivileged roles');
select is(public.confirm_attendance_v2_month_reopen(
  '29200000-0000-4000-8000-000000000001','29200000-0000-4000-8000-000000000002',
  '29200000-0000-4000-8000-000000000003',null,null,'synthetic reason'),
  '{"status":"held"}'::jsonb,'no authorized scope cannot reopen');
select is(public.prepare_attendance_v2_month_reseal(
  '29200000-0000-4000-8000-000000000001','29200000-0000-4000-8000-000000000002'),
  '{"status":"held"}'::jsonb,'no authorized scope cannot prepare a reseal');
select * from finish();
rollback;
