begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(40);

select ok((select count(*)=5 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('private.attendance_v2_setting_view_grants'::regclass,'private.attendance_v2_setting_versions'::regclass,
    'private.attendance_v2_setting_heads'::regclass,'private.attendance_v2_setting_entries'::regclass,
    'private.attendance_v2_setting_group_priorities'::regclass)), 'all five tables force RLS');
select ok((select count(*)=3 and bool_and(not prosecdef) from pg_proc
  where oid in ('public.read_attendance_v2_setting_comparison_head(uuid,bigint,date)'::regprocedure,
    'public.read_attendance_v2_setting_comparison_value(uuid,bigint,date)'::regprocedure,
    'public.list_attendance_v2_setting_comparison_selections(uuid)'::regprocedure)), 'all public facades are invoker-only');
select ok((select bool_and(not has_function_privilege(r,n,'EXECUTE')) from unnest(array['anon','service_role','mcp_import']) roles(r)
  cross join unnest(array['public.read_attendance_v2_setting_comparison_head(uuid,bigint,date)',
    'public.read_attendance_v2_setting_comparison_value(uuid,bigint,date)',
    'public.list_attendance_v2_setting_comparison_selections(uuid)']) funcs(n)), 'non-browser roles have no RPC ACL');
select ok(not has_column_privilege('authenticated','private.attendance_v2_setting_entries','value_text','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_setting_entries','revision_id','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_setting_versions','rule_version','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_setting_versions','context_version','SELECT')
  and not has_column_privilege('authenticated','private.attendance_v2_setting_versions','sealed','SELECT'),
  'runtime receives no raw text, internal provenance/revision IDs or sealing flag');
select ok(to_regproc('public.read_attendance_v2_setting_comparison_snapshot') is null,'no raw setting snapshot facade exists');
select ok((select bool_and(not has_table_privilege(r,n,'INSERT,UPDATE,DELETE,TRUNCATE'))
  from unnest(array['anon','authenticated','service_role','mcp_import']) roles(r)
  cross join unnest(array['private.attendance_v2_setting_view_grants','private.attendance_v2_setting_versions',
    'private.attendance_v2_setting_heads','private.attendance_v2_setting_entries',
    'private.attendance_v2_setting_group_priorities']) relations(n)), 'runtime cannot mutate grants, versions, or heads');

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
    (organization_id,axis,target_id,item_key,covered_from,covered_until,rule_version,context_version,value_kind,comparison_display,comparison_label,
    allowed_layers,expected_candidates,expected_priorities,sealed)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token','2026-12-01','2027-01-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','integer','approved-non-sensitive','schedule-rules',
    array['organization','workplace','group','staff'],5,2,true)
  returning version
) select set_config('test.v2_setting_version',(select version::text from a),true);
select ok(not (select sealed from private.attendance_v2_setting_versions where version=current_setting('test.v2_setting_version')::bigint),'cannot insert sealed');
select throws_ok(format('update private.attendance_v2_setting_versions set sealed=true where version=%s',
  current_setting('test.v2_setting_version')::bigint),'23514','attendance_v2_setting_version_incomplete',
  'an incomplete privileged version cannot be sealed');
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,effective_until,behavior,value_integer) values
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000061','organization','a2840000-0000-4000-8000-000000000010','2026-01-01',null,'set',0),
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000062','group','a2840000-0000-4000-8000-000000000071','2026-12-22',null,'set',1300),
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000063','group','a2840000-0000-4000-8000-000000000072','2026-12-22',null,'set',1500),
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000064','staff','a2840000-0000-4000-8000-000000000030','2026-12-20','2026-12-22','set',98765),
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000065','staff','a2840000-0000-4000-8000-000000000030','2026-12-22',null,'inherit',null);
insert into private.attendance_v2_setting_group_priorities
  (organization_id,axis,target_id,item_key,version,source_id,standard_rank,item_rank) values
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000071',0,1),
  ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,'a2840000-0000-4000-8000-000000000072',1,0);
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_version')::bigint,current_setting('test.v2_setting_mode')::bigint);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010') is null,'self read does not enumerate comparable settings');
reset role;
with a as (
  insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
    values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token') returning grant_version
) select set_config('test.v2_setting_grant',(select grant_version::text from a),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null,'grant and head do not expose unsealed metadata');
reset role;
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_setting_version')::bigint;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')#>'{value}','1500'::jsonb,'item exception beats standard rank; inherit uses the lower group');
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-19')#>'{value}','0'::jsonb,'explicit lower zero before group effective dates stays zero');
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-21')#>'{value}','98765'::jsonb,'finite staff setting applies only on its own date');
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')->'head',public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22'),'projection and separate opaque receipt have the same generation');
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')->'origins','[{"layer":"group","from":"2026-12-22","until":null}]'::jsonb,
  'only chosen effective dates/layer are visible, not its source IDs');
