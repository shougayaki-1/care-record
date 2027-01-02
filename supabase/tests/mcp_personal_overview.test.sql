begin;
create extension if not exists pgtap with schema extensions;
set search_path to public,extensions;
select no_plan();
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('85600000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp856@example.invalid','x',now(),now()),
 ('85600000-0000-4000-8000-000000000011','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mcp856-other@example.invalid','x',now(),now());
insert into public.organizations(id,name) values ('85600000-0000-4000-8000-000000000002','Synthetic own'),('85600000-0000-4000-8000-000000000012','Synthetic other');
insert into public.organization_members(organization_id,user_id,role) values
 ('85600000-0000-4000-8000-000000000002','85600000-0000-4000-8000-000000000001','owner'),
 ('85600000-0000-4000-8000-000000000012','85600000-0000-4000-8000-000000000011','owner');
insert into public.profiles(id,name,last_organization_id) values
 ('85600000-0000-4000-8000-000000000001','Synthetic person','85600000-0000-4000-8000-000000000002'),
 ('85600000-0000-4000-8000-000000000011','Synthetic other','85600000-0000-4000-8000-000000000012')
 on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
 ('mcp856-web','mcp856-web','85600000-0000-4000-8000-000000000001',now(),now()+interval '1 hour');
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method) values
 ('85600000-0000-4000-8000-000000000003','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values
 ('85600000-0000-4000-8000-000000000004','85600000-0000-4000-8000-000000000001','85600000-0000-4000-8000-000000000003','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
  select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='85600000-0000-4000-8000-000000000004';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values
 ('85600000-0000-4000-8000-000000000005','85600000-0000-4000-8000-000000000001','85600000-0000-4000-8000-000000000003',now()),
 ('85600000-0000-4000-8000-000000000015','85600000-0000-4000-8000-000000000001','85600000-0000-4000-8000-000000000003',now());
insert into public.staffs(id,organization_id,user_id,name) values
 ('85600000-0000-4000-8000-000000000006','85600000-0000-4000-8000-000000000002','85600000-0000-4000-8000-000000000001','Synthetic same name'),
 ('85600000-0000-4000-8000-000000000016','85600000-0000-4000-8000-000000000002',null,'Synthetic same name');
insert into public.clients(id,organization_id,name) values
 ('85600000-0000-4000-8000-000000000007','85600000-0000-4000-8000-000000000002','Synthetic client');
insert into public.shifts(id,organization_id,client_id,start_at,end_at,status) values
 ('85600000-0000-4000-8000-000000000008','85600000-0000-4000-8000-000000000002','85600000-0000-4000-8000-000000000007','2027-01-01 14:30+00','2027-01-01 15:30+00','published'),
 ('85600000-0000-4000-8000-000000000018','85600000-0000-4000-8000-000000000002','85600000-0000-4000-8000-000000000007','2027-01-02 15:00+00','2027-01-02 16:00+00','published');
insert into public.shift_staffs(shift_id,staff_id) values
 ('85600000-0000-4000-8000-000000000008','85600000-0000-4000-8000-000000000006'),
 ('85600000-0000-4000-8000-000000000018','85600000-0000-4000-8000-000000000016');
create function pg_temp.org() returns uuid language sql as $$select '85600000-0000-4000-8000-000000000002'::uuid$$;
create function pg_temp.oauth(i int default 5) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub','85600000-0000-4000-8000-000000000001','role','mcp_import',
  'client_id','85600000-0000-4000-8000-000000000003','session_id',case when i=5 then '85600000-0000-4000-8000-000000000005' else '85600000-0000-4000-8000-000000000015' end,
  'exp',4102444800)::text,true)
$$;
create function pg_temp.web() returns void language sql as $$
 select set_config('request.jwt.claims','{"sub":"85600000-0000-4000-8000-000000000001","role":"authenticated","session_id":"mcp856-web"}',true)
$$;
grant execute on function pg_temp.org(),pg_temp.oauth(integer),pg_temp.web() to authenticated,mcp_import;
-- Canonical normal attendance configuration, rather than relying on implicit
-- defaults for a roster-only account. Start before both the fixture data and
-- the day CI actually runs, with no end date.
select pg_temp.web();
select public.set_attendance_office(pg_temp.org(),0,true,false,true);
select public.set_attendance_staff(pg_temp.org(),s.id,0,
 coalesce((select max(b.version) from private.attendance_account_bindings b where b.staff_id=s.id),0),
 least((clock_timestamp() at time zone 'Asia/Tokyo')::date,'2027-01-01'::date)-1,
 null,null,false,false,false,false)
 from public.staffs s where s.organization_id=pg_temp.org();
set local role authenticated;
select is(public.read_attendance_access(pg_temp.org(),'85600000-0000-4000-8000-000000000006')->>'own','true',
 'fixture actor has normal active self attendance entitlement');
reset role;

select ok(not has_table_privilege('mcp_import','private.mcp_personal_overview_consents','SELECT'),'no direct consent table access');
select ok(not has_function_privilege('mcp_import','public.mcp_personal_overview_choices(uuid,uuid,text,text)','EXECUTE'),'MCP cannot make consent');
select ok(not has_function_privilege('authenticated','public.read_mcp_my_overview(uuid,date,date,text)','EXECUTE'),'browser cannot spoof MCP read');
set local role mcp_import;
select pg_temp.oauth();
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','schedule')$$,'42501','mcp_shift_read_unavailable','existing shift switch required');
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','records')$$,'42501','mcp_record_read_unavailable','existing record switch required');
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','attendance')$$,'42501',null,'attendance choice default denied');
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-01','2027-03-01','statements')$$,'22023',null,'range bounded');
reset role;
insert into private.mcp_shift_read_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at) values
 (pg_temp.org(),true,'{}','85600000-0000-4000-8000-000000000001',now());
