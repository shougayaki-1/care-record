begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select plan(11);
insert into auth.users(id) values('29710000-0000-4000-8000-000000000005');
insert into public.profiles(id,name) values('29710000-0000-4000-8000-000000000005','Synthetic') on conflict do nothing;
insert into public.organizations(id,name) values('29710000-0000-4000-8000-000000000001','Synthetic');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) x
 where has_table_privilege(x,'private.attendance_v2_punch_receipts','SELECT,INSERT,UPDATE,DELETE')
 or has_function_privilege(x,'private.attendance_v2_store_punch(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,text,bigint)','EXECUTE')),
 'no runtime access to internal storage');
create temp table first_sync as select private.attendance_v2_store_punch('29710000-0000-4000-8000-000000000001','29710000-0000-4000-8000-000000000002','29710000-0000-4000-8000-000000000003','29710000-0000-4000-8000-000000000004','29710000-0000-4000-8000-000000000005',1,1,'29710000-0000-4000-8000-000000000006','clock_in',1798588800000) as receipt;
select is(private.attendance_v2_store_punch('29710000-0000-4000-8000-000000000001','29710000-0000-4000-8000-000000000002','29710000-0000-4000-8000-000000000003','29710000-0000-4000-8000-000000000004','29710000-0000-4000-8000-000000000005',1,1,'29710000-0000-4000-8000-000000000006','clock_in',1798588800000),(select receipt from first_sync),'retry returns original sync time and record');
select is(private.attendance_v2_store_punch('29710000-0000-4000-8000-000000000001','29710000-0000-4000-8000-000000000002','29710000-0000-4000-8000-000000000003','29710000-0000-4000-8000-000000000004','29710000-0000-4000-8000-000000000005',1,1,'29710000-0000-4000-8000-000000000006','clock_out',1798588800000),null::jsonb,'event conflict held');
select is(private.attendance_v2_store_punch('29710000-0000-4000-8000-000000000001','29710000-0000-4000-8000-000000000002','29710000-0000-4000-8000-000000000003','29710000-0000-4000-8000-000000000004','29710000-0000-4000-8000-000000000005',2,1,'29710000-0000-4000-8000-000000000006','clock_in',1798588800000),null::jsonb,'changed assignment held');
select is((select count(*) from private.attendance_v2_punch_receipts where organization_id='29710000-0000-4000-8000-000000000001'),1::bigint,'one original');
select is((select occurred_ms from private.attendance_v2_punch_receipts where organization_id='29710000-0000-4000-8000-000000000001'),1798588800000::bigint,'09 JST preserved');
select is((select count(*) from public.audit_events where organization_id='29710000-0000-4000-8000-000000000001' and action_type='attendance_v2.punch.accept'),1::bigint,'one creation audit');
select throws_ok('update private.attendance_v2_punch_receipts set kind=''clock_out'' where false','55000','attendance privilege evidence is append-only','cannot rewrite history');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_table_privilege(r,'private.attendance_v2_punch_permits','SELECT,INSERT,UPDATE,DELETE')
 or has_function_privilege(r,'private.attendance_v2_check_punch_permit(uuid,bigint,bigint,timestamptz)','EXECUTE')),'no direct permit access');
select is(public.read_attendance_v2_punch_permit(gen_random_uuid(),1,1),null::uuid,'no admission without a session');
select is(public.sync_attendance_v2_punch(gen_random_uuid(),1,1,gen_random_uuid(),gen_random_uuid(),'clock_in',1),
 null::jsonb,'no receipt without verified scope');
select * from finish();
rollback;
