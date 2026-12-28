-- #288/#289 isolated empty/native boundary and deterministic interval
-- invariants. No fabricated positive grants, V1 approvals or actual role.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(29);
create temp table visit_duty_cases as select
 '{"status":"observed","intervals":[{"startSecond":32400,"endSecond":36000},{"startSecond":35100,"endSecond":36900},{"startSecond":38100,"endSecond":39600}]}'::jsonb observed,
 '{"status":"observed","intervals":[]}'::jsonb empty_source,
 '[{"kind":"work","category":"service","startSecond":32400,"endSecond":36900},{"kind":"work","category":"travel","startSecond":36900,"endSecond":38100},{"kind":"work","category":"service","startSecond":38100,"endSecond":39600},{"kind":"work","category":"internal","startSecond":39600,"endSecond":43200},{"kind":"break","category":"break","startSecond":43200,"endSecond":46800},{"kind":"work","category":"training","startSecond":46800,"endSecond":54000}]'::jsonb valid_rows;
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join (values('private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz)'),
 ('private.attendance_v2_visit_duty_source_snapshot(jsonb,date,timestamptz)'),
 ('private.attendance_v2_visit_duty_authority(uuid,date,text,bigint,boolean)'),
 ('private.attendance_v2_visit_duty_worker_candidates(uuid,text,date,timestamptz)'),
 ('private.attendance_v2_visit_review_positions(uuid,date,timestamptz)'),
 ('private.attendance_v2_visit_review_sample(uuid,date,bigint,uuid,boolean)'),
 ('private.attendance_v2_visit_duty_approved_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz,jsonb)')) f(signature)
 where pg_catalog.has_function_privilege(r.role_name,f.signature,'EXECUTE')), 'raw V1 metadata, authority and approved provider are private, never browser/MCP RPC');
select ok(not exists(select 1 from (values('anon'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('public.read_attendance_v2_own_visit_duty_day(uuid,date)'),('public.read_attendance_v2_visit_duty_review_day(uuid,date)'),
 ('public.read_attendance_v2_visit_duty_review_page(uuid,date,text)'),
 ('public.read_attendance_v2_visit_duty_navigation(uuid)'),('public.submit_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,bigint,text,uuid,text,jsonb,boolean,text,uuid)'),
 ('public.review_attendance_v2_visit_duty_day(uuid,date,bigint,bigint,uuid,text,uuid,text,text)')) f(signature)
 where pg_catalog.has_function_privilege(r.role_name,f.signature,'EXECUTE')), 'all browser procedures deny service/MCP/anonymous');
select ok((select count(*)=3 and bool_and(f.prosecdef and pg_catalog.has_function_privilege('authenticated',f.oid,'execute')
 and exists(select 1 from pg_catalog.unnest(f.proconfig) x(setting) where x.setting in ('search_path=""','search_path=')))
 from pg_catalog.pg_proc f where f.oid in (
 'public.read_attendance_v2_visit_duty_review_day(uuid,date)'::regprocedure,
 'public.read_attendance_v2_visit_duty_review_page(uuid,date,text)'::regprocedure,
 'public.read_attendance_v2_visit_duty_navigation(uuid)'::regprocedure)),
 'the legacy and paginated queues and entry use authenticated fixed-path functions');
-- A truly authorized 41st worker after 40 V1 archives requires separate
-- isolated session evidence. Do not manufacture native grants here.
select ok((select not p.prosecdef and p.provolatile='s'
 and (p.proconfig @> array['search_path=""'] or p.proconfig @> array['search_path='])
 and p.prosrc like '%attendance_v2_worker_binding_case_applications%'
 and p.prosrc like '%s.archived_at is null%' and p.prosrc like '%s.deleted_at is null%'
 and p.prosrc like '%attendance_v2_privilege_binding_is_current%'
 from pg_catalog.pg_proc p where p.oid='private.attendance_v2_visit_duty_worker_candidates(uuid,text,date,timestamptz)'::regprocedure),
 'the private provisional worker filter excludes inactive bindings and archived staff');
select ok((select count(*)=3 and bool_and(p.prosrc like '%attendance_v2_visit_duty_worker_candidates(%')
 from pg_catalog.pg_proc p where p.oid in (
 'public.read_attendance_v2_visit_duty_navigation(uuid)'::regprocedure,
 'public.read_attendance_v2_visit_duty_review_page(uuid,date,text)'::regprocedure,
 'private.attendance_v2_visit_review_positions(uuid,date,timestamptz)'::regprocedure)),
 'entry, empty-day witness and pending positions share the same early filter');
select ok((select count(*)=2 and bool_and(p.prosrc like '%attendance_v2_visit_duty_worker_candidates(%limit 40%attendance_v2_visit_duty_authority(%attendance_v2_visit_duty_authority(%')
 from pg_catalog.pg_proc p where p.oid in (
 'public.read_attendance_v2_visit_duty_navigation(uuid)'::regprocedure,
 'public.read_attendance_v2_visit_duty_review_page(uuid,date,text)'::regprocedure)),
 'the bounded entry and empty-page probes still require current authority and final rechecks');
select ok((select count(*)=2 and bool_and(c.relrowsecurity and c.relforcerowsecurity) from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='private' and c.relname in ('attendance_v2_visit_duty_declarations','attendance_v2_visit_duty_reviews')),'both new ledgers FORCE RLS');
select ok(not exists(select 1 from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(role_name)
 cross join(values('private.attendance_v2_visit_duty_declarations'),('private.attendance_v2_visit_duty_reviews')) t(tbl)
 where pg_catalog.has_table_privilege(r.role_name,t.tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')), 'no runtime ledger access, only native controlled entry points');
select is(private.attendance_v2_visit_duty_payload('work','{}',true),null::jsonb,'reject nonarray');
select is(private.attendance_v2_visit_duty_payload('work','[{"kind":"work","category":"internal","startSecond":1,"endSecond":2,"client_id":"fake"}]',true),null::jsonb,'reject extra fields such as external sensitive metadata');
select is(private.attendance_v2_visit_duty_payload('work','[{"kind":"break","category":"internal","startSecond":1,"endSecond":2}]',true),null::jsonb,'break cannot be misclassified as work');
select is(private.attendance_v2_visit_duty_payload('no-work','[{"kind":"work","category":"internal","startSecond":1,"endSecond":2}]',true),null::jsonb,'no-work must explicitly contain no human work intervals');
select ok((select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',valid_rows,true),observed) from visit_duty_cases),
 'complete explicit work/rest with overlapping native visits covered once and internal/travel/training explicit');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',valid_rows,false),observed) from visit_duty_cases), 'incomplete human attestation remains nonconfirmable');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',valid_rows,true),observed||'{"status":"partial"}') from visit_duty_cases), 'same visible visits with incomplete native scope remain nonconfirmable');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',valid_rows-1,true),observed) from visit_duty_cases), 'gap between visits cannot be presumed work or break');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',valid_rows||'[{"kind":"work","category":"internal","startSecond":35000,"endSecond":36000}]'::jsonb,true),observed) from visit_duty_cases), 'overlap of declared duty intervals retained but cannot confirm');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',jsonb_set(valid_rows,'{1}', '{"kind":"break","category":"break","startSecond":36900,"endSecond":38100}')||'[{"kind":"break","category":"break","startSecond":35000,"endSecond":36000}]'::jsonb,true),observed) from visit_duty_cases), 'conflicting visit/rest classification cannot confirm');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',jsonb_set(valid_rows,'{1,category}','"service"'),true),observed) from visit_duty_cases), 'unclassified gap cannot be fabricated as a native service record');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('work',jsonb_set(valid_rows,'{5,endSecond}','86400'),true),observed) from visit_duty_cases), 'day-boundary continuation unconfirmed');
