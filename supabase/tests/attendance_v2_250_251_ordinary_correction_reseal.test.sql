-- Native migration and access checks. Role issuance and the positive
-- remand → approval → reopen → reseal workflow are verified in isolated Auth.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(21);

select is((select count(*) from private.attendance_v2_manual_revision_events),0::bigint,'migration issues no manual corrections');
select is((select count(*) from private.attendance_v2_month_reopen_events),0::bigint,'migration does not reopen any month');
select is((select count(*) from private.attendance_v2_month_reseal_links),0::bigint,'migration manufactures no seal lineage');

select ok((select count(*)=3 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relrowsecurity and c.relforcerowsecurity and c.relname in
    ('attendance_v2_manual_revision_events','attendance_v2_month_reopen_events','attendance_v2_month_reseal_links')),
  'all three ledgers have forced RLS');
select ok(not exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  where n.nspname='private' and c.relname in
    ('attendance_v2_manual_revision_events','attendance_v2_month_reopen_events','attendance_v2_month_reseal_links')
  and pg_catalog.has_table_privilege(r.role_name,c.oid,'select,insert,update,delete,truncate,references,trigger')),
  'no browser, backend service or MCP role has direct ledger access');
select ok(not exists(select 1 from
  (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
  cross join (values
    ('private.read_attendance_v2_resealed_month_lineage(uuid,uuid,uuid,uuid,date,bigint,bigint)'),
    ('private.attendance_v2_single_reseal_day(jsonb,jsonb)'),
    ('private.attendance_v2_manual_revision_state(uuid,date,uuid,boolean)'),
    ('private.attendance_v2_month_reopen_state(uuid,uuid,boolean)')) f(signature)
  where pg_catalog.has_function_privilege(r.role_name,f.signature,'execute')),
  'direct execution of private read/proof helpers is denied to every app role');
select ok(not exists(select 1 from (values
    ('public.read_attendance_v2_manual_revision(uuid,date,uuid)'),
    ('public.write_attendance_v2_manual_revision(uuid,jsonb,uuid,text,date,uuid,text,jsonb,boolean)'),
    ('public.read_attendance_v2_month_reopen(uuid,uuid)'),
    ('public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text)'),
    ('public.list_attendance_v2_month_revisions(uuid,date)'),
    ('public.prepare_attendance_v2_month_reseal(uuid,uuid)')) f(signature)
  where not pg_catalog.has_function_privilege('authenticated',f.signature,'execute')
    or pg_catalog.has_function_privilege('anon',f.signature,'execute')
    or pg_catalog.has_function_privilege('service_role',f.signature,'execute')
    or pg_catalog.has_function_privilege('mcp_import',f.signature,'execute')),
  'public entry points are session-gated and granted to the authenticated role only');

select is(public.read_attendance_v2_manual_revision('66025000-0000-4000-8000-000000000001',date '2026-06-30'),
  '{"status":"denied"}'::jsonb,'no authenticated worker: correction receipt is denied');
select is(public.read_attendance_v2_month_reopen('66025000-0000-4000-8000-000000000001','66025000-0000-4000-8000-000000000002'),
  null::jsonb,'no authenticated reopener: disclose no ticket');
select is(public.list_attendance_v2_month_revisions('66025000-0000-4000-8000-000000000001',date '2026-06-01'),
  null::jsonb,'no authenticated closer: disclose no queue');
select is(public.prepare_attendance_v2_month_reseal('66025000-0000-4000-8000-000000000001','66025000-0000-4000-8000-000000000002'),
  '{"status":"held"}'::jsonb,'no authenticated closer: create no case');
select is(public.confirm_attendance_v2_month_reopen('66025000-0000-4000-8000-000000000001',
  '66025000-0000-4000-8000-000000000002','66025000-0000-4000-8000-000000000003',null,null,'synthetic reason'),
  '{"status":"held"}'::jsonb,'without genuine actor, decision and proof there is no mutation');

create temporary view reseal_comparisons as
select jsonb_agg(jsonb_build_object('day',(date '2026-06-01'+i)::text,'state','work',
  'approvedRevision',100+i,'confirmedWorkedSeconds',21600) order by i) as previous
from generate_series(0,29) g(i);

select is((select private.attendance_v2_single_reseal_day(previous,previous) from reseal_comparisons),
  null::jsonb,'original seal alone is not reopen evidence');
select is((select private.attendance_v2_single_reseal_day(previous,
  jsonb_set(jsonb_set(previous,'{29,approvedRevision}','300'::jsonb),'{29,confirmedWorkedSeconds}','25200'::jsonb))
  ->'current'->>'approvedRevision' from reseal_comparisons),'300','exact one-day replacement approval is pinned');
select is((select private.attendance_v2_single_reseal_day(previous,
  jsonb_set(jsonb_set(previous,'{29,approvedRevision}','300'::jsonb),'{29,confirmedWorkedSeconds}','25200'::jsonb))
  ->'previous'->>'confirmedWorkedSeconds' from reseal_comparisons),'21600','a correction does not overwrite the previous sealed value');
select is((select private.attendance_v2_single_reseal_day(previous,jsonb_set(previous,'{29,confirmedWorkedSeconds}','25200'::jsonb))
  from reseal_comparisons),null::jsonb,'seconds changed without a new human approval is not a correction');
select is((select private.attendance_v2_single_reseal_day(previous,
  jsonb_set(jsonb_set(previous,'{28,approvedRevision}','299'::jsonb),'{29,approvedRevision}','300'::jsonb)) from reseal_comparisons),
  null::jsonb,'a second changed day is not silently absorbed into a single-day reseal');
select is((select private.attendance_v2_single_reseal_day(previous,previous - 0) from reseal_comparisons),
  null::jsonb,'unequal length cannot be interpreted as unchanged history');
select is((select private.attendance_v2_single_reseal_day(previous,jsonb_set(previous,'{29,day}','"2026-06-29"'::jsonb)) from reseal_comparisons),
  null::jsonb,'duplicate or shifted date is not accepted by ordinal comparison');
select is((select private.attendance_v2_single_reseal_day(previous,jsonb_set(jsonb_set(previous,
  '{29,approvedRevision}','300'::jsonb),'{29,state}','"unconfirmed"'::jsonb)) from reseal_comparisons),
  null::jsonb,'pending or remanded day does not become closeable work');
select is(private.read_attendance_v2_resealed_month_lineage('66025000-0000-4000-8000-000000000001',
  '66025000-0000-4000-8000-000000000002','66025000-0000-4000-8000-000000000003',
  '66025000-0000-4000-8000-000000000004',date '2026-06-01',200,201),
  null::jsonb,'adjacent version numbers do not establish lineage');
select * from finish();
rollback;
