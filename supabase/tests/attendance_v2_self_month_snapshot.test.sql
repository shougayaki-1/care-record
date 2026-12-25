begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select plan(39);

select ok((select count(*)=4 and bool_and(relrowsecurity and relforcerowsecurity) from pg_class
  where oid in ('private.attendance_v2_self_month_snapshots'::regclass,'private.attendance_v2_self_month_heads'::regclass,
    'private.attendance_v2_self_month_shifts'::regclass,'private.attendance_v2_self_month_applications'::regclass)),
  'all four private tables force row-level security');
select ok((select count(*)=2 and bool_and(not prosecdef) from pg_proc
  where oid in ('public.read_attendance_v2_self_month_heads(uuid,date,date,bigint,bigint)'::regprocedure,
    'public.read_attendance_v2_self_month_snapshot(uuid,date,date,bigint,bigint)'::regprocedure)),
  'both exposed functions use invoker privileges');
select ok((select bool_and(not has_function_privilege(r,n,'EXECUTE')) from unnest(array['anon','service_role','mcp_import']) roles(r)
  cross join unnest(array['public.read_attendance_v2_self_month_heads(uuid,date,date,bigint,bigint)',
    'public.read_attendance_v2_self_month_snapshot(uuid,date,date,bigint,bigint)']) funcs(n)),
  'functions are unavailable to anonymous, MCP, and service runtimes');
select ok((select bool_and(not has_table_privilege(r,n,'INSERT,UPDATE,DELETE,TRUNCATE'))
  from unnest(array['anon','authenticated','service_role','mcp_import']) roles(r)
  cross join unnest(array['private.attendance_v2_self_month_snapshots','private.attendance_v2_self_month_heads',
    'private.attendance_v2_self_month_shifts','private.attendance_v2_self_month_applications']) relations(n)),
  'none of the runtime roles can mutate these relations');
-- Resolve actual role and column identities from the SQL catalog. Test exact
-- column privileges, not a table-name string shape or a private schema assumption.
with checked_columns(test_group,relation_oid,column_name,select_expected) as (values
    (1,'private.attendance_v2_self_month_snapshots'::regclass,'worked_seconds'::name,false),
    (1,'private.attendance_v2_self_month_snapshots'::regclass,'overtime_seconds'::name,false),
    (1,'private.attendance_v2_self_month_applications'::regclass,'included_attendance_revision'::name,false),
    (2,'private.attendance_v2_self_month_snapshots'::regclass,'attendance_state'::name,false),
    (2,'private.attendance_v2_self_month_applications'::regclass,'attendance_effect'::name,false),
    (3,'private.attendance_v2_self_month_snapshots'::regclass,'is_updating'::name,true),
    (3,'private.attendance_v2_self_month_applications'::regclass,'is_explicitly_pending'::name,true)
), runtime_role as (
    select oid from pg_catalog.pg_roles where rolname = 'authenticated'
), assertions(test_group,expected_count,description) as (values
    (1,3,'authenticated snapshot readers have no raw amount or legacy inclusion revision permissions'),
    (2,2,'authenticated readers cannot select the underlying source state or inclusion marker'),
    (3,2,'the scoped invoker may read only the two disclosure-safe derived boolean states')
), checks as (
    select c.test_group,c.relation_oid,c.column_name,a.attnum,r.oid as role_oid,
      pg_catalog.has_column_privilege(r.oid,c.relation_oid,a.attnum,'SELECT') is not distinct from c.select_expected as matches
    from checked_columns c
    left join runtime_role r on true
    left join pg_catalog.pg_attribute a on a.attrelid=c.relation_oid and a.attname=c.column_name
      and a.attnum>0 and not a.attisdropped
)
select ok(count(c.attnum)=a.expected_count
    and count(distinct (c.relation_oid,c.column_name))=a.expected_count
    and count(c.role_oid)=a.expected_count
    and coalesce(bool_and(c.matches),false),a.description)
  from assertions a left join checks c using (test_group)
  group by a.test_group,a.expected_count,a.description
  order by a.test_group;