select ok((select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('no-work','[]',true),empty_source) from visit_duty_cases), 'explicit human no-work only with genuinely complete empty source (pure predicate, no actual auth)');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('no-work','[]',true),observed) from visit_duty_cases), 'no-work contradicting actual approved visits stays pending');
select ok(not (select private.attendance_v2_visit_duty_eligible(private.attendance_v2_visit_duty_payload('no-work','[]',true),empty_source||'{"status":"partial"}') from visit_duty_cases), 'unknown empty source is not confirmed zero');
select is(public.read_attendance_v2_own_visit_duty_day('39000000-0000-4000-8000-000000000001',date '2026-06-01')->>'status','denied','no authenticated scoped view');
select is(public.read_attendance_v2_visit_duty_review_page(gen_random_uuid(),date '2026-06-01'),
 '{"status":"denied"}'::jsonb,'no anonymous day or task disclosure on the first page');
select set_config('request.jwt.claims','{"role":"authenticated","sub":"39000000-0000-4000-8000-000000000002","session_id":"synthetic-denied-no-session"}',true);
select is(public.read_attendance_v2_visit_duty_review_day('39000000-0000-4000-8000-000000000001',date '2026-06-01')->>'status','denied','raw submitted identity without real session/grant cannot admit empty review queue');
select is(public.read_attendance_v2_visit_duty_navigation('39000000-0000-4000-8000-000000000001')->>'status','denied','navigation cannot invent scope or date');
select is(public.read_attendance_v2_visit_duty_review_page('39000000-0000-4000-8000-000000000001',date '2026-06-01',repeat('a',64)),
 '{"status":"denied"}'::jsonb,'a correctly shaped cursor without a session or grant cannot admit an empty page');
select ok(not exists(select 1 from (values (' '),(''),(repeat('A',64)),(repeat('a',65))) bad(marker)
 where public.read_attendance_v2_visit_duty_review_page('39000000-0000-4000-8000-000000000001',date '2026-06-01',marker)
 is distinct from '{"status":"denied"}'::jsonb),'invalid markers never fall back to the first page');
select * from finish();
rollback;
