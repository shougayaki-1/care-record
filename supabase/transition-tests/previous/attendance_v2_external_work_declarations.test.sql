-- No grants, identities, declarations or signed business results are seeded.
-- These negative/shape gates are not the separate genuine N09–11 browser flow.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(21);
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) as roles(r)
  cross join (values ('attendance_v2_external_work_declarations'),('attendance_v2_external_work_reviews')) as tables(t)
  where pg_catalog.has_table_privilege(r,'private.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),
 'external record tables have no runtime ACL');
select ok((select count(*)=2 and bool_and(c.relrowsecurity and c.relforcerowsecurity)
 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('attendance_v2_external_work_declarations','attendance_v2_external_work_reviews')),
 'both ledgers force RLS');
select ok((select count(*)=2 from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid=t.tgrelid
 where c.relname in ('attendance_v2_external_work_declarations','attendance_v2_external_work_reviews')
 and t.tgname='immutable_external_work' and (t.tgtype::int & 16)=16 and (t.tgtype::int & 8)=8 and (t.tgtype::int & 32)=32),
 'both ledgers reject update/delete/truncate');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) as roles(r)
  where pg_catalog.has_function_privilege(r,'private.read_attendance_v2_external_work_confirmed_day(uuid,date,bigint,bigint)','EXECUTE')),
 'confirmed evidence provider is private');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) as roles(r)
 cross join (values('public.read_attendance_v2_external_work_navigation(uuid)'),
 ('public.read_attendance_v2_external_work_own_day(uuid,date)'),
 ('public.submit_attendance_v2_external_work_day(uuid,date,bigint,bigint,bigint,uuid,uuid,text,jsonb,text)'),
 ('public.read_attendance_v2_external_work_review_day(uuid,date)'),
 ('public.review_attendance_v2_external_work_day(uuid,date,bigint,bigint,uuid,uuid,text,text)')) as f(sig)
 where pg_catalog.has_function_privilege(r,sig,'EXECUTE')),'browser only public boundaries');
select ok((select count(*)=5 and bool_and(p.prosecdef and p.provolatile='v'
 and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path=']))
 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
 ('read_attendance_v2_external_work_navigation','read_attendance_v2_external_work_own_day','submit_attendance_v2_external_work_day',
  'read_attendance_v2_external_work_review_day','review_attendance_v2_external_work_day')),'fixed-path live five public boundaries');
select is(private.attendance_v2_external_work_payload('no-external-work','[]'),'{"intervals":[],"complete":true,"overlap":false}'::jsonb,'explicit empty only');
select is(private.attendance_v2_external_work_payload('intervals','[]'),null::jsonb,'missing interval not explicit zero');
select is(private.attendance_v2_external_work_payload('no-external-work','[{"startSecond":0,"endSecond":1,"contractOrder":"earlier","scheduledStatus":"scheduled"}]'),null::jsonb,'contradictory empty declaration rejected');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":86399,"endSecond":86400,"contractOrder":"later","scheduledStatus":"unscheduled"}]')->>'complete','true','one boundary second preserved');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":0.5,"endSecond":1,"contractOrder":"earlier","scheduledStatus":"scheduled"}]'),null::jsonb,'fractional second not silently rounded');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":0,"endSecond":1,"contractOrder":"unknown","scheduledStatus":"scheduled"}]')->>'complete','false','unknown contract order not confirmed');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":0,"endSecond":1,"contractOrder":"earlier","scheduledStatus":"unknown"}]')->>'complete','false','unknown scheduled status not confirmed');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":0,"endSecond":1,"contractOrder":"earlier","scheduledStatus":"scheduled","externalEmployer":"forbidden"}]'),null::jsonb,'extra foreign employer metadata denied');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":10,"endSecond":20,"contractOrder":"later","scheduledStatus":"scheduled"},{"startSecond":0,"endSecond":15,"contractOrder":"earlier","scheduledStatus":"scheduled"}]')->>'overlap','true','overlap preserved as hold not summed');
select is(private.attendance_v2_external_work_payload('intervals','[{"startSecond":10,"endSecond":20,"contractOrder":"later","scheduledStatus":"scheduled"},{"startSecond":0,"endSecond":10,"contractOrder":"earlier","scheduledStatus":"scheduled"}]')->>'complete','true','adjacent half-open intervals not overlap');
select is(public.read_attendance_v2_external_work_own_day('57200000-0000-4000-8000-000000000001',date '2026-06-01')->>'status','denied','no actual browser session denies');
select is(public.read_attendance_v2_external_work_navigation('57200000-0000-4000-8000-000000000001')->>'status','denied','no navigation inferred from missing session');
select pg_catalog.set_config('request.jwt.claims','{"role":"authenticated","sub":"57200000-0000-4000-8000-000000000002","session_id":"57200000-0000-4000-8000-000000000003"}',true);
select is(public.read_attendance_v2_external_work_review_day('57200000-0000-4000-8000-000000000001',date '2026-06-01')->>'status','denied','supplied claimant without genuine scoped role cannot list');
select is(public.submit_attendance_v2_external_work_day('57200000-0000-4000-8000-000000000001',date '2026-06-01',1,1,1,null,
 '57200000-0000-4000-8000-000000000004','no-external-work','[]','initial')->>'status','denied','cannot manufacture declaration by guessed grants');
select is(private.read_attendance_v2_external_work_confirmed_day('57200000-0000-4000-8000-000000000001',date '2026-06-01',1,1),null::jsonb,'private provider without actual authority does not return even an empty day');
select * from finish();
rollback;
