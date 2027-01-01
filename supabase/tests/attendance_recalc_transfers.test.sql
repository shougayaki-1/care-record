-- #455: closed Saturday in B after a week in A. Neither office needs a
-- simultaneous assignment. All work, pay and corrections use ordinary RPCs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();
create function pg_temp.k(i int) returns uuid immutable strict language sql as $$
  select ('45520000-0000-4000-a000-'||lpad(i::text,12,'0'))::uuid
$$;
create function pg_temp.actor(i int) returns void language sql as $$
  select set_config('request.jwt.claims',case when i is null then '{}' else
    json_build_object('sub',pg_temp.k(i),'role','authenticated','session_id','transfer-session-'||i)::text end,true)
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
  select pg_temp.k(i),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'transfer-'||i||'@example.invalid','x',now(),now(),now() from generate_series(1,3) i;
insert into public.profiles(id,name) select pg_temp.k(i),'Synthetic '||i from generate_series(1,3) i on conflict do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
  select 'transfer-hash-'||i,'transfer-session-'||i,pg_temp.k(i),now(),now()+interval '1 hour' from generate_series(1,3) i;
insert into public.organizations(id,name) values(pg_temp.k(11),'Synthetic A'),(pg_temp.k(12),'Synthetic B');
insert into public.organization_members(id,organization_id,user_id,role) values
  (pg_temp.k(31),pg_temp.k(11),pg_temp.k(1),'owner'),
  (pg_temp.k(32),pg_temp.k(12),pg_temp.k(2),'member'),
  (pg_temp.k(33),pg_temp.k(12),pg_temp.k(3),'owner');
insert into public.staffs(id,organization_id,name) values
  (pg_temp.k(21),pg_temp.k(11),'同姓同名'),(pg_temp.k(22),pg_temp.k(12),'同姓同名'),
  (pg_temp.k(23),pg_temp.k(12),'同姓同名'),(pg_temp.k(24),pg_temp.k(11),'同姓同名');

-- A second worker of this employer in B is never a recipient of A's changes.
insert into private.attendance_v2_identity_employers values
  (pg_temp.k(80),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),pg_temp.k(90));
insert into private.attendance_v2_identity_people
  select pg_temp.k(i),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),gen_random_uuid()
    from unnest(array[81,91]) i;
insert into private.attendance_v2_identity_staff
  select pg_temp.k(i+1),pg_temp.k(80),pg_temp.k(i),now()-interval '8 days',now()-interval '7 days',pg_temp.k(1),gen_random_uuid()
    from unnest(array[81,91]) i;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select kind,pg_temp.k(id),pg_temp.k(80),pg_temp.k(person),pg_temp.k(org),pg_temp.k(staff),pg_temp.k(contract),
  'approved',lo::date,hi::date,now()-interval '7 days',now()-interval '6 days',pg_temp.k(1),gen_random_uuid()
from (values
  ('employer',80,null::int,null::int,null::int,null::int,'2026-01-01',null),
  ('staff',82,82,null,null,null,'2026-01-01',null),
  ('staff',92,92,null,null,null,'2026-01-01',null),
  ('employment',84,82,null,null,null,'2026-09-07','2026-09-13'),
  ('assignment',85,82,11,21,84,'2026-09-07','2026-09-12'),
  ('assignment',86,82,12,22,84,'2026-09-12','2026-09-13'),
  ('employment',87,82,null,null,null,'2026-10-06','2026-10-07'),
  ('assignment',88,82,12,22,87,'2026-10-06','2026-10-07'),
  ('employment',94,92,null,null,null,'2026-09-12','2026-09-13'),
  ('assignment',95,92,12,23,94,'2026-09-12','2026-09-13')
) x(kind,id,person,org,staff,contract,lo,hi);

