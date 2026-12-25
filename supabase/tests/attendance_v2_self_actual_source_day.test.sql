-- Fixture only: V1 native save and review, then read the #288 proof boundary.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.aid(i int) returns uuid language sql immutable as $$
  select ('288a0000-5000-4000-8000-'||pg_catalog.lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.aday() returns date language sql stable as $$
  select (statement_timestamp() at time zone 'Asia/Tokyo')::date-1
$$;
create function pg_temp.aactor(i int,oauth boolean default false) returns text language sql volatile as $$
  select pg_catalog.set_config('request.jwt.claims',
    (pg_catalog.jsonb_build_object('sub',pg_temp.aid(i),'role','authenticated','session_id','fixture-actual-day-'||i)
      || case when oauth then '{"client_id":"fixture"}'::jsonb else '{}'::jsonb end)::text,true)
$$;
create function pg_temp.a_is(got anyelement,wanted anyelement,descr text) returns text
  language sql security definer set search_path=public,extensions as $$select extensions.is(got,wanted,descr)$$;
create function pg_temp.a_read(org int default 1, delta integer default 0) returns jsonb language sql volatile as $$
  select public.read_attendance_v2_self_actual_source_day(pg_temp.aid(org),pg_temp.aday(),
    current_setting('fixture_actual_day.mode')::bigint+delta,current_setting('fixture_actual_day.grant')::bigint)
$$;
grant execute on function pg_temp.aid(int),pg_temp.aday(),pg_temp.aactor(int,boolean),pg_temp.a_is(anyelement,anyelement,text),
  pg_temp.a_read(int,integer) to authenticated;

select ok(pg_catalog.has_function_privilege('authenticated','public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('anon','public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)','EXECUTE')
  and not pg_catalog.has_function_privilege('mcp_import','public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)','EXECUTE'),
  'only the authenticated caller may attempt its own source read');
select ok(not pg_catalog.has_function_privilege('authenticated','private.attendance_v2_read_v1_service_source_day(uuid,uuid,date,timestamptz)','EXECUTE')
  and not pg_catalog.has_function_privilege('service_role','private.attendance_v2_actual_source_person_day(uuid,uuid,uuid,date,timestamptz)','EXECUTE'),
  'legacy evidence and canonical worker lookups are not directly exposed');

insert into auth.users(id,instance_id,aud,role,email,created_at,updated_at)
select pg_temp.aid(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
  'actual-source-fixture-'||i||'@example.invalid',now(),now() from pg_catalog.generate_series(11,15) i;
insert into public.profiles(id,name)
select pg_temp.aid(i),'Synthetic account' from pg_catalog.generate_series(11,15) i on conflict(id) do nothing;
insert into public.organizations(id,name) values(pg_temp.aid(1),'Synthetic business'),(pg_temp.aid(2),'Synthetic other');
insert into public.organization_members(id,organization_id,user_id,role)
select pg_temp.aid(i+10),pg_temp.aid(case when i=15 then 2 else 1 end),pg_temp.aid(i),
  case when i in (11,13,15) then 'owner' else 'member' end from pg_catalog.generate_series(11,15) i;
insert into public.staffs(id,organization_id,user_id,name)
select pg_temp.aid(i+20),pg_temp.aid(case when i=15 then 2 else 1 end),pg_temp.aid(i),'Synthetic same-name worker'
  from pg_catalog.generate_series(11,15) i;
insert into public.clients(id,organization_id,name) values(pg_temp.aid(41),pg_temp.aid(1),'Synthetic care recipient'),
  (pg_temp.aid(42),pg_temp.aid(2),'Synthetic other recipient');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.aid(i)::text,'fixture-actual-day-'||i,pg_temp.aid(i),now(),now()+interval '1 hour'
  from pg_catalog.generate_series(11,15) i;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.aid(1),'formal'),(pg_temp.aid(2),'formal');
insert into private.attendance_v2_self_read_grants(organization_id,actor_id,membership_id,staff_id)
  values(pg_temp.aid(1),pg_temp.aid(11),pg_temp.aid(21),pg_temp.aid(31));
select pg_catalog.set_config('fixture_actual_day.mode',
  (select state_version::text from private.attendance_v2_office_controls where organization_id=pg_temp.aid(1)),true);
select pg_catalog.set_config('fixture_actual_day.grant',
  (select grant_version::text from private.attendance_v2_self_read_grants where actor_id=pg_temp.aid(11)),true);

set local role authenticated;
select pg_temp.aactor(13);
select pg_temp.a_is(pg_temp.a_read(),null::jsonb,'preexisting owner cannot substitute for the explicit self grant');
select pg_temp.aactor(11,true);
select pg_temp.a_is(pg_temp.a_read(),null::jsonb,'MCP claimant cannot read browser-only source');
select pg_temp.aactor(11);
select pg_temp.a_is(pg_temp.a_read(2),null::jsonb,'another workspace remains indistinguishable from no evidence');
select pg_temp.a_is(pg_temp.a_read(1,1),null::jsonb,'stale expected mode epoch never emits a result');
select pg_temp.a_is(pg_temp.a_read()->>'reason','identity-unavailable','a V1 name or own grant does not seed employment evidence');
reset role;

insert into private.attendance_v2_identity_employers
values(pg_temp.aid(5),now()-interval '8 days',now()-interval '7 days',pg_temp.aid(13),pg_temp.aid(90));
insert into private.attendance_v2_identity_people
values(pg_temp.aid(60),now()-interval '8 days',now()-interval '7 days',pg_temp.aid(13),pg_temp.aid(91));
insert into private.attendance_v2_identity_staff
values(pg_temp.aid(51),pg_temp.aid(5),pg_temp.aid(60),now()-interval '8 days',now()-interval '7 days',pg_temp.aid(13),pg_temp.aid(92));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.aid(n),pg_temp.aid(5),pg_temp.aid(s),pg_temp.aid(o),pg_temp.aid(l),pg_temp.aid(a),pg_temp.aid(e),'approved',
  pg_temp.aday()-7,null,now()-interval '7 days',now()-interval '6 days',pg_temp.aid(13),pg_temp.aid(93)
from (values
  ('employer',5,null::int,null::int,null::int,null::int,null::int),
  ('staff',51,51,null,null,null,null),('account',61,51,null,null,11,null),
  ('employment',71,51,null,null,null,null),('assignment',81,51,1,31,null,71)
) x(k,n,s,o,l,a,e);
select is((select worker_id from private.attendance_v2_actual_source_person_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aid(11),pg_temp.aday(),clock_timestamp())),pg_temp.aid(51),
  'exact canonical assignment works without a payroll contract');
