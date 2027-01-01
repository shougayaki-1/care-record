-- #572: rollback-only installed RPC/ledger regression. This fixture
-- deliberately does not fabricate independent grant approvals. It proves
-- authenticated-role denial with existing foreign data and native head
-- isolation, not a new full Web/Auth/independent-approval acceptance.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(26);

create function pg_temp.k(i int) returns uuid language sql immutable as $$
  select ('57210000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.test_day() returns date language sql stable as $$
  select (now() at time zone 'Asia/Tokyo')::date - 2
$$;
create function pg_temp.actor(i int) returns void language sql volatile as $$
  select set_config('request.jwt.claims', jsonb_build_object(
    'sub',pg_temp.k(i),'role','authenticated','session_id','fixture-572-'||i)::text,true)
$$;
-- Each worker belongs to exactly one existing, distinct synthetic tenant.
insert into auth.users(id,aud,role,created_at,updated_at)
select pg_temp.k(i),'authenticated','authenticated',now(),now() from generate_series(11,12) i;
insert into public.organizations(id,name)
values(pg_temp.k(1),'Synthetic external-work A'),(pg_temp.k(2),'Synthetic external-work B');
insert into public.organization_members(organization_id,user_id,role)
values(pg_temp.k(1),pg_temp.k(11),'member'),(pg_temp.k(2),pg_temp.k(12),'member');
insert into public.profiles(id,name,last_organization_id)
values(pg_temp.k(11),'Synthetic worker A',pg_temp.k(1)),(pg_temp.k(12),'Synthetic worker B',pg_temp.k(2))
on conflict(id) do update set last_organization_id=excluded.last_organization_id;
insert into public.staffs(id,organization_id,user_id,name)
values(pg_temp.k(31),pg_temp.k(1),pg_temp.k(11),'Synthetic worker A'),
      (pg_temp.k(32),pg_temp.k(2),pg_temp.k(12),'Synthetic worker B');
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
select pg_temp.k(i)::text,'fixture-572-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(11,12) i;

-- Create pre-existing, distinct ledger scopes. Seeded rows are not claims of
-- genuine approvals; genuine positive workflows already have separate evidence.
-- Keep a neighboring day and a second employer's same date distinguishable.
insert into private.attendance_v2_external_work_declarations(
 declaration_id,request_id,organization_id,employer_id,office_id,worker_id,
 subject_person_id,actor_id,work_date,mode_version,assignment_version,employment_version,
 evidence_pins,submit_grant_version,declaration_kind,intervals,revision_reason,recorded_at)
select pg_temp.k(i),pg_temp.k(i+100),pg_temp.k(o),pg_temp.k(o+20),pg_temp.k(o+40),
 pg_temp.k(o+60),pg_temp.k(o+80),pg_temp.k(o+10),pg_temp.test_day()+day_offset,
 1,1,1,'{}'::jsonb,1,'no-external-work','[]','initial',now()
from (values(101,1,0),(102,1,-1),(103,2,0)) as x(i,o,day_offset);
insert into private.attendance_v2_external_work_reviews(
 declaration_id,review_id,request_id,organization_id,actor_id,reviewer_person_id,
 confirm_grant_version,evidence_pins,outcome,recorded_at)
select pg_temp.k(i),pg_temp.k(i+200),pg_temp.k(i+300),pg_temp.k(o),
 pg_temp.k(90+o),pg_temp.k(95+o),2,'{}'::jsonb,'confirmed',now()
from (values(101,1),(102,1),(103,2)) x(i,o);

create function pg_temp.scope(o int) returns jsonb language sql immutable as $$
  select jsonb_build_object('organization',pg_temp.k(o),'employer',pg_temp.k(o+20),
    'office',pg_temp.k(o+40),'worker',pg_temp.k(o+60),'person',pg_temp.k(o+80),
    'mode',1,'assignment',1,'employment',1,'personPins','{}'::jsonb)
$$;
create function pg_temp.head_view(o int, d date) returns jsonb language sql stable as $$
  select private.attendance_v2_external_work_view(private.attendance_v2_external_work_head(pg_temp.scope(o),d))
$$;

select pg_temp.actor(11);
select ok(private.attendance_v2_manual_initial_session_at(clock_timestamp()),
  'A has a live persisted session, not a missing-session denial');
select pg_temp.actor(12);
select ok(private.attendance_v2_manual_initial_session_at(clock_timestamp()),
  'B has a live persisted session, not a missing-session denial');
select is(pg_temp.head_view(1,pg_temp.test_day())->>'id',pg_temp.k(101)::text,
  'existing target day has its own confirmed head');
select is(pg_temp.head_view(2,pg_temp.test_day())->>'id',pg_temp.k(103)::text,
  'existing second tenant has an independent same-date head');
select is(pg_temp.head_view(1,pg_temp.test_day()-1)->>'id',pg_temp.k(102)::text,
  'existing adjacent day has an independent head');

create temp table external_scope_before as
select
  (select jsonb_agg(to_jsonb(d) order by revision) from private.attendance_v2_external_work_declarations d
    where organization_id in (pg_temp.k(1),pg_temp.k(2))) as declarations,
  (select jsonb_agg(to_jsonb(r) order by declaration_id) from private.attendance_v2_external_work_reviews r
    where organization_id in (pg_temp.k(1),pg_temp.k(2))) as reviews,
  (select count(*) from public.audit_events where organization_id in (pg_temp.k(1),pg_temp.k(2))) as audit_count,
  pg_temp.head_view(2,pg_temp.test_day()) as other_head,
  pg_temp.head_view(1,pg_temp.test_day()-1) as adjacent_head,
  pg_temp.head_view(1,pg_temp.test_day()) as original_head;

-- Exercise the installed public entry points under the authenticated role.
-- Supplied IDs are real foreign fixture rows, and unknown-org results are
-- compared against the same fixed denial. No actual grant is fabricated.
grant execute on function pg_temp.k(int),pg_temp.test_day(),pg_temp.actor(int) to authenticated;
set local role authenticated;
select pg_temp.actor(11);
select is(public.read_attendance_v2_external_work_navigation(pg_temp.k(2)),
  '{"status":"denied"}'::jsonb,'A cannot discover B navigation');
select is(public.read_attendance_v2_external_work_navigation(pg_temp.k(2)),
  public.read_attendance_v2_external_work_navigation(pg_temp.k(3)),
  'foreign and nonexistent navigation responses are identical');
select is(public.read_attendance_v2_external_work_own_day(pg_temp.k(2),pg_temp.test_day()),
  '{"status":"denied"}'::jsonb,'A cannot read B own-day');
select is(public.read_attendance_v2_external_work_own_day(pg_temp.k(2),pg_temp.test_day()),
  public.read_attendance_v2_external_work_own_day(pg_temp.k(3),pg_temp.test_day()),
  'foreign and nonexistent own-day responses are identical');
select is(public.read_attendance_v2_external_work_review_day(pg_temp.k(2),pg_temp.test_day()),
  '{"status":"denied"}'::jsonb,'A cannot enumerate B reviewer queue');
select is(public.read_attendance_v2_external_work_review_day(pg_temp.k(2),pg_temp.test_day()),
  public.read_attendance_v2_external_work_review_day(pg_temp.k(3),pg_temp.test_day()),
  'foreign and nonexistent review-day responses are identical');
select is(public.submit_attendance_v2_external_work_day(pg_temp.k(2),pg_temp.test_day(),
  1,2,1,pg_temp.k(103),pg_temp.k(501),'intervals',
  '[{"startSecond":36000,"endSecond":39600,"contractOrder":"earlier","scheduledStatus":"scheduled"}]'::jsonb,'time'),
  '{"status":"denied"}'::jsonb,'A cannot revise known foreign declaration');
select is(public.review_attendance_v2_external_work_day(pg_temp.k(2),pg_temp.test_day(),
  2,1,pg_temp.k(103),pg_temp.k(502),'confirmed',null),
  '{"status":"denied"}'::jsonb,'A cannot confirm known foreign declaration');
select is(public.review_attendance_v2_external_work_day(pg_temp.k(1),pg_temp.test_day(),
  2,1,pg_temp.k(103),pg_temp.k(503),'returned','source-unclear'),
  '{"status":"denied"}'::jsonb,'A cannot smuggle B declaration ID using A org');
select pg_temp.actor(12);
select is(public.read_attendance_v2_external_work_own_day(pg_temp.k(1),pg_temp.test_day()),
  '{"status":"denied"}'::jsonb,'reverse direction cannot read A own-day');
select is(public.read_attendance_v2_external_work_review_day(pg_temp.k(1),pg_temp.test_day()),
  '{"status":"denied"}'::jsonb,'reverse direction cannot enumerate A reviewer queue');
select is(public.submit_attendance_v2_external_work_day(pg_temp.k(1),pg_temp.test_day(),
  1,2,1,pg_temp.k(101),pg_temp.k(504),'no-external-work','[]','coverage'),
  '{"status":"denied"}'::jsonb,'reverse direction cannot revise A known head');
select is(public.review_attendance_v2_external_work_day(pg_temp.k(1),pg_temp.test_day(),
  2,1,pg_temp.k(101),pg_temp.k(505),'confirmed',null),
  '{"status":"denied"}'::jsonb,'reverse direction cannot confirm A known head');
reset role;

select ok((select declarations=(select jsonb_agg(to_jsonb(d) order by revision)
  from private.attendance_v2_external_work_declarations d where organization_id in(pg_temp.k(1),pg_temp.k(2)))
  and reviews=(select jsonb_agg(to_jsonb(r) order by declaration_id)
  from private.attendance_v2_external_work_reviews r where organization_id in(pg_temp.k(1),pg_temp.k(2)))
  and audit_count=(select count(*) from public.audit_events where organization_id in(pg_temp.k(1),pg_temp.k(2)))
  from external_scope_before),'all denied requests leave both ledgers and audit count unchanged');

-- Native head/projector isolation with a seeded successor, NOT an RPC
-- acceptance of a correction. The preceding genuine positive workflow
-- evidence covers submission/review; this test isolates lookup dimensions.
insert into private.attendance_v2_external_work_declarations(
 declaration_id,request_id,organization_id,employer_id,office_id,worker_id,
 subject_person_id,actor_id,work_date,mode_version,assignment_version,employment_version,
 evidence_pins,submit_grant_version,previous_id,declaration_kind,intervals,revision_reason,recorded_at)
select pg_temp.k(104),pg_temp.k(204),d.organization_id,d.employer_id,d.office_id,d.worker_id,
 d.subject_person_id,d.actor_id,d.work_date,d.mode_version,d.assignment_version,d.employment_version,
 d.evidence_pins,d.submit_grant_version,d.declaration_id,'intervals',
 '[{"startSecond":36000,"endSecond":39600,"contractOrder":"earlier","scheduledStatus":"scheduled"}]'::jsonb,'time',now()
from private.attendance_v2_external_work_declarations d where declaration_id=pg_temp.k(101);

select is(pg_temp.head_view(1,pg_temp.test_day())->>'id',pg_temp.k(104)::text,
  'only the exact subject and date head advances');
select is(pg_temp.head_view(1,pg_temp.test_day())->>'status','pending',
  'old confirmed result cannot mark the new head as confirmed');
select is(pg_temp.head_view(1,pg_temp.test_day())->'intervals',
  '[{"startSecond":36000,"endSecond":39600,"contractOrder":"earlier","scheduledStatus":"scheduled"}]'::jsonb,
  'new pending interval is retained rather than inferred empty');
select is(pg_temp.head_view(2,pg_temp.test_day()),(select other_head from external_scope_before),
  'other tenant and worker head stays byte-equivalent');
select is(pg_temp.head_view(1,pg_temp.test_day()-1),(select adjacent_head from external_scope_before),
  'unaffected adjacent date head stays byte-equivalent');
select is(private.attendance_v2_external_work_view(d),(select original_head from external_scope_before),
  'old confirmed projection stays byte-equivalent')
from private.attendance_v2_external_work_declarations d where declaration_id=pg_temp.k(101);
select pg_temp.actor(11);
select is(private.read_attendance_v2_external_work_confirmed_day(pg_temp.k(1),pg_temp.test_day(),1,1),null::jsonb,
  'provider cannot use a guessed grant after a revision');

select * from finish();
rollback;