select ok(not (public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')::text like '%98765%' or public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')::text like '%1300%'
  or public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')::text like '%internal-synthetic-token%' or public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')::text like '%000000000072%'),
  'inactive history, losing candidates and internal keys are absent from the raw authenticated response');
select is(jsonb_array_length(public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010')),1,'only one exact granted selection is listed');
select ok(not ((public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010')->0) ?| array['targetId','key','ruleVersion','sourceId','revisionId']),
  'direct listing gives no internal selection or provenance IDs');
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2027-01-01') is null,'coverage end is exclusive');
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint+1,'2026-12-22') is null,'cannot guess the next grant to read another selection');
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000011',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null,'cannot read cross-organization selection');
select set_config('test.v2_setting_head',(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')->>'headVersion'),true);
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000002","role":"authenticated","session_id":"v2-setting-b"}',true);
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null and public.list_attendance_v2_setting_comparison_selections('a2840000-0000-4000-8000-000000000010') is null,'legacy owner cannot read any other actor comparison');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a","client_id":"synthetic-oauth"}',true);
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null,'OAuth/browser role is not the admitted browser session');
reset role;

select ok((select comparison_label is not null from private.attendance_v2_setting_versions
  where version=current_setting('test.v2_setting_version')::bigint),
  'explicitly classified display rules require a non-user-typed display label');

select throws_ok(format('delete from private.attendance_v2_setting_entries where version=%s',current_setting('test.v2_setting_version')::bigint),
  '23514','attendance_v2_setting_history_retained','sealed history children are retained even from privileged delete');
select throws_ok(format('delete from private.attendance_v2_setting_versions where version=%s',current_setting('test.v2_setting_version')::bigint),
  '23514','attendance_v2_setting_history_retained','sealed historical version cannot be deleted');
select throws_ok('truncate private.attendance_v2_setting_entries',
  '23514','attendance_v2_setting_history_retained','history cannot be removed by TRUNCATE');

update private.attendance_v2_setting_heads set version=null
  where organization_id='a2840000-0000-4000-8000-000000000010' and axis='workplace' and target_id='a2840000-0000-4000-8000-000000000040' and item_key='internal-synthetic-token';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null,'held head never reads a historical version');
reset role;
update private.attendance_v2_setting_heads set version=current_setting('test.v2_setting_version')::bigint
  where organization_id='a2840000-0000-4000-8000-000000000010' and axis='workplace' and target_id='a2840000-0000-4000-8000-000000000040' and item_key='internal-synthetic-token';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select cmp_ok((public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22')->>'headVersion')::bigint,'>',current_setting('test.v2_setting_head')::bigint,'return to same source still emits a new head epoch');
reset role;
delete from private.attendance_v2_setting_view_grants where actor_id='a2840000-0000-4000-8000-000000000001';
insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key,grant_version)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','workplace','a2840000-0000-4000-8000-000000000040','internal-synthetic-token',current_setting('test.v2_setting_grant')::bigint);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select ok(public.read_attendance_v2_setting_comparison_head('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_setting_grant')::bigint,'2026-12-22') is null,'old selector cannot read after grant reissue');
reset role;

-- Approved workplace false, unclassified value, classified text, and salary
-- are deliberately represented as separate authorized actors’ exact selectors.

with v as (insert into private.attendance_v2_setting_versions
  (organization_id,axis,target_id,item_key,covered_from,rule_version,context_version,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000081','safeBoolean','2026-12-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','boolean','approved-non-sensitive','display-rules',array['organization'],1,0) returning version)
  select set_config('test.v2_alt_version',(select version::text from v),true);
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,behavior,value_boolean)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000081','safeBoolean',current_setting('test.v2_alt_version')::bigint,'a2840000-0000-4000-8000-000000000096','organization','a2840000-0000-4000-8000-000000000010','2026-12-01','set',false);
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_alt_version')::bigint;
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000081','safeBoolean',current_setting('test.v2_alt_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
with g as (insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','workplace','a2840000-0000-4000-8000-000000000081','safeBoolean') returning grant_version)
  select set_config('test.v2_alt_grant',(select grant_version::text from g),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->>'state','comparison-only','safeBoolean exposes only the approved safe comparison state');
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->'value','false'::jsonb,'explicit false is not absence');
reset role;

with v as (insert into private.attendance_v2_setting_versions
  (organization_id,axis,target_id,item_key,covered_from,rule_version,context_version,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000082','unclassified','2026-12-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','integer','held',null,array['organization'],1,0) returning version)
  select set_config('test.v2_alt_version',(select version::text from v),true);
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,behavior,value_integer)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000082','unclassified',current_setting('test.v2_alt_version')::bigint,'a2840000-0000-4000-8000-000000000097','organization','a2840000-0000-4000-8000-000000000010','2026-12-01','set',75432);
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_alt_version')::bigint;
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000082','unclassified',current_setting('test.v2_alt_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
with g as (insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','workplace','a2840000-0000-4000-8000-000000000082','unclassified') returning grant_version)
  select set_config('test.v2_alt_grant',(select grant_version::text from g),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->>'state','projection-held','unclassified exposes only the approved safe comparison state');
select ok(not (public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22') ?| array['value','origins']),'unclassified exposes no raw or inferred value');
reset role;

with v as (insert into private.attendance_v2_setting_versions
  (organization_id,axis,target_id,item_key,covered_from,rule_version,context_version,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000083','privateText','2026-12-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','text','approved-non-sensitive','effective-conditions',array['organization'],1,0) returning version)
  select set_config('test.v2_alt_version',(select version::text from v),true);
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,behavior,value_text)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000083','privateText',current_setting('test.v2_alt_version')::bigint,'a2840000-0000-4000-8000-000000000098','organization','a2840000-0000-4000-8000-000000000010','2026-12-01','set','restricted person history');
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_alt_version')::bigint;
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','workplace','a2840000-0000-4000-8000-000000000083','privateText',current_setting('test.v2_alt_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
with g as (insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','workplace','a2840000-0000-4000-8000-000000000083','privateText') returning grant_version)
  select set_config('test.v2_alt_grant',(select grant_version::text from g),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->>'state','projection-held','privateText exposes only the approved safe comparison state');
select ok(not (public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22') ?| array['value','origins']),'privateText exposes no raw or inferred value');
reset role;

with v as (insert into private.attendance_v2_setting_versions
  (organization_id,axis,target_id,item_key,covered_from,rule_version,context_version,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  values ('a2840000-0000-4000-8000-000000000010','payroll-contract','a2840000-0000-4000-8000-000000000084','salary','2026-12-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','integer','approved-non-sensitive','schedule-rules',array['organization'],1,0) returning version)
  select set_config('test.v2_alt_version',(select version::text from v),true);
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,behavior,value_integer)
  values ('a2840000-0000-4000-8000-000000000010','payroll-contract','a2840000-0000-4000-8000-000000000084','salary',current_setting('test.v2_alt_version')::bigint,'a2840000-0000-4000-8000-000000000099','organization','a2840000-0000-4000-8000-000000000010','2026-12-01','set',12000);
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_alt_version')::bigint;
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','payroll-contract','a2840000-0000-4000-8000-000000000084','salary',current_setting('test.v2_alt_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
with g as (insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','payroll-contract','a2840000-0000-4000-8000-000000000084','salary') returning grant_version)
  select set_config('test.v2_alt_grant',(select grant_version::text from g),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->>'state','projection-held','salary exposes only the approved safe comparison state');
select ok(not (public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22') ?| array['value','origins']),'salary exposes no raw or inferred value');
reset role;

with v as (insert into private.attendance_v2_setting_versions
  (organization_id,axis,target_id,item_key,covered_from,rule_version,context_version,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  values ('a2840000-0000-4000-8000-000000000010','employment-contract','a2840000-0000-4000-8000-000000000085','contract','2026-12-01','a2840000-0000-4000-8000-000000000051','a2840000-0000-4000-8000-000000000052','boolean','approved-non-sensitive','display-rules',array['organization'],1,0) returning version)
  select set_config('test.v2_alt_version',(select version::text from v),true);
insert into private.attendance_v2_setting_entries
  (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,behavior,value_boolean)
  values ('a2840000-0000-4000-8000-000000000010','employment-contract','a2840000-0000-4000-8000-000000000085','contract',current_setting('test.v2_alt_version')::bigint,'a2840000-0000-4000-8000-000000000100','organization','a2840000-0000-4000-8000-000000000010','2026-12-01','set',true);
update private.attendance_v2_setting_versions set sealed=true where version=current_setting('test.v2_alt_version')::bigint;
insert into private.attendance_v2_setting_heads(organization_id,axis,target_id,item_key,version,mode_version)
  values ('a2840000-0000-4000-8000-000000000010','employment-contract','a2840000-0000-4000-8000-000000000085','contract',current_setting('test.v2_alt_version')::bigint,current_setting('test.v2_setting_mode')::bigint);
with g as (insert into private.attendance_v2_setting_view_grants(organization_id,actor_id,membership_id,axis,target_id,item_key)
  values ('a2840000-0000-4000-8000-000000000010','a2840000-0000-4000-8000-000000000001','a2840000-0000-4000-8000-000000000020','employment-contract','a2840000-0000-4000-8000-000000000085','contract') returning grant_version)
  select set_config('test.v2_alt_grant',(select grant_version::text from g),true);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2840000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-setting-a"}',true);
select is(public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22')->>'state','projection-held','contract exposes only the approved safe comparison state');
select ok(not (public.read_attendance_v2_setting_comparison_value('a2840000-0000-4000-8000-000000000010',current_setting('test.v2_alt_grant')::bigint,'2026-12-22') ?| array['value','origins']),'contract exposes no raw or inferred value');
reset role;

select * from finish();
rollback;