select ok((select count(*)=2 and bool_and(attgenerated='s') from pg_attribute
  where (attrelid,attname) in (('private.attendance_v2_self_month_snapshots'::regclass,'is_updating'),
    ('private.attendance_v2_self_month_applications'::regclass,'is_explicitly_pending'))),
  'the booleans are stored generated fields and cannot diverge from their source facts');

insert into auth.users(id,instance_id,aud,role,email,encrypted_password,created_at,updated_at) values
 ('a2880000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-month-a@example.invalid','x',now(),now()),
 ('a2880000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','v2-month-b@example.invalid','x',now(),now());
insert into public.organizations(id,name) values
 ('a2880000-0000-4000-8000-000000000010','Synthetic A'),
 ('a2880000-0000-4000-8000-000000000011','Synthetic B');
insert into public.organization_members(id,organization_id,user_id,role) values
 ('a2880000-0000-4000-8000-000000000020','a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000001','member'),
 ('a2880000-0000-4000-8000-000000000021','a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000002','owner');
insert into public.staffs(id,organization_id,user_id,name) values
 ('a2880000-0000-4000-8000-000000000030','a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000001','Synthetic own A'),
 ('a2880000-0000-4000-8000-000000000031','a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000002','Synthetic own B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
 ('v2-month-a','v2-month-a','a2880000-0000-4000-8000-000000000001',now(),now()+interval '1 hour'),
 ('v2-month-b','v2-month-b','a2880000-0000-4000-8000-000000000002',now(),now()+interval '1 hour');

insert into private.attendance_v2_office_controls(organization_id,mode) values ('a2880000-0000-4000-8000-000000000010','formal');
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000001','a2880000-0000-4000-8000-000000000020','a2880000-0000-4000-8000-000000000030');
select set_config('test.v2_month_mode',
  (select state_version::text from private.attendance_v2_office_controls where organization_id='a2880000-0000-4000-8000-000000000010'),true);
select set_config('test.v2_month_grant',
  (select grant_version::text from private.attendance_v2_self_read_grants where organization_id='a2880000-0000-4000-8000-000000000010'),true);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null, 'valid own grant without a published month never implies an empty report');
reset role;

with a as (
  insert into private.attendance_v2_self_month_snapshots
    (organization_id,staff_id,month_start,snapshot_version,mode_version,grant_version,captured_at,complete,
     attendance_revision,shifts_revision,applications_revision,attendance_state,worked_seconds,overtime_seconds,
     expected_shifts,expected_applications)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',1,current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint,'2027-01-31T00:00:00Z',true,
    'a2880000-0000-4000-8000-000000000101','a2880000-0000-4000-8000-000000000102','a2880000-0000-4000-8000-000000000103','current',7200,0,1,3)
  returning snapshot_version
) select set_config('test.v2_first_snapshot',(select snapshot_version::text from a),true);
select ok(not (select complete from private.attendance_v2_self_month_snapshots
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and snapshot_version=current_setting('test.v2_first_snapshot')::bigint),
  'a draft may not be inserted as attested complete and receives its own version');

insert into private.attendance_v2_self_month_shifts
  (organization_id,staff_id,month_start,snapshot_version,source_key,shift_state,start_at,end_at)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_first_snapshot')::bigint,'a2880000-0000-4000-8000-000000000201','scheduled','2026-11-30T14:30:00Z','2026-11-30T15:30:00Z');