create temp view tasks as select t.organization_id,t.worker_id,t.period_start,t.period_until,t.effect,
  p.state,p.generation,p.reason,p.worked_seconds,p.checked_at from private.attendance_v2_recalc_targets t
  join private.attendance_recalc_progress p using(target_id) where t.employer_id is null
  and t.organization_id in (pg_temp.k(11),pg_temp.k(12));
create function pg_temp.affected() returns boolean language sql as $$
  select count(*)=1 and bool_and(worker_id=pg_temp.k(22) and period_until='2026-09-13' and effect='payroll')
    from tasks where organization_id=pg_temp.k(12) and state='queued'
$$;
create function pg_temp.settings(o int,cmd jsonb) returns text language sql as $$
  select public.set_attendance_work_settings(pg_temp.k(o),gen_random_uuid(),
    public.read_attendance_work_settings(pg_temp.k(o))->>'pin',cmd)->>'status'
$$;
create function pg_temp.day(o int,s int,d date) returns jsonb language sql as $$
  select public.read_attendance_work(pg_temp.k(o),d,d+1,false,pg_temp.k(s)::text)#>'{staff,0,days,0}'
$$;
create function pg_temp.work(o int,s int,d date,cmd jsonb) returns jsonb language sql as $$
  select public.record_attendance_event(pg_temp.k(o),pg_temp.k(s),d,gen_random_uuid(),
    pg_temp.day(o,s,d)->>'pin',false,cmd)
$$;
create function pg_temp.review(s int,d date,cmd jsonb) returns text language sql as $$
  select public.review_attendance_internal(pg_temp.k(11),pg_temp.k(s),(r->>'id')::uuid,gen_random_uuid(),
    r->>'pin',cmd)->>'status' from jsonb_array_elements(public.read_attendance_internal(pg_temp.k(11),d,d+1,pg_temp.k(s))) r