select is((select worker_id from private.attendance_v2_actual_source_person_day(
  pg_temp.aid(2),pg_temp.aid(31),pg_temp.aid(11),pg_temp.aday(),clock_timestamp())),null::uuid,
  'legacy staff UUID cannot rebind its employer in another workspace');
select is((select worker_id from private.attendance_v2_actual_source_person_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aid(11),pg_temp.aday()-8,clock_timestamp())),null::uuid,
  'historical date outside the approved effective period is held');

set local role authenticated;
select pg_temp.aactor(11);
select pg_temp.a_is(pg_temp.a_read()->>'reason','source-selection-unavailable','an exact worker does not create a selected source');
select pg_temp.a_is(pg_temp.a_read()->'v1CareEvidence','null'::jsonb,'unconfigured read does not fall back to visible V1 cases');
select pg_catalog.set_config('fixture_actual_day.report',public.save_report_versioned(
  p_organization_id=>pg_temp.aid(1),p_report_id=>null,p_client_id=>pg_temp.aid(41),p_shift_id=>null,p_segment_id=>null,
  p_start_at=>(pg_temp.aday()+time '09:00') at time zone 'Asia/Tokyo',
  p_end_at=>(pg_temp.aday()+time '10:00') at time zone 'Asia/Tokyo',
  p_status=>'pending',p_values=>'{"note":"Synthetic private body"}',p_expected_version=>0,p_idempotency_key=>pg_temp.aid(101),
  p_session_id=>'fixture-actual-day-11',p_actual_staffs=>pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('staff_id',pg_temp.aid(31))))::text,true);
reset role;
-- The previous native save sets a transaction-local suppression while writing
-- its complete version. Simulate the subsequent independent Web request's
-- reset of that local setting without committing synthetic fixture data.
select pg_catalog.set_config('care_record.skip_version','off',true);
select pg_catalog.set_config('fixture_actual_day.report_id',current_setting('fixture_actual_day.report')::jsonb->>'recordId',true);
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())->'visits','[]'::jsonb,'native pending record is not treated as V1 approved');
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())->>'holdsVisitEvidence','true','pending evidence remains held');

set local role authenticated;
select pg_temp.aactor(13);
select public.transition_reports_authorized(pg_temp.aid(1),array[current_setting('fixture_actual_day.report_id')::uuid],'approve');
select pg_temp.aactor(11);
reset role;
select pg_catalog.set_config('fixture_actual_day.evidence',private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())::text,true);
select is(pg_catalog.jsonb_array_length(current_setting('fixture_actual_day.evidence')::jsonb->'visits'),1,
  'the real native V1 approval, not a fixture status, yields one trace for the exact current assignment');