insert into private.attendance_v2_self_month_applications
  (organization_id,staff_id,month_start,snapshot_version,source_key,kind,application_status,submitted_at,response_due_at,
   attendance_effect,included_attendance_revision)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_first_snapshot')::bigint,'a2880000-0000-4000-8000-000000000301','correction','returned','2026-11-22T03:00:00Z',null,null,null),
    ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_first_snapshot')::bigint,'a2880000-0000-4000-8000-000000000302','correction','approved','2026-11-23T03:00:00Z',null,'included','a2880000-0000-4000-8000-000000000101'),
    ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_first_snapshot')::bigint,'a2880000-0000-4000-8000-000000000303','correction','approved','2026-11-24T03:00:00Z',null,'pending',null);
with a as (
  insert into private.attendance_v2_self_month_heads
    (organization_id,staff_id,month_start,head_version,snapshot_version,mode_version,grant_version,
     attendance_revision,shifts_revision,applications_revision)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',1,current_setting('test.v2_first_snapshot')::bigint,current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint,'a2880000-0000-4000-8000-000000000101','a2880000-0000-4000-8000-000000000102','a2880000-0000-4000-8000-000000000103')
  returning head_version
) select set_config('test.v2_first_head',(select head_version::text from a),true);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null, 'head cannot expose an unsealed snapshot');
reset role;
select throws_ok($sql$
  update private.attendance_v2_self_month_snapshots set complete=true, attendance_state='updating', worked_seconds=null, overtime_seconds=null
   where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and snapshot_version=current_setting('test.v2_first_snapshot')::bigint
$sql$,'23514','attendance_v2_snapshot_immutable','derived projection does not permit changing underlying state during sealing');
update private.attendance_v2_self_month_snapshots set complete=true
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and snapshot_version=current_setting('test.v2_first_snapshot')::bigint;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select is(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)->>'actorId','a2880000-0000-4000-8000-000000000001'::text,'head is bound to the live authenticated actor');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)->'facts', public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint), 'full and head replies prove the same selected source');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>>'{snapshot,scope,tenantId}','a2880000-0000-4000-8000-000000000010'::text,
  'the tenant is the enforced row workspace, never a caller-supplied office or employer');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,attendance,summary}','{"state":"unavailable"}'::jsonb,
  'without complete approval evidence even stored current does not publish positive or zero seconds');
select ok(not ((public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,attendance,summary}') ?| array['workedSeconds','overtimeSeconds']),
  'the public snapshot emits neither amount key, not even with null');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>>'{snapshot,applications,rows,1,status}','approved',
  'the application status is independent of the formal attendance projection');
select ok(not ((public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,applications,rows,1}') ? 'attendanceEffect'),
  'legacy included metadata proves neither formal reflection nor explicit pending');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,applications,rows,2,attendanceEffect}','{"state":"pending"}'::jsonb,
  'an explicitly pending reflection remains pending');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>>'{snapshot,shifts,rows,0,startAt}','2026-11-30T14:30:00.000Z',
  'physical interval overlapping JST month survives a UTC month boundary');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,applications,rows,0,responseDueAt}','null'::jsonb,
  'returned application preserves explicitly missing due date');
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-30',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'incomplete selected calendar month is denied');
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','4000000-12-01','4000000-12-31',
  current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,
  'civil dates outside the supported display domain are held');
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint+1,current_setting('test.v2_month_grant')::bigint) is null,'stale admitted mode version is held');
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint+1) is null,'stale admitted grant version is held');
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000011','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'foreign organization is denied');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000002","role":"authenticated","session_id":"v2-month-b"}',true);
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'V1 owner does not gain another staff member’s snapshot');
select is((select count(*) from private.attendance_v2_self_month_shifts),0::bigint,
  'direct internal read under RLS cannot see foreign rows');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a","client_id":"synthetic-oauth"}',true);
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'OAuth is not a browser self-read');
reset role;