$$;
create function pg_temp.seal() returns text language plpgsql as $$
declare p jsonb:=public.read_attendance_work(pg_temp.k(12),'2026-09-12','2026-09-13',false,pg_temp.k(22)::text)#>'{staff,0,period}';
begin
  return public.close_attendance_period(pg_temp.k(12),pg_temp.k(22),'2026-09-12','2026-09-13',p->>'pin',
    gen_random_uuid(),coalesce(p#>>'{history,0,id}',''),'Corrected hours')->>'status';
end $$;
create function pg_temp.reg() returns jsonb language sql as $$
  select r from jsonb_array_elements(public.read_payroll_register(pg_temp.k(12),'2026-09-01')->'rows') r
    where r->>'staffId'=pg_temp.k(22)::text
$$;
grant execute on function pg_temp.k(int),pg_temp.actor(int),pg_temp.settings(int,jsonb),pg_temp.day(int,int,date),
  pg_temp.work(int,int,date,jsonb),pg_temp.review(int,date,jsonb),pg_temp.seal(),pg_temp.reg() to authenticated;

set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.settings(11,'{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
  "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}'),'applied','A work rules');
select is((select count(*) from generate_series(0,3) i where pg_temp.work(11,21,date '2026-09-07'+i,
  '{"verb":"submit","kind":"work","start":32400,"end":61200,"reason":"Training"}')->>'status'='applied'),
  4::bigint,'A Monday to Thursday');
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(21),gen_random_uuid(),
  'Friday','meeting','2026-09-11 09:00+09','2026-09-11 17:00+09',8,'') is not null,'A Friday original');
select is(pg_temp.review(21,'2026-09-11','{"verb":"approve"}'),'applied','A total 40 hours');
select pg_temp.actor(3);
select is(pg_temp.settings(12,'{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
  "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}'),'applied','B work rules');
select is((select count(*) from (values (22,'2026-09-12'),(22,'2026-10-06'),(23,'2026-09-12')) x(s,d)
  where pg_temp.work(12,s,d::date,'{"verb":"submit","kind":"work","start":32400,"end":46800,"reason":"Shift"}')->>'status'='applied'),
  3::bigint,'B Saturday, a later month and an unrelated employee');
select is(pg_temp.seal(),'applied','B seals only Saturday');
select is((select count(*) from (values (22,'2026-09-12'),(22,'2026-10-06'),(23,'2026-09-12')) x(s,d)
  where public.save_payroll_terms(pg_temp.k(12),pg_temp.k(s),null,null,d::date,d::date+1,
    '{"source":"internal","closingDay":12,"shortMonth":"last","unit":"hour","baseYen":"1600",
      "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
      "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}',
    null,gen_random_uuid())->>'status'='recorded'),3::bigint,'all three actual pay periods enrolled through terms');
select set_config('test.grant',public.set_attendance_permissions(pg_temp.k(12),pg_temp.k(32),0,
  jsonb_build_array(jsonb_build_object('permission','payroll_read','scope','staff','targetId',pg_temp.k(22))))::text,true);
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'failed','0','initial worker runs');
select is((select count(*) from tasks where organization_id=pg_temp.k(12) and effect='payroll'),3::bigint,
  'three candidate windows monitored');
create temp table baseline as select * from tasks where organization_id=pg_temp.k(12)
  and not (effect='payroll' and worker_id=pg_temp.k(22) and period_until='2026-09-13');
set local role authenticated;
select pg_temp.actor(2);
select is(pg_temp.reg()->>'calculated','8000','payroll reader sees four weekly excess hours');
select ok((select item->>'queue'='current' and item->>'state'='candidate' and item->'pin'='null'
  and item->'canManage'='false' from (select pg_temp.reg() item) q),'read-only amount with no approval token');
select is(jsonb_array_length(public.read_payroll_register(pg_temp.k(12),'2026-09-01')->'rows'),1,
  'no peers in a scoped payroll register');
select pg_temp.actor(1);
select is(pg_temp.review(21,'2026-09-11','{"verb":"remand","reason":"Earlier finish"}'),'applied','A returns original');
reset role;
select ok(pg_temp.affected(),'even with no assignment overlap only B Saturday payroll was invalidated');
set local role authenticated;
select pg_temp.actor(2);
select is(pg_temp.reg()->>'calculated',null::text,'previous pay hidden during correction');
select pg_temp.actor(1);
select is(pg_temp.review(21,'2026-09-11','{"verb":"resubmit","reason":"Corrected end","startAt":"2026-09-11T09:00:00+09:00",
  "endAt":"2026-09-11T16:00:00+09:00","hours":7}'),'applied','correct Friday end');
select is(pg_temp.review(21,'2026-09-11','{"verb":"approve"}'),'applied','approved A week now 39 hours');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'held','1','only affected payroll awaits correct seal');
set local role authenticated;
select pg_temp.actor(3);
select is(pg_temp.reg()->>'reason','attendance','register shows stale attendance, not the previous amount');
select is(pg_temp.seal(),'applied','B seals corrected week');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'changed','1','one replacement candidate');
set local role authenticated;
select pg_temp.actor(2);
select is(pg_temp.reg()->>'calculated','7600','three excess hours after ordinary A correction');
select pg_temp.actor(1);
select is(pg_temp.settings(11,jsonb_build_object('kind','holiday','staffId',pg_temp.k(21),
  'effectiveFrom','2026-09-11','statutory',true,'reason','Calendar correction')),'applied','individual Friday holiday');
reset role;
select ok(pg_temp.affected(),'only the same weekly dependency follows an individual statutory holiday change');
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'held','1','recheck the one stale premium');
set local role authenticated;
select pg_temp.actor(3);
select is(pg_temp.seal(),'applied','B seals after holiday change');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'changed','1','one new candidate after holiday correction');
set local role authenticated;
select pg_temp.actor(2);
select is(pg_temp.reg()->>'calculated','6400','statutory holiday hours in A are outside weekly excess');
reset role;
select pg_temp.actor(null);

-- Withdrawing the previous assignment must not strand a current candidate
-- because the old link is no longer returned by the live identity reader.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,
  approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  'approved',effective_from,'2026-09-11',now(),now(),approved_by,gen_random_uuid(),version
