begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(31);

select ok((select count(*)=5 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('private.attendance_v2_setting_view_grants'::regclass,'private.attendance_v2_setting_versions'::regclass,
    'private.attendance_v2_setting_heads'::regclass,'private.attendance_v2_setting_entries'::regclass,
    'private.attendance_v2_setting_group_priorities'::regclass)), 'all five tables force RLS');
select ok((select count(*)=2 and bool_and(not prosecdef) from pg_proc
  where oid in ('public.read_attendance_v2_setting_comparison_head(uuid,text,uuid,text,date)'::regprocedure,
    'public.read_attendance_v2_setting_comparison_snapshot(uuid,text,uuid,text,date)'::regprocedure)), 'both RPCs use invoker rights');
select ok((select bool_and(not has_function_privilege(r,n,'EXECUTE')) from unnest(array['anon','service_role','mcp_import']) roles(r)
  cross join unnest(array['public.read_attendance_v2_setting_comparison_head(uuid,text,uuid,text,date)',
    'public.read_attendance_v2_setting_comparison_snapshot(uuid,text,uuid,text,date)']) funcs(n)),
  'non-browser roles have no RPC ACL');
select ok((select bool_and(not has_function_privilege(role,'public.list_attendance_v2_setting_comparison_selections(uuid)','EXECUTE'))
  from unnest(array['anon','service_role','mcp_import']) r(role)), 'only browser runtime can enumerate its own comparison selection');
select ok((select bool_and(not has_table_privilege(r,n,'INSERT,UPDATE,DELETE,TRUNCATE'))
  from unnest(array['anon','authenticated','service_role','mcp_import']) roles(r)
  cross join unnest(array['private.attendance_v2_setting_view_grants','private.attendance_v2_setting_versions',
    'private.attendance_v2_setting_heads','private.attendance_v2_setting_entries',
    'private.attendance_v2_setting_group_priorities']) relations(n)), 'runtime roles cannot write settings, grants, or heads');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('a2840000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-setting-a@example.invalid','x',now(),now()),
 ('a2840000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-setting-b@example.invalid','x',now(),now());
insert into public.organizations(id,name) values
 ('a2840000-0000-4000-8000-000000000010','Synthetic A'),
 ('a2840000-0000-4000-8000-000000000011','Synthetic B');
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a2840000-0000-4000-8000-000000000020','a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','member'),
 ('a2840000-0000-4000-8000-000000000021','a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000002','owner');
insert into public.staffs(id,organization_id,user_id,name) values
 ('a2840000-0000-4000-8000-000000000030','a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','Synthetic own A'),
 ('a2840000-0000-4000-8000-000000000031','a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000002','Synthetic own B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
 ('v2-setting-a','v2-setting-a','a2840000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('v2-setting-b','v2-setting-b','a2840000-0000-4000-8000-000000000002',now(),now()+interval '1 hour');

insert into private.attendance_v2_office_controls(organization_id,mode) values ('a2840000-0000-4000-8000-000000000010','comparison');
select set_config('test.v2_setting_mode',(select state_version::text
  from private.attendance_v2_office_controls where organization_id='a2840000-0000-4000-8000-000000000010'),true);
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','a2840000-0000-4000-8000-000000000030');
with a as (
  insert into private.attendance_v2_setting_versions
    (organization_id,axis,target_id,item_key,covered_from,covered_until,rule_version,context_version,value_kind,
    allowed_layers,expected_candidates,expected_priorities,sealed)
  values ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-01','2027-01-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','integer',
    array['organization','workplace','group','staff'],3,2,true)
  returning version
) select set_config('test.v2_setting_version',(select version::text from a),true);
select ok(not (select sealed from private.attendance_v2_setting_versions where version=current_setting('test.v2_setting_version')::bigint), 'cannot insert version already sealed');
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,effective_until,behavior,value_integer) values
  ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000061','organization','a2840000-0000-4000-8000-000000000010','2026-01-01',null,'set',0),
  ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000062','group','a2840000-0000-4000-8000-000000000071','2026-07-01',null,'set',1500),
  ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000063','staff','a2840000-0000-4000-8000-000000000030','2026-12-22',null,'inherit',null);