insert into private.mcp_record_read_controls(organization_id,enabled,conditions,confirmed_by,confirmed_at) values
 (pg_temp.org(),true,'{}','85600000-0000-4000-8000-000000000001',now());
insert into public.reports(id,client_id,helper_id,start_at,end_at,status) values
 ('85600000-0000-4000-8000-000000000009','85600000-0000-4000-8000-000000000007','85600000-0000-4000-8000-000000000001','2027-01-02 00:00+00','2027-01-02 01:00+00','pending'),
 ('85600000-0000-4000-8000-000000000019','85600000-0000-4000-8000-000000000007','85600000-0000-4000-8000-000000000001','2027-01-02 02:00+00','2027-01-02 03:00+00','pending');
insert into public.report_actual_staffs(report_id,staff_id,sort_order) values
 ('85600000-0000-4000-8000-000000000009','85600000-0000-4000-8000-000000000006',0),
 ('85600000-0000-4000-8000-000000000019','85600000-0000-4000-8000-000000000016',0);
set local role mcp_import;
select is(jsonb_array_length(public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','records')->'rows'),1,
 'actual service staff only, author-only record excluded');
select is(public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','records')->'rows'->0->>'id','85600000-0000-4000-8000-000000000009','self report exact');
select is(jsonb_array_length(public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-04','schedule')->'rows'),1,'only own assigned shift, overnight included');
select is(public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-04','schedule')->'rows'->0->>'id','85600000-0000-4000-8000-000000000008','other same-name staff excluded');
select throws_ok($$select public.read_mcp_my_overview('85600000-0000-4000-8000-000000000012','2027-01-02','2027-01-03','schedule')$$,'42501',null,'other organization denied');
reset role;
set local role authenticated;
select pg_temp.web();
select is(jsonb_array_length(public.mcp_personal_overview_choices(pg_temp.org(),null,null,'list')),2,'only own active OAuth sessions listed');
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000005','attendance','allow')->>'state','allowed','explicit Web attendance grant');
reset role;
set local role mcp_import;
select pg_temp.oauth();
select is(jsonb_array_length(public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','attendance')->'rows'),1,'authorized exact personal date');
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','statements')$$,'42501',null,'attendance permission not statements permission');
select pg_temp.oauth(15);
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','attendance')$$,'42501',null,'another OAuth session denied');
reset role;
set local role authenticated;
select pg_temp.web();
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000005','statements','allow')->>'state','allowed','separate explicit statement metadata grant');
reset role;
set local role mcp_import;
select pg_temp.oauth();
select is(public.read_mcp_my_overview(pg_temp.org(),'2027-01-01','2027-02-01','statements')->'rows','[]'::jsonb,'no statement rows rather than inferred money');
reset role;
set local role authenticated;
select pg_temp.web();
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000005','attendance','stop')->>'state','stopped','explicit stop');
reset role;
set local role mcp_import;
select pg_temp.oauth();
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-02','2027-01-03','attendance')$$,'42501',null,'stopped purpose denied');
-- #858 admin read is an independent explicit owner permission, not
-- established by personal attendance/statement consent.
select throws_ok($$select public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')$$,'42501',null,'admin purpose absent');
reset role;
set local role authenticated;
select pg_temp.web();
select is(jsonb_array_length(public.mcp_personal_overview_choices(pg_temp.org(),null,'admin_attendance','list')),2,'admin consent lists exact active owner connections');
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000005','admin_attendance','allow')->>'state','allowed','distinct Web owner admin consent');
select set_config('test.mcp_admin_work',public.read_attendance_work(pg_temp.org(),'2027-01-02','2027-01-03',false,
 '85600000-0000-4000-8000-000000000016')::text,true);
reset role;
set local role mcp_import;
select pg_temp.oauth();
select is(public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')#>>'{data,0,status}',
 current_setting('test.mcp_admin_work')::jsonb#>>'{staff,0,days,0,status}','actual status agrees with existing Web projection for target');
select is(public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')#>>'{data,0,plannedSeconds}',
 current_setting('test.mcp_admin_work')::jsonb#>>'{staff,0,days,0,plannedSeconds}','planned seconds agree with Web projection');
select is(public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','closing')#>>'{data,status}',
 current_setting('test.mcp_admin_work')::jsonb#>>'{staff,0,period,status}','closing status agrees with existing Web projection');
select is(public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','recalculation')#>>'{data,state}',
 'unrequested','no recalc initiated by read');
select throws_ok($$select public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000012','2027-01-02','2027-01-03','actuals')$$,'42501',null,'outside target unavailable');
select pg_temp.oauth(15);
select throws_ok($$select public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')$$,'42501',null,'other session lacks admin consent');
reset role;
update public.organization_members set role='member' where organization_id=pg_temp.org() and user_id='85600000-0000-4000-8000-000000000001';
set local role mcp_import;
select pg_temp.oauth();
select throws_ok($$select public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')$$,'42501',null,'demotion denies');
reset role;
update public.organization_members set role='owner' where organization_id=pg_temp.org() and user_id='85600000-0000-4000-8000-000000000001';
set local role mcp_import;
select throws_ok($$select public.read_mcp_admin_attendance(pg_temp.org(),'85600000-0000-4000-8000-000000000016','2027-01-02','2027-01-03','actuals')$$,'42501',null,'re-promotion does not revive consent');
reset role;
update auth.oauth_consents set revoked_at=now() where id='85600000-0000-4000-8000-000000000004';
set local role mcp_import;
select throws_ok($$select public.read_mcp_my_overview(pg_temp.org(),'2027-01-01','2027-02-01','statements')$$,'42501',null,'revoked OAuth denied');
reset role;
select * from finish();
rollback;