from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(85);
select ok(pg_temp.affected(),'old Friday interval survives a narrower assignment');
select is(private.attendance_v2_period_tick(20)->>'failed','0','replacement processed');
select is(private.recalc_status(pg_temp.k(11),pg_temp.k(21),'2026-09-11','2026-09-12','time')->>'state',
  'excluded','previously covered day re-read after withdrawing the assignment');
select is(private.recalc_status(pg_temp.k(12),pg_temp.k(22),'2026-08-13','2026-09-13','payroll')->>'state',
  'held','old Saturday candidate cannot be reused');
select ok(not exists(select * from baseline except select * from tasks),'other B worker, later B period and B days unchanged');

-- An incident or a later employment correction changes the inputs even
-- without a new time record. Do not cross over to an unrelated worker.
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,impact_until,
  state,registered_at,approved_at,approved_by,approval_basis_id)
values(pg_temp.k(96),pg_temp.k(80),pg_temp.k(82),'2026-09-08','2026-09-09','blocked',now(),now(),pg_temp.k(1),gen_random_uuid());
select ok(pg_temp.affected(),'quarantined Tuesday affects the matching Saturday');
select is(private.attendance_v2_period_tick(20)->>'failed','0','identity hold is not a failure');
select is((select state from tasks where worker_id=pg_temp.k(21) and period_start='2026-09-08'),
  'excluded','suspended day excluded');
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,impact_until,
  state,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select incident_id,employer_id,staff_id,impact_from,impact_until,'cleared',now(),now(),approved_by,gen_random_uuid(),version
  from private.attendance_v2_identity_incidents where incident_id=pg_temp.k(96);
select ok(pg_temp.affected(),'clearing the precise incident retries Saturday without editing an original');
select is(private.attendance_v2_period_tick(20)->>'failed','0','clearing completed');
select is((select state from tasks where worker_id=pg_temp.k(21) and period_start='2026-09-08'),
  'current','prior Tuesday re-entered without a new original');

-- An office calendar change outside the source assignment must not reach B.
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.settings(11,jsonb_build_object('kind','holiday',
  'effectiveFrom','2026-09-11','statutory',false,'reason','Outside assignment')),'applied','edit outside A assignment');
reset role;
select pg_temp.actor(null);
select ok(not exists(select from tasks where organization_id=pg_temp.k(12) and state='queued'),
  'withdrawn assignment is not available for new A changes');
select is(private.attendance_v2_period_tick(20)->>'failed','0','drain local calendar edit');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,'approved','2026-09-08',effective_until,now(),now(),approved_by,gen_random_uuid(),version
  from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(84);
select ok(pg_temp.affected(),'employment correction affects the matching pay period');
select is(private.attendance_v2_period_tick(20)->>'failed','0','employment correction handled');
select is((select state from tasks where worker_id=pg_temp.k(21) and period_start='2026-09-07'),
  'excluded','Monday no longer employed');
select ok(not exists(select * from baseline except select * from tasks),
  'unchanged employee days and October period stay outside September identity changes');

-- Friday's original ends at the transfer boundary. Saturday is marked
-- as an actual continuation in B, without disclosing A's source to B.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select kind,pg_temp.k(id),pg_temp.k(80),pg_temp.k(82),pg_temp.k(org),pg_temp.k(staff),pg_temp.k(contract),
  'approved',lo::date,hi::date,now()-interval '7 days',now()-interval '6 days',pg_temp.k(1),gen_random_uuid()
from (values
  ('employment',97,null::int,null::int,null::int,'2026-11-06','2026-11-08'),
  ('assignment',98,11,21,97,'2026-11-06','2026-11-07'),
  ('assignment',99,12,22,97,'2026-11-07','2026-11-08')
) x(kind,id,org,staff,contract,lo,hi);
set local role authenticated;
select pg_temp.actor(1);
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(21),gen_random_uuid(),
  'A evening','meeting','2026-11-06 20:00+09','2026-11-07 00:00+09',4,'') is not null,'A original up to transfer');