with a as (
  insert into private.attendance_v2_self_month_snapshots
    (organization_id,staff_id,month_start,mode_version,grant_version,captured_at,
     attendance_revision,shifts_revision,applications_revision,attendance_state,expected_shifts,expected_applications)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint,'2027-01-31T01:00:00Z','a2880000-0000-4000-8000-000000000101','a2880000-0000-4000-8000-000000000102','a2880000-0000-4000-8000-000000000103','unavailable',1,0)
  returning snapshot_version
) select set_config('test.v2_partial_snapshot',(select snapshot_version::text from a),true);
update private.attendance_v2_self_month_snapshots set complete=true
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and snapshot_version=current_setting('test.v2_partial_snapshot')::bigint;
update private.attendance_v2_self_month_heads set snapshot_version=current_setting('test.v2_partial_snapshot')::bigint
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and month_start='2026-12-01';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null and public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'even sealed metadata cannot turn incomplete children into zero records');
reset role;

with a as (
  insert into private.attendance_v2_self_month_snapshots
    (organization_id,staff_id,month_start,mode_version,grant_version,captured_at,
     attendance_revision,shifts_revision,applications_revision,attendance_state,expected_shifts,expected_applications)
  values ('a2880000-0000-4000-8000-000000000010','a2880000-0000-4000-8000-000000000030','2026-12-01',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint,'2027-01-31T01:30:00Z','a2880000-0000-4000-8000-000000000101','a2880000-0000-4000-8000-000000000102','a2880000-0000-4000-8000-000000000103','updating',0,0)
  returning snapshot_version
) select set_config('test.v2_empty_snapshot',(select snapshot_version::text from a),true);
update private.attendance_v2_self_month_snapshots set complete=true
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and snapshot_version=current_setting('test.v2_empty_snapshot')::bigint;
update private.attendance_v2_self_month_heads set snapshot_version=current_setting('test.v2_empty_snapshot')::bigint
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and month_start='2026-12-01';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,shifts,rows}','[]'::jsonb,'empty shifts are explicit only on a complete source');
select is(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)#>'{snapshot,attendance,summary}','{"state":"updating"}'::jsonb,
  'empty rows do not fabricate an attendance value');
reset role;

-- Swap away and back to the same immutable snapshot: the evidence cannot be replayed.
update private.attendance_v2_self_month_heads set snapshot_version=current_setting('test.v2_first_snapshot')::bigint,head_version=1
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and month_start='2026-12-01';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select is((public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)->>'snapshotVersion')::bigint,current_setting('test.v2_first_snapshot')::bigint,'head may select an exact older immutable version');
select cmp_ok((public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint)->>'headVersion')::bigint,'>',current_setting('test.v2_first_head')::bigint,'head change/reversion still advances the generation');
reset role;
update private.attendance_v2_self_month_heads set shifts_revision='a2880000-0000-4000-8000-000000000101'
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and month_start='2026-12-01';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'mismatched source revisions never produce a reading');
reset role;
update private.attendance_v2_self_month_heads set shifts_revision='a2880000-0000-4000-8000-000000000102'
  where organization_id='a2880000-0000-4000-8000-000000000010' and staff_id='a2880000-0000-4000-8000-000000000030' and month_start='2026-12-01';
update private.attendance_v2_office_controls set mode='normal-stop' where organization_id='a2880000-0000-4000-8000-000000000010';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'live stop holds current exact revisions');
reset role;
update private.attendance_v2_office_controls set mode='formal' where organization_id='a2880000-0000-4000-8000-000000000010';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_snapshot('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'stop and resume does not revalidate an old head');
reset role;
update private.attendance_v2_self_read_grants set revoked_at=now()
  where organization_id='a2880000-0000-4000-8000-000000000010' and actor_id='a2880000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a2880000-0000-4000-8000-000000000001","role":"authenticated","session_id":"v2-month-a"}',true);
select ok(public.read_attendance_v2_self_month_heads('a2880000-0000-4000-8000-000000000010','2026-12-01','2026-12-31',current_setting('test.v2_month_mode')::bigint,current_setting('test.v2_month_grant')::bigint) is null,'live revocation is evaluated again at source read');
reset role;

select * from finish();
rollback;
