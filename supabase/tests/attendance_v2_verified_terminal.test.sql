begin;
select plan(10);
select is((select count(*) from pg_class t join pg_namespace n on t.relnamespace=n.oid
  where n.nspname='private' and t.relname in ('attendance_v2_punch_terminals','attendance_v2_terminal_assignments',
  'attendance_v2_terminal_steps','attendance_v2_terminal_confirmations') and relrowsecurity and relforcerowsecurity),
  4::bigint,'all terminal evidence uses forced RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join pg_class t join pg_namespace n on t.relnamespace=n.oid
 where n.nspname='private' and t.relname in ('attendance_v2_punch_terminals','attendance_v2_terminal_assignments',
  'attendance_v2_terminal_steps','attendance_v2_terminal_confirmations')
 and has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no runtime evidence access');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint)','execute')
 or has_function_privilege(r,'public.review_attendance_v2_terminal_punch(uuid,bigint,bigint,uuid,text,uuid,text,text)','execute')
   is distinct from (r='authenticated')),'former personal RPC is internal and only browser role can request identity confirmation');
select is(public.review_attendance_v2_terminal_punch(gen_random_uuid(),1,1,gen_random_uuid(),'state'),null::jsonb,
  'missing session cannot be classified as personal');
select is(public.review_attendance_v2_terminal_punch(gen_random_uuid(),1,1,gen_random_uuid(),'confirm',gen_random_uuid(),'clock_in',''),
 null::jsonb,'no confirmation without scoped proof');
select throws_ok('update private.attendance_v2_terminal_confirmations set position=1 where false',
 '55000','attendance privilege evidence is append-only','no reassignment of terminal positions');
select is((select count(*) from pg_class t join pg_namespace n on t.relnamespace=n.oid
  where n.nspname='private' and t.relname in ('attendance_v2_visit_punch_mandates','attendance_v2_visit_punch_links')
   and relrowsecurity and relforcerowsecurity),2::bigint,'visit links and mandates use forced RLS');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_visit_punch_mandates','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  or has_table_privilege(r,'private.attendance_v2_visit_punch_links','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  or has_function_privilege(r,'public.review_attendance_v2_visit_punch(uuid,date,text,text)','execute')
     is distinct from (r='authenticated')),'no direct link or mandate access');
select is(public.review_attendance_v2_visit_punch(gen_random_uuid(),current_date,'link',repeat('9',64)),
 null::jsonb,'cannot generate a punch by supplying a date or hash');
select throws_ok('update private.attendance_v2_visit_punch_links set source_pin=''changed'' where false',
 '55000','attendance privilege evidence is append-only','no overwrite of approved source version');
select * from finish();
rollback;