select pg_temp.actor(3);
select set_config('test.pending',pg_temp.work(12,22,'2026-11-07','{"verb":"submit","kind":"work","start":0,"end":21600,
  "reason":"Night duty","continueAtMidnight":true}')::text,true);
select is(current_setting('test.pending')::jsonb->>'status','applied','B can identify a continuation before A approval');
reset role;
select pg_temp.actor(null);
select ok((select cross_midnight and continuity_pin is null from private.attendance_work_events
  where event_id=(current_setting('test.pending')::jsonb->>'id')::uuid),'pending continuity does not invent a proof');
select is(private.attendance_v2_period_tick(20)->>'failed','0','worker checked the pending preceding shift');
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.review(21,'2026-11-06','{"verb":"approve"}'),'applied','last A hours approved');
reset role;
select ok((select state='queued' from tasks where worker_id=pg_temp.k(22) and period_start='2026-11-07' and effect='time'),
  'A approval marks B even when the earlier continuity proof was absent');
set local role authenticated;
select pg_temp.actor(3);
select is(pg_temp.work(12,22,'2026-11-07',jsonb_build_object('verb','cancel','eventId',
  current_setting('test.pending')::jsonb->>'id','reason','Confirm the new basis'))->>'status','applied','retire unverified basis');
select set_config('test.cross',pg_temp.work(12,22,'2026-11-07','{"verb":"submit","kind":"work","start":0,"end":21600,
  "reason":"Night duty","continueAtMidnight":true}')::text,true);
select is(current_setting('test.cross')::jsonb->>'status','applied','B explicitly confirms extension across transfer');
select is((select public.close_attendance_period(pg_temp.k(12),pg_temp.k(22),'2026-11-07','2026-11-08',
  p->>'pin',gen_random_uuid())->>'status' from (select public.read_attendance_work(pg_temp.k(12),
    '2026-11-07','2026-11-08',false,pg_temp.k(22)::text)#>'{staff,0,period}' p) x),
  'applied','B closes the six hours in B only');
select is(public.save_payroll_terms(pg_temp.k(12),pg_temp.k(22),null,null,'2026-11-07','2026-11-08',
  '{"source":"internal","closingDay":12,"shortMonth":"last","unit":"hour","baseYen":"1600",
    "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
    "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}',
  null,gen_random_uuid())->>'status','recorded','B enrolls only the actual day');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'failed','0','initial linked night duty recalculated');
set local role authenticated;
select pg_temp.actor(2);
select is(public.read_payroll_register(pg_temp.k(12),'2026-11-01')#>>'{rows,0,calculated}','12400',
  'B has six base hours, five night hours and two daily excess hours');
select pg_temp.actor(3);
select is(public.read_attendance_recalculation(pg_temp.k(12),pg_temp.k(22),'2026-11-07','time')#>>'{periods,0,workedSeconds}',
  '21600','day recalculation exposes B six hours only, not the ten-hour combined duty');
select ok((select item->'workedSeconds'='null' and
  (item-array['start','end','workedSeconds','checkedAt','state','reason'])='{}' from
  (select public.read_attendance_recalculation(pg_temp.k(12),pg_temp.k(22),'2026-11-07','payroll')#>'{periods,0}' item) q),
  'payroll progress has no worked hours, gross, payee data or proof');
reset role;
select pg_temp.actor(null);

-- A transfer must also retain an active approved worker and employer
-- on both dates. Expiry invalidates the original pin; restoration alone
-- does not create a second candidate for the same calculation.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,'approved',effective_from,'2026-11-07',now(),now(),approved_by,gen_random_uuid(),version
  from private.attendance_v2_identity_revisions where kind='staff' and entity_id=pg_temp.k(82);
select ok((select count(*)=2 and count(distinct effect)=2 and bool_and(worker_id=pg_temp.k(22)
  and period_until in ('2026-11-08','2026-11-13')) from tasks where state='queued'),
  'only transferred work and its period require this two-day identity proof');
select is(private.attendance_v2_period_tick(20)->>'held','2','identity no longer valid on the second date');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,'approved',effective_from,null,now(),now(),approved_by,gen_random_uuid(),version
  from private.attendance_v2_identity_revisions where kind='staff' and entity_id=pg_temp.k(82) and effective_until='2026-11-07';
select is(private.attendance_v2_period_tick(20)->>'processed','2','verified worker restored on both dates');
select ok((select count(*)=2 and bool_and(state='current') from tasks where organization_id=pg_temp.k(12)
  and worker_id=pg_temp.k(22) and period_until in ('2026-11-08','2026-11-13')),'old proof valid after exact restoration');
select is((select count(*) from private.payroll_candidates where organization_id=pg_temp.k(12) and staff_id=pg_temp.k(22)
  and period_end='2026-11-13'),1::bigint,'no duplicate reissuance on recovery');
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.settings(11,jsonb_build_object('kind','holiday','staffId',pg_temp.k(21),
  'effectiveFrom','2026-11-06','statutory',false,'reason','Calendar confirmation')),'applied','confirm A calendar');
reset role;
select ok((select count(*)=1 and bool_and(effect='payroll' and period_until='2026-11-13') from tasks
  where organization_id=pg_temp.k(12) and state='queued'),'a calendar change does not alter the midnight source proof');
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.review(21,'2026-11-06','{"verb":"remand","reason":"Earlier start"}'),'applied','A withdraws prior duty');
reset role;
select pg_temp.actor(null);
select ok((select count(*)=2 and count(distinct effect)=2 and bool_and(worker_id=pg_temp.k(22)
  and period_until in ('2026-11-08','2026-11-13')) from tasks where organization_id=pg_temp.k(12) and state='queued'),
  'only the B extension day and its payroll window are marked');
select is(private.attendance_v2_period_tick(20)->>'failed','0','linked holds are not processing failures');
set local role authenticated;
select pg_temp.actor(3);
select is(public.read_attendance_recalculation(pg_temp.k(12),pg_temp.k(22),'2026-11-07','time')#>>'{periods,0,reason}',
  'continuation','B sees linkage to a changed original and no A detail');
select is(public.read_attendance_recalculation(pg_temp.k(12),pg_temp.k(22),'2026-11-07','payroll')#>>'{periods,0,state}',
  'held','B can no longer use the old candidate');
reset role;
select pg_temp.actor(null);
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,
  approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  'revoked',effective_from,effective_until,now(),now(),approved_by,gen_random_uuid(),version
from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(98);
select ok((select count(*)=2 and count(distinct effect)=2 and bool_and(worker_id=pg_temp.k(22)
  and period_until in ('2026-11-08','2026-11-13')) from tasks where organization_id=pg_temp.k(12) and state='queued'),
  'lost assignment still marks the exact B extension and payroll from the old scope');
select is(private.attendance_v2_period_tick(20)->>'failed','0','withdrawn assignment handled');
set local role authenticated;
select pg_temp.actor(3);
select is(pg_temp.work(12,22,'2026-11-07',jsonb_build_object('verb','cancel','eventId',
  current_setting('test.cross')::jsonb->>'id','reason','Link no longer valid'))->>'status','applied','cancel stale extension');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'failed','0','cancelled extension handled');
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,
  approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,organization_id,legacy_staff_id,employment_contract_id,
  'approved',effective_from,effective_until,now(),now(),approved_by,gen_random_uuid(),version
from private.attendance_v2_identity_revisions where entity_id=pg_temp.k(98) and state='revoked';
select ok(not exists(select from tasks where organization_id=pg_temp.k(12) and effect='time' and state='queued'),
  'a cancelled continuation cannot create a new B day dependency');
select is(private.attendance_v2_period_tick(20)->>'failed','0','restored assignment handled');

-- At exactly midnight there is no actual primary interval on the second
-- date. Only an explicit continuation there can require re-evaluation.
set local role authenticated;
select pg_temp.actor(1);
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(24),gen_random_uuid(),
  'Evening','meeting','2026-07-03 20:00+09','2026-07-04 00:00+09',4,'') is not null,'primary ends at midnight');