select is(current_setting('fixture_actual_day.evidence')::jsonb->'visits'->0->>'sourceRevisionId',
  current_setting('fixture_actual_day.report')::jsonb->>'revisionId','the full actual staff snapshot revision is preserved');
select isnt(current_setting('fixture_actual_day.evidence')::jsonb->'visits'->0->>'approvalBearingRevisionId',
  current_setting('fixture_actual_day.report')::jsonb->>'revisionId','the actual status decision has an independent immutable revision');
select ok(not (current_setting('fixture_actual_day.evidence')::jsonb->'visits'->0
  ?| array['clientId','clientName','approvedBy','note','staffIds','personId','confirmedSeconds']),
  'the projection cannot leak recipient, another staff, approver, notes or a formal total');
select ok(not (current_setting('fixture_actual_day.evidence')::jsonb ?| array['workedSeconds','paidSeconds','approval','confirmed']),
  'the V1 trace has no V2 output contract');
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(32),pg_temp.aday(),clock_timestamp())->'visits','[]'::jsonb,
  'same-name V1 worker with no actual assignment is never inferred');

-- The private function executes with the caller's V1 access proof even if
-- the server role invoking the helper can see its underlying rows.
select pg_temp.aactor(12);
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())->'visits','[]'::jsonb,
  'no V1 report permission means no report trace or identifiers');
select pg_temp.aactor(11);
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(2),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())->'visits','[]'::jsonb,'V1 report lookup cannot cross organization');

set local role authenticated;
select pg_temp.aactor(13);
select public.transition_reports_authorized(pg_temp.aid(1),array[current_setting('fixture_actual_day.report_id')::uuid],'remand');
select pg_temp.aactor(11);
reset role;
select is(private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())->'visits','[]'::jsonb,'remand does not replay the previously observed approved visit');
select ok(exists (select 1 from public.record_versions v
  where v.id=(current_setting('fixture_actual_day.evidence')::jsonb->'visits'->0->>'approvalBearingRevisionId')::uuid
    and v.snapshot->>'status'='approved'),'earlier native approval evidence remains immutable');

-- A legitimate approver can also save as approved. That produces one
-- complete V1 snapshot, not independent evidence following that snapshot.
set local role authenticated;
select pg_temp.aactor(13);
select pg_catalog.set_config('fixture_actual_day.one_full_result',public.save_report_versioned(
  p_organization_id=>pg_temp.aid(1),p_report_id=>current_setting('fixture_actual_day.report_id')::uuid,
  p_client_id=>pg_temp.aid(41),p_shift_id=>null,p_segment_id=>null,
  p_start_at=>(pg_temp.aday()+time '09:00') at time zone 'Asia/Tokyo',
  p_end_at=>(pg_temp.aday()+time '10:00') at time zone 'Asia/Tokyo',
  p_status=>'approved',p_values=>'{"note":"Synthetic single save approval"}',
  p_expected_version=>(current_setting('fixture_actual_day.report')::jsonb->>'version')::bigint,
  p_idempotency_key=>pg_temp.aid(102),p_session_id=>'fixture-actual-day-13',
  p_actual_staffs=>pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('staff_id',pg_temp.aid(31))))::text,true);
select pg_temp.aactor(11);
reset role;
select ok(exists(select 1 from public.reports r join public.record_versions v on v.id=r.current_revision_id
  where r.id=current_setting('fixture_actual_day.report_id')::uuid and r.status='approved'
    and v.id=(current_setting('fixture_actual_day.one_full_result')::jsonb->>'revisionId')::uuid
    and v.snapshot->'report'->>'status'='approved' and v.change_reason='update:approved'
    and not exists(select 1 from public.record_versions later where later.resource_id=r.id
      and later.resource_type='report' and later.version_number>v.version_number)),
  'valid native save-as-approved creates only one current full snapshot');
select pg_catalog.set_config('fixture_actual_day.one_full_evidence',private.attendance_v2_read_v1_service_source_day(
  pg_temp.aid(1),pg_temp.aid(31),pg_temp.aday(),clock_timestamp())::text,true);
select is(current_setting('fixture_actual_day.one_full_evidence')::jsonb->'visits','[]'::jsonb,
  'a single native full approved version may not be reused as its own independent review');
select is(current_setting('fixture_actual_day.one_full_evidence')::jsonb->>'holdsVisitEvidence','true',
  'a known V1 record with missing independent evidence is held, not measured zero');
select pg_catalog.set_config('care_record.skip_version','off',true);

update private.attendance_v2_office_controls set mode='emergency-stop' where organization_id=pg_temp.aid(1);
set local role authenticated;
select pg_temp.aactor(11);
select pg_temp.a_is(pg_temp.a_read(),null::jsonb,'stopped workspace cannot use prior mode proof');
reset role;

select * from finish();
rollback;