insert into private.attendance_v2_setting_group_priorities
  (organization_id,axis,target_id,item_key,version,source_id,standard_rank,item_rank) values
  ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000071',0,1),
  ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000072',1,0);
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'explicit self-read alone does not authorize setting evidence');
select ok(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010') is null,'self read does not enumerate any settings selection');
reset role;

with a as (
  insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
    values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage') returning grant_version
) select set_config('test.v2_setting_grant',(select grant_version::text from a),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null, 'grant and head do not expose an unsealed snapshot');
reset role;

update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_setting_version')::bigint;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is not null,'exact comparison with live session, explicit grant and complete sealed bundle is available');
select is(jsonb_array_length(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010')),1,'explicit view grant enumerates only its own selection');
select is(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010')#>>'{0,key}','baseWage','selection output is only an internal item descriptor');
select is(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')->'head',public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22'),'body and fresh head represent the same exact rule and context');
select is(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')->>'ruleVersion','a2840000-0000-4000-8000-000000000051'::text,'returns opaque rule source version');
select is(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')#>'{entries,0,local,value}','0'::jsonb,'keeps explicit zero at the organization layer');
select is(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')#>'{entries,2,local}','{"kind":"inherit"}'::jsonb,'inherit is distinct from a typed zero or false');
select is(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')#>'{priorities,0,itemRank}','1'::jsonb,'version preserves item-specific rank independent of overall rank');
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2027-01-01') is null,'effective-date coverage end is exclusive');
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','otherItem','2026-12-22') is null,'an exact item grant cannot read another item');
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000041','baseWage','2026-12-22') is null,'an exact assignment axis target cannot read another');
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','employment-contract','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'an exact setting axis does not grant another axis');
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000011','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'neighbor workspace is outside the grant');
select set_config('test.v2_setting_head',(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')->>'headVersion'),true);
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000002","role":"authenticated","session_id":"v2-setting-b"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'legacy owner does not imply an item grant');
select ok(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010') is null,'legacy owner does not enumerate another actor’s settings selection');
select is((select count(*) from private.attendance_v2_setting_entries),0::bigint,'private-table RLS cannot see another assignment');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a","client_id":"synthetic-oauth"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'legacy OAuth browser role is not a V2 settings reader');
reset role;

update private.attendance_v2_setting_heads set version=null
  where organization_id='a2840000-0000-4000-8000-000000000010' and axis='contract-and-work-condition' and target_id='a2840000-0000-4000-8000-000000000040' and item_key='baseWage';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'a held head does not read any old rule snapshot');
reset role;
update private.attendance_v2_setting_heads set version=current_setting('test.v2_setting_version')::bigint
  where organization_id='a2840000-0000-4000-8000-000000000010' and axis='contract-and-work-condition' and target_id='a2840000-0000-4000-8000-000000000040' and item_key='baseWage';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select cmp_ok((public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')->>'headVersion')::bigint,'>',current_setting('test.v2_setting_head')::bigint,'returning to same snapshot has a new distinct head');
reset role;
delete from private.attendance_v2_setting_view_grants where actor_id='a2840000-0000-4000-8000-000000000001';
insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key,grant_version)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage',current_setting('test.v2_setting_grant')::bigint);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select cmp_ok((public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22')->>'grantVersion')::bigint,'>',current_setting('test.v2_setting_grant')::bigint,'removing then reissuing a grant never revives an old reader receipt');
reset role;
delete from private.attendance_v2_setting_group_priorities where version=current_setting('test.v2_setting_version')::bigint and source_id='a2840000-0000-4000-8000-000000000072';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_snapshot('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'complete marker with missing child rows is not a complete snapshot');
reset role;
update private.attendance_v2_office_controls set mode='formal' where organization_id='a2840000-0000-4000-8000-000000000010';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010','contract-and-work-condition','a2840000-0000-4000-8000-000000000040','baseWage','2026-12-22') is null,'comparison authority cannot read in formal mode as a payroll or workspace settings user');
reset role;

select * from finish();
rollback;