select is(pg_temp.review(24,'2026-07-03','{"verb":"approve"}'),'applied','approve evening');
select is(pg_temp.work(11,24,'2026-07-04',jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
  'reason','One duty','continuityPin',pg_temp.day(11,24,'2026-07-04')->>'previousDutyPin'))->>'status',
  'applied','explicitly link second date to primary');
select ok(public.save_internal_work_idempotent(pg_temp.k(11),pg_temp.k(24),gen_random_uuid(),
  'Separate','meeting','2026-07-10 20:00+09','2026-07-11 00:00+09',4,'') is not null,'another evening');
select is(pg_temp.review(24,'2026-07-10','{"verb":"approve"}'),'applied','approve other evening');
select is(pg_temp.work(11,24,'2026-07-11','{"verb":"submit","kind":"work","start":0,"end":21600,
  "reason":"Independent","separateDuty":true}')->>'status','applied','explicitly separate second duty');
select set_config('test.manual',pg_temp.work(11,24,'2026-07-17','{"verb":"submit","kind":"work","start":72000,
  "end":86400,"reason":"evening"}')->>'id',true);
select is(pg_temp.work(11,24,'2026-07-18',jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
  'reason','One duty','continuityId',current_setting('test.manual')))->>'status','applied','explicitly link two supplements');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'failed','0','evenings and tails processed');
select ok((select count(*)=3 and bool_and(state='current' and worked_seconds=21600) from tasks
  where worker_id=pg_temp.k(24) and period_start in ('2026-07-04','2026-07-11','2026-07-18')),
  'all three next-day results initially current');
create temp table independent as select * from tasks where worker_id=pg_temp.k(24) and period_start='2026-07-11';
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.review(24,'2026-07-03','{"verb":"remand","reason":"Correct start"}'),'applied','return linked original');
select is(pg_temp.review(24,'2026-07-10','{"verb":"remand","reason":"Correct start"}'),'applied','return independent original');
select is(pg_temp.work(11,24,'2026-07-17',jsonb_build_object('verb','cancel','eventId',current_setting('test.manual'),
  'reason','Incorrect evening'))->>'status','applied','cancel the earlier supplement');
reset role;
select pg_temp.actor(null);
select ok((select count(*)=2 and bool_and(state='queued' and worked_seconds is null) from tasks
  where worker_id=pg_temp.k(24) and period_start in ('2026-07-04','2026-07-18')),
  'withdrawn primary and manual antecedents invalidate the two explicit continuations');
select is(private.attendance_v2_period_tick(20)->>'failed','0','no operational failure on a stale continuation');
select ok(not exists(select * from independent except select * from tasks),'independent midnight start is unchanged');
set local role authenticated;
select pg_temp.actor(1);
select is((select count(*) from (values (date '2026-07-04'),(date '2026-07-18')) d(work_date)
  where public.read_attendance_recalculation(pg_temp.k(11),pg_temp.k(24),d.work_date,'time')#>>'{periods,0,reason}'='continuation'),
  2::bigint,'both linked days now display the need to re-check continuity');
reset role;
select pg_temp.actor(null);
select is(private.attendance_v2_period_tick(20)->>'processed','0','no continuous recalculation');
select ok(not exists(select from public.notifications where event_type='attendance.recalculation_failed'),
  'no failure alerts on legitimate holds');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) a
  where has_table_privilege(a,'private.recalc_work_links','SELECT')
    or has_table_privilege(a,'private.recalc_transferred_duties','SELECT')),'no direct access to the relationship views');

select * from finish();
rollback;
