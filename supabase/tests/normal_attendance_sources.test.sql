-- #288. Disposable synthetic members, native records and authenticated RPCs.
-- No payroll contract, proprietary mode, workflow case or direct seal insert.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('28800000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.w(n),'role','authenticated',
    'session_id','issue288-session-'||n)::text,true)
$$;
INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'issue288-' || n || '@example.invalid', 'x', now(), now(), now() FROM generate_series(1,4) n;
INSERT INTO public.profiles (id, name)
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, 'Synthetic actor ' || n FROM generate_series(1,4) n ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations (id, name) VALUES
 ('28800000-0000-4000-8000-000000000011', 'Synthetic org A'),
 ('28800000-0000-4000-8000-000000000012', 'Synthetic org B');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000001', 'owner'),
 ('28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000001', 'owner'),
 ('28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000004', 'owner'),
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000002', 'owner'),
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', 'member');
INSERT INTO public.staffs (id, organization_id, user_id, name) VALUES
 ('28800000-0000-4000-8000-000000000021', '28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000001', 'Synthetic staff'),
 ('28800000-0000-4000-8000-000000000022', '28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000001', 'Synthetic staff B'),
 ('28800000-0000-4000-8000-000000000023', '28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', 'Synthetic staff');
INSERT INTO public.organization_roles (id, organization_id, name, permissions) VALUES
 ('28800000-0000-4000-8000-000000000031', '28800000-0000-4000-8000-000000000011', 'Create own only', '{"internalWork":{"create":"assigned","view":"none"}}');
INSERT INTO public.organization_member_roles (organization_id, user_id, role_id) VALUES
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000003', '28800000-0000-4000-8000-000000000031');
INSERT INTO public.user_session_activity (session_hash, auth_session_id, user_id, last_activity, absolute_expires_at)
SELECT 'issue288-hash-' || n, 'issue288-session-' || n, ('28800000-0000-4000-8000-00000000000' || n)::uuid, now(), now() + interval '1 hour' FROM generate_series(1,4) n;


insert into public.clients(id,organization_id,name) values(pg_temp.w(30),pg_temp.w(11),'Synthetic client');
insert into public.staffs(id,organization_id,name) values(pg_temp.w(24),pg_temp.w(11),'No user');
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
 (pg_temp.w(40),pg_temp.w(11),pg_temp.w(30),'2026-10-19 09:00+09','2026-10-19 17:00+09');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.w(40),pg_temp.w(21));
select set_config('work.member',(select id::text from public.organization_members where user_id=pg_temp.w(3)),true);

create function pg_temp.day(d date,s int default 21,own boolean default false) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(11),d,d+1,own,pg_temp.w(s)::text)#>'{staff,0,days,0}'
$$;
create function pg_temp.event(d date,cmd jsonb,s int default 21,own boolean default false) returns jsonb language sql as $$
 select public.record_attendance_event(pg_temp.w(11),pg_temp.w(s),d,gen_random_uuid(),
    pg_temp.day(d,s,own)->>'pin',own,cmd)
$$;
create function pg_temp.add_time(d date,lo int,hi int,s int default 21,own boolean default false) returns jsonb language sql as $$
 select pg_temp.event(d,jsonb_build_object('verb','submit','kind','work','reason','Documented work',
    'start',lo,'end',hi),s,own)
$$;
create function pg_temp.off_day(d date,s int default 21) returns jsonb language sql as $$
 select pg_temp.event(d,'{"verb":"submit","kind":"nonwork"}',s)
$$;
create function pg_temp.settings(cmd jsonb) returns jsonb language sql as $$
 select public.set_attendance_work_settings(pg_temp.w(11),gen_random_uuid(),
    public.read_attendance_work_settings(pg_temp.w(11))->>'pin',cmd)
$$;
create function pg_temp.seal(a date,b date,s int default 21,note text default '') returns jsonb language plpgsql as $$
declare v jsonb:=public.read_attendance_work(pg_temp.w(11),a,b,false,pg_temp.w(s)::text)#>'{staff,0,period}';
begin
 return public.close_attendance_period(pg_temp.w(11),pg_temp.w(s),a,b,v->>'pin',gen_random_uuid(),
   coalesce(v#>>'{history,0,id}',''),note);
end $$;
create function pg_temp.submit_internal(a timestamptz,b timestamptz,h numeric,s int default 21) returns text language sql as $$
 select public.save_internal_work_idempotent(pg_temp.w(11),pg_temp.w(s),gen_random_uuid(),
   'Private training title','meeting',a,b,h,'Private narrative')->>'id'
$$;
create function pg_temp.review_internal(d date,rec text,cmd jsonb,s int default 21) returns jsonb language sql as $$
 select public.review_attendance_internal(pg_temp.w(11),pg_temp.w(s),rec::uuid,gen_random_uuid(),
    (select r->>'pin' from jsonb_array_elements(public.read_attendance_internal(pg_temp.w(11),d,d+1,pg_temp.w(s))) r
     where r->>'id'=rec),cmd)
$$;
create function pg_temp.visit(d date,s int default 21,r uuid default null,v bigint default 0)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
 result:=public.save_report_versioned(p_organization_id=>pg_temp.w(11),p_report_id=>r,p_client_id=>pg_temp.w(30),
   p_shift_id=>null,p_segment_id=>null,p_start_at=>(d+time '10:00') at time zone 'Asia/Tokyo',
   p_end_at=>(d+time '11:30') at time zone 'Asia/Tokyo',p_status=>'pending',p_values=>'{"note":"Private care note"}',
   p_expected_version=>v,p_idempotency_key=>gen_random_uuid(),p_session_id=>'issue288-session-1',
   p_actual_staffs=>jsonb_build_array(jsonb_build_object('staff_id',pg_temp.w(s))));
 -- Simulate the separate approval request after the complete save.
 perform set_config('care_record.skip_version','off',true);
 return result;
end $$;

grant execute on function pg_temp.w(int),pg_temp.login(int),pg_temp.day(date,int,boolean),
  pg_temp.event(date,jsonb,int,boolean),pg_temp.add_time(date,int,int,int,boolean),pg_temp.off_day(date,int),
  pg_temp.settings(jsonb),pg_temp.seal(date,date,int,text),pg_temp.submit_internal(timestamptz,timestamptz,numeric,int),
  pg_temp.review_internal(date,text,jsonb,int),pg_temp.visit(date,int,uuid,bigint) to authenticated;

select ok(not exists(select from pg_proc p cross join unnest(array['anon','service_role','mcp_import']) r
 where p.pronamespace='public'::regnamespace and p.proname in ('read_attendance_work','record_attendance_event',
  'close_attendance_period','read_attendance_internal','review_attendance_internal','record_attendance_visit_claim',
  'read_attendance_work_receipts','read_attendance_work_settings','set_attendance_work_settings')
 and has_function_privilege(r,p.oid,'execute')),'no anonymous, service key or MCP writer');
select ok(not exists(select from pg_class c cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where c.relnamespace='private'::regnamespace and c.relkind='r'
 and (c.relname like 'attendance_work_%' or c.relname in ('attendance_internal_reviews','attendance_period_closes'))
 and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege(r,c.oid,'select,insert,update,delete,truncate'))),
 'all new evidence tables force RLS and deny direct access');
select ok(not has_function_privilege('authenticated','private.attendance_period_basis(uuid,uuid,date,date)','execute')
  and not has_function_privilege('authenticated','private.attendance_day(uuid,uuid,date)','execute'),
  'internal aggregate and proof services are not public readers');

set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.day('2026-10-19')->>'reason','planned','schedule alone is a hint');
select is(pg_temp.day('2026-10-19')->>'workedSeconds',null::text,'a scheduled day is not a confirmed zero');
select is(pg_temp.day('2026-10-18')->>'workedSeconds',null::text,'neither is an empty day');
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
 "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status','applied','ordinary work rule saved');

-- Owner acting for self. No legacy privileges or second attendance reviewer.
select set_config('work.night',pg_temp.submit_internal('2026-12-31 23:30+09','2027-01-01 00:30+09',1),true);
select set_config('work.other',pg_temp.submit_internal('2026-12-31 19:00+09','2026-12-31 20:00+09',1),true);
select is(pg_temp.day('2026-12-31')->>'reason','pending','pending internal records do not count');
select is(pg_temp.off_day('2026-12-31')->>'status','held','a pending source cannot be mass cleared');
select is(pg_temp.review_internal('2026-12-31',current_setting('work.night'),'{"verb":"approve"}')->>'status','applied',
  'the ordinary approval is sufficient');
select is(pg_temp.day('2026-12-31')->>'workedSeconds','1800','approved time stays visible beside a pending row');
select is(pg_temp.review_internal('2026-12-31',current_setting('work.other'),'{"verb":"remand","reason":"wrong slot"}')->>'status',
  'applied','remand the other row only');
select is(pg_temp.day('2026-12-31')->>'status','ready','remanded row does not invalidate approved time');
select is(pg_temp.day('2027-01-01')->>'workedSeconds','1800','second calendar day has 30 minutes');
select is(pg_temp.day('2027-01-01')#>>'{sources,0,origin}','2026-12-31','continued duty keeps its start date');
select is(pg_temp.day('2027-01-01')#>>'{sources,0,revision}',
  (select x->>'revision' from jsonb_array_elements(pg_temp.day('2026-12-31')->'sources') x where x->>'state'='approved'),
  'same duty revision survives projection');
select is(pg_temp.review_internal('2026-12-31',current_setting('work.other'),
  '{"verb":"resubmit","reason":"correct date","startAt":"2026-10-20T09:00:00+09:00","endAt":"2026-10-20T09:10:00+09:00","hours":0.17}')->>'status',
  'applied','author resubmits with an explicit correction');
select is(pg_temp.day('2026-10-20')->>'reason','pending','new date is pending');
select is(pg_temp.review_internal('2026-10-20',current_setting('work.other'),'{"verb":"approve"}')->>'status','applied',
  'approved 0.17 hours at source precision');
select is(pg_temp.day('2026-10-20')->>'workedSeconds','600','no rounding of ten real minutes');
select set_config('work.break',pg_temp.submit_internal('2026-10-21 09:00+09','2026-10-21 12:00+09',2),true);
select is(pg_temp.review_internal('2026-10-21',current_setting('work.break'),'{"verb":"approve"}')->>'reason',
  'source_conflict','a genuine discrepancy cannot be silently waived');
select is(pg_temp.review_internal('2026-10-21',current_setting('work.break'),
  '{"verb":"approve","breaks":[{"startAt":"2026-10-21T10:00:00+09:00","endAt":"2026-10-21T11:00:00+09:00"}]}')->>'status',
  'applied','a verified rest breakdown can resolve it');
select is(pg_temp.day('2026-10-21')->>'workedSeconds','7200','the explicit rest is removed once');

-- Ordinary visit approval and claim comparison, identified by actual staff.
select set_config('work.visit',pg_temp.visit('2026-10-22')::text,true);
select is(pg_temp.day('2026-10-22')->>'reason','pending','unapproved care note held');
select public.transition_reports_authorized(pg_temp.w(11),array[(current_setting('work.visit')::jsonb->>'recordId')::uuid],'approve');
select is(pg_temp.day('2026-10-22')->>'workedSeconds','5400','approval automatically reflects 90 minutes of actual work');
select is(pg_temp.day('2026-10-22',23)->>'workedSeconds',null::text,'same-name coworker gains no time');
select is(public.record_attendance_visit_claim(pg_temp.w(11),pg_temp.w(21),'2026-10-22',
  (current_setting('work.visit')::jsonb->>'recordId')::uuid,gen_random_uuid(),pg_temp.day('2026-10-22')->>'pin',
  3600,1800,'Verified non-billable portion')->>'status','applied','60 billed and 30 covered by the office');
select is(pg_temp.day('2026-10-22')#>>'{sources,0,claim,state}','excluded','the burden does not shorten attendance');
select is(pg_temp.add_time('2026-10-22',36000,41400)->>'reason','duplicate','exact duplicate is not a supplement');
select is(pg_temp.add_time('2026-10-22',39600,42300)->>'creditedSeconds','900','15 genuine minutes outside the recorded visit');
select is(pg_temp.day('2026-10-22')->>'workedSeconds','6300','90 + 15 = 105 minutes, not the billed amount');
select public.transition_reports_authorized(pg_temp.w(11),array[(current_setting('work.visit')::jsonb->>'recordId')::uuid],'remand');
select is(pg_temp.day('2026-10-22')->>'workedSeconds','900','withdrawal cannot promote overlap to independent work');
select set_config('work.changed',pg_temp.visit('2026-10-23',23,
  (current_setting('work.visit')::jsonb->>'recordId')::uuid,(current_setting('work.visit')::jsonb->>'version')::bigint)::text,true);
select public.transition_reports_authorized(pg_temp.w(11),array[(current_setting('work.changed')::jsonb->>'recordId')::uuid],'approve');
select is(pg_temp.day('2026-10-22')->>'workedSeconds','900','the previous provider and date stay corrected');
select is(pg_temp.day('2026-10-23',23)->>'workedSeconds','5400','new actual provider gets new date only');
select is(pg_temp.day('2026-10-23',23)->>'reason','claim_conflict','changed work cannot reuse an old billing proof');
select is(pg_temp.add_time('2026-10-24',32400,43200)->>'status','applied','approved independent morning work');
select set_config('work.late',pg_temp.submit_internal('2026-10-24 11:00+09','2026-10-24 14:00+09',3),true);
select is(pg_temp.review_internal('2026-10-24',current_setting('work.late'),'{"verb":"approve"}')->>'status','applied',
 'a later original overlaps the independent entry');
select is(pg_temp.day('2026-10-24')->>'workedSeconds','18000','09-12 and 11-14 union is five hours');
select is(pg_temp.event('2026-10-24','{"verb":"submit","kind":"subtract","start":46800,"end":47700,"reason":"early finish"}')->>'status',
 'applied','attendance-only reduction references its existing basis');
select is(pg_temp.day('2026-10-24')->>'workedSeconds','17100','the reduction is exactly 900 seconds');
reset role;
select is((select end_at from public.internal_work_records where id=current_setting('work.late')::uuid),
  '2026-10-24 14:00+09'::timestamptz,'attendance adjustment leaves the approved original untouched');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-12-31','2027-01-02')->>'nightSeconds',
 '3600','continuous overnight work is 3600 night seconds');
-- Manual supplements respect org approval, server punch evidence and replay.
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.add_time('2026-10-27',36000,39600,21,true)->>'state','pending','employee declares uncovered work');
select is(pg_temp.day('2026-10-27',21,true)->>'workedSeconds',null::text,'pending work is not salary evidence');
select is(pg_temp.event('2026-10-27',jsonb_build_object('verb','remand','reason','wrong end',
 'eventId',pg_temp.day('2026-10-27')#>>'{pending,0}'))->>'state','remanded','manager remands own application');
select is(pg_temp.event('2026-10-27',jsonb_build_object('verb','resubmit','kind','work','reason','confirmed end',
 'eventId',pg_temp.day('2026-10-27')#>>'{history,0,id}','start',36000,'end',39601),21,true)->>'state','pending',
 'employee revises a returned application without replacing the original');
select is(pg_temp.event('2026-10-27',jsonb_build_object('verb','approve',
 'eventId',pg_temp.day('2026-10-27')#>>'{pending,0}'))->>'state','confirmed','no second manager is required');
select is(pg_temp.day('2026-10-27',21,true)->>'workedSeconds','3601','exact approved seconds visible to employee');
select is(jsonb_array_length(pg_temp.day('2026-10-27')->'history'),4,'four decisions remain in history');
-- Two selected employee submissions can be processed without reusing a
-- stale proof, and a concurrent change still rejects the next decision.
select is(pg_temp.add_time('2026-10-26',28800,32400,21,true)->>'state','pending','first request on shared day');
select is(pg_temp.add_time('2026-10-26',36000,39600,21,true)->>'state','pending','second request on shared day');
select set_config('work.batch',pg_temp.day('2026-10-26')::text,true);
select set_config('work.step',public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-26',
  pg_temp.w(71),current_setting('work.batch')::jsonb->>'pin',false,
  jsonb_build_object('verb','approve','eventId',current_setting('work.batch')::jsonb#>>'{pending,0}'))::text,true);
select is(current_setting('work.step')::jsonb->>'nextPin',pg_temp.day('2026-10-26')->>'pin','decision returns updated day pin');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-26',pg_temp.w(72),
  current_setting('work.batch')::jsonb->>'pin',false,
  jsonb_build_object('verb','approve','eventId',current_setting('work.batch')::jsonb#>>'{pending,1}'))->>'status',
  'stale','an obsolete day pin cannot approve a second request');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-26',pg_temp.w(72),
  current_setting('work.step')::jsonb->>'nextPin',false,
  jsonb_build_object('verb','approve','eventId',current_setting('work.batch')::jsonb#>>'{pending,1}'))->>'status',
  'applied','second immutable pending request uses the exact new precondition');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-26',pg_temp.w(72),
  current_setting('work.batch')::jsonb->>'pin',false,
  jsonb_build_object('verb','approve','eventId',current_setting('work.batch')::jsonb#>>'{pending,1}'))->>'status',
  'already','same decision and request recover without changing the target');
select is(pg_temp.day('2026-10-26')->>'workedSeconds','7200','both approvals visible exactly once');
select set_config('work.office',public.set_attendance_office(pg_temp.w(11),0,true,false,false)::text,true);
select is(pg_temp.add_time('2026-10-28',36000,39600,21,true)->>'state','confirmed','no-review setting applies to manual work');
select is(pg_temp.day('2026-10-28',21,true)->>'workedSeconds','3600','no-review work becomes visible directly');
select is(pg_temp.event((clock_timestamp() at time zone 'Asia/Tokyo')::date,
  '{"verb":"submit","kind":"clock-in"}',21,true)->>'state','confirmed','server timestamps an employee punch');
select is(pg_temp.event((clock_timestamp() at time zone 'Asia/Tokyo')::date,
  '{"verb":"submit","kind":"clock-in"}',21,true)->>'reason','punch','cannot open a second punch');
select is(pg_temp.event((clock_timestamp() at time zone 'Asia/Tokyo')::date,
  '{"verb":"submit","kind":"clock-out"}',21,true)->>'state','confirmed','server timestamp closes the punch');
select ok(not exists(select from jsonb_array_elements(pg_temp.day((clock_timestamp() at time zone 'Asia/Tokyo')::date)->'history') h
  where h->>'kind' in ('clock-in','clock-out') and h->>'seconds'<>'0'),'a punch has no implicit paid interval');
select set_config('work.before',pg_temp.day('2026-10-29')->>'pin',true);
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',pg_temp.w(70),current_setting('work.before'),
 false,'{"verb":"submit","kind":"nonwork"}')->>'status','applied','explicit no work action applied');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',pg_temp.w(70),current_setting('work.before'),
 false,'{"verb":"submit","kind":"nonwork"}')->>'status','already','same request replays once');
select is(public.read_attendance_work_receipts(pg_temp.w(11),array[pg_temp.w(70)])#>>'{0,request}',pg_temp.w(70)::text,
 'lost response is recovered by the same actor');
select throws_ok($$select public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',pg_temp.w(70),
 current_setting('work.before'),false,'{"verb":"submit","kind":"nonwork","reason":"changed"}')$$,
 'CR409','request_changed','changed content cannot reuse a request key');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',gen_random_uuid(),current_setting('work.before'),
 false,'{"verb":"submit","kind":"nonwork"}')->>'status','stale','a new intent on an old version is not silently replayed');
select is(pg_temp.day('2026-10-29')->>'workedSeconds','0','explicit nonwork is a confirmed zero');
select is(pg_temp.add_time('2026-10-29',36000,39600)->>'reason','nonwork_conflict',
 'a direct work entry cannot silently overwrite no-work evidence');
select is(pg_temp.add_time('2026-10-29',36000,39600,21,true)->>'state','pending',
 'an employee can request correction even when ordinary supplements need no approval');
select is(pg_temp.day('2026-10-29')->>'nonwork','true','no-work decision stands until the request is approved');
select is(pg_temp.day('2026-10-29')#>>'{history,0,nonworkCorrection}','true','manager sees a nonwork correction');
select is(pg_temp.event('2026-10-29',jsonb_build_object('verb','remand','reason','Check end time',
 'eventId',pg_temp.day('2026-10-29')#>>'{pending,0}'))->>'state','remanded','manager can return the correction');
select is(pg_temp.day('2026-10-29')->>'workedSeconds','0','return preserves the nonwork confirmation');
select is(pg_temp.event('2026-10-29',jsonb_build_object('verb','resubmit','kind','work','reason','Verified 75 minutes',
 'eventId',pg_temp.day('2026-10-29')#>>'{history,0,id}','start',36000,'end',40500),21,true)->>'state','pending',
 'resubmitted correction requires approval even with manual approval disabled');
select set_config('work.correct',pg_temp.day('2026-10-29')::text,true);
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',pg_temp.w(73),
 current_setting('work.correct')::jsonb->>'pin',false,jsonb_build_object('verb','approve','eventId',
 current_setting('work.correct')::jsonb#>>'{pending,0}'))->>'state','confirmed','one approval retires nonwork and counts work');
select is(public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-10-29',pg_temp.w(73),
 current_setting('work.correct')::jsonb->>'pin',false,jsonb_build_object('verb','approve','eventId',
 current_setting('work.correct')::jsonb#>>'{pending,0}'))->>'status','already','a replay cannot repeat either operation');
select is(pg_temp.day('2026-10-29',21,true)->>'nonwork','false','employee no longer sees an active no-work decision');
select is(pg_temp.day('2026-10-29',21,true)->>'workedSeconds','4500','employee reads the approved actual work');
select is((select count(*) from jsonb_array_elements(pg_temp.day('2026-10-29')->'history') h
 where h->>'kind'='nonwork' and h->>'state'='cancelled' and h->>'reason'='Verified 75 minutes'),1::bigint,
 'the approved reason and a single nonwork cancellation remain in history');
select is(pg_temp.event('2026-10-29',jsonb_build_object('verb','cancel','eventId',pg_temp.day('2026-10-29')#>>'{history,0,id}',
 'reason','Correction withdrawn'))->>'state','cancelled','manager cancels work in a separate operation');
select is(pg_temp.day('2026-10-29')->>'reason','unconfirmed','cancelling replacement work never revives a stale zero');

-- Shift-backed leave reserves only on approval, and cancellation restores
-- the same seconds and balance without turning leave into worked hours.
select is(pg_temp.settings(jsonb_build_object('kind','grant','type','statutory','staffId',pg_temp.w(21),
  'paid',true,'label','年次有給休暇','dayMinutes',480,'minutes',960,'halfBoundary',780,'hourly',480,
  'effectiveFrom','2026-10-01','until','2026-11-01'))->>'status','applied','ordinary leave setting saved');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','submit','kind','leave','unit','day',
  'leaveId',pg_temp.day('2026-10-19',21,true)#>>'{lots,0,id}'),21,true)->>'state','pending','employee requests leave');
select is(pg_temp.day('2026-10-19')#>>'{lots,0,remaining}','960','pending leave consumes nothing');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','approve',
 'eventId',pg_temp.day('2026-10-19')#>>'{pending,0}'))->>'state','confirmed','manager approves leave');
select is(pg_temp.day('2026-10-19')#>>'{lots,0,remaining}','480','one day consumed from actual grant');
select is(pg_temp.day('2026-10-19')->>'paidLeaveSeconds','28800','scheduled seconds are paid separately');
select is(pg_temp.day('2026-10-19')->>'workedSeconds','0','absence is not work');
select is(pg_temp.seal('2026-10-19','2026-10-20')->>'status','applied','approved scheduled leave can be sealed');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-10-19','staffId',pg_temp.w(21),
 'statutory',true,'reason','calendar correction'))->>'status','applied','the leave date becomes a statutory holiday');
select is(pg_temp.day('2026-10-19')->>'reason','leave_conflict','corrected holiday requires leave recheck');
select is(pg_temp.seal('2026-10-19','2026-10-20',21,'changed calendar')->>'reason','leave_conflict',
 'the affected period cannot be resealed with stale leave');
select is(pg_temp.day('2026-10-19',23)->>'holiday','false','another staff calendar stays usable');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','cancel','reason','withdrawal',
 'eventId',pg_temp.day('2026-10-19')#>>'{history,0,id}'))->>'state','cancelled','leave cancellation is an appended decision');
select is(pg_temp.day('2026-10-19')#>>'{lots,0,remaining}','960','exact balance restoration');
select is(pg_temp.day('2026-10-19')->>'paidLeaveSeconds','0','reversal reflected in attendance');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-10-19','staffId',pg_temp.w(21),
 'statutory',false,'reason','ordinary designation'))->>'status','applied','record the corrected calendar explicitly');
select is(pg_temp.day('2026-10-19')->>'reason','planned','verified reversal does not infer no work from a plan');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','submit','kind','leave','unit','am',
  'leaveId',pg_temp.day('2026-10-19',21,true)#>>'{lots,0,id}'),21,true)->>'state','pending','a half day is requested');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-10-19','staffId',pg_temp.w(21),
 'statutory',true,'reason','different calendar'))->>'status','applied','holiday changed before approval');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','approve',
 'eventId',pg_temp.day('2026-10-19')#>>'{pending,0}'))->>'reason','schedule_changed','a pending leave cannot use an old calendar');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','remand','reason','calendar changed',
 'eventId',pg_temp.day('2026-10-19')#>>'{pending,0}'))->>'state','remanded','updated leave facts can be requested');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-10-19','staffId',pg_temp.w(21),
 'statutory',false,'reason','calendar confirmed'))->>'status','applied','the regular workday is confirmed');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','submit','kind','leave','unit','am',
 'leaveId',pg_temp.day('2026-10-19')#>>'{lots,0,id}'))->>'state','confirmed','approve only the morning');
select is(pg_temp.day('2026-10-19')->>'reason','planned','partial leave never confirms the remaining plan');
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','submit','kind','leave','unit','hour',
 'start',46800,'end',61200,'leaveId',pg_temp.day('2026-10-19')#>>'{lots,0,id}'))->>'state','confirmed',
 'approved hourly leave accounts for every remaining shift second');
select is(pg_temp.day('2026-10-19')->>'workedSeconds','0','a fully excused shift has zero actual seconds');
select is(pg_temp.seal('2026-10-19','2026-10-20',21,'Approved absence')->>'status','applied',
 'fully excused split leave closes without a separate nonworking declaration');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-10-19','2026-10-20')
 #>>'{days,0,paidLeaveSeconds}','28800','salary rereads eight paid hours from the split absence');

-- Future warnings are based on the remaining schedule, never the amount paid.
create function pg_temp.forecast_day() returns date language sql stable as $$
 select date_trunc('week',statement_timestamp() at time zone 'Asia/Tokyo')::date+9
$$;
create function pg_temp.forecast() returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(11),pg_temp.forecast_day(),pg_temp.forecast_day()+1,true)
   #>'{staff,0,limits,0}'
$$;
grant execute on function pg_temp.forecast(),pg_temp.forecast_day() to authenticated;
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
  (pg_temp.w(121),pg_temp.w(11),pg_temp.w(30),(pg_temp.forecast_day()+time '09:00') at time zone 'Asia/Tokyo',
   (pg_temp.forecast_day()+time '12:00') at time zone 'Asia/Tokyo');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.w(121),pg_temp.w(21));
set local role authenticated;
select is(pg_temp.settings(jsonb_build_object('kind','limit','staffId',pg_temp.w(21),'effectiveFrom',pg_temp.forecast_day(),
 'until',pg_temp.forecast_day()+1,'target',7200,'general',false))->>'status','applied','a future shift limit is set');
select is(pg_temp.settings(jsonb_build_object('kind','grant','type','statutory','staffId',pg_temp.w(21),
 'paid',true,'label','年次有給休暇','dayMinutes',480,'minutes',960,'halfBoundary',780,'hourly',480,
 'effectiveFrom',pg_temp.forecast_day(),'until',pg_temp.forecast_day()+30))->>'status','applied','a new leave lot applies');
select is(pg_temp.event(pg_temp.forecast_day(),jsonb_build_object('verb','submit','kind','leave','unit','hour',
 'start',32400,'end',36000,'leaveId',pg_temp.day(pg_temp.forecast_day(),21,true)#>>'{lots,0,id}'),21,true)
 ->>'state','pending','employee requests one future hour');
select is(pg_temp.forecast()->'alerts','["forecast"]'::jsonb,'unapproved leave cannot reduce an overrun');
select is(pg_temp.event(pg_temp.forecast_day(),jsonb_build_object('verb','approve',
 'eventId',pg_temp.day(pg_temp.forecast_day())#>>'{pending,0}'))->>'state','confirmed','one hour approved');
select is(pg_temp.forecast()->>'planned','7200','only the remaining two hours are projected');
select is(pg_temp.forecast()->'alerts','[]'::jsonb,'approved leave resolves the forecast warning');
select is(pg_temp.event(pg_temp.forecast_day(),jsonb_build_object('verb','submit','kind','leave','unit','hour',
 'start',36000,'end',43200,'leaveId',pg_temp.day(pg_temp.forecast_day())#>>'{lots,0,id}'))->>'state','confirmed',
 'approve all remaining scheduled hours');
select is(pg_temp.forecast()->>'planned','0','an approved absence for the entire shift projects zero');
select is(pg_temp.forecast()->>'missingPlan','0','a fully excused schedule is not missing');
select is(pg_temp.day(pg_temp.forecast_day())->>'plannedSeconds','10800','the original plan is preserved');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom',pg_temp.forecast_day(),
 'staffId',pg_temp.w(21),'statutory',true,'reason','calendar correction'))->>'status','applied','future leave became stale');
select is(pg_temp.forecast()->>'planned','10800','stale leave cannot hide a real forecast warning');
reset role;

-- A full calendar close independent of payroll, then an immutable correction.
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.add_time('2026-11-02',36000,39600)->>'status','applied','November actual 60 minutes');
select is(pg_temp.seal('2026-11-01','2026-12-01')->>'status','held','unconfirmed dates are not closed as zero');
select is((select count(*) from generate_series(0,29) n where n<>1 and pg_temp.off_day(date '2026-11-01'+n)->>'status'='applied'),
 29::bigint,'29 remaining dates are explicitly classified');
select is(pg_temp.seal('2026-11-01','2026-12-01')->>'status','applied','calendar month sealed without payroll settings');
select is(pg_temp.seal('2026-11-01','2026-12-01')->>'status','already','identical current period cannot be sealed twice');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-11-01','2026-12-01')->>'workedSeconds','3600',
 'first immutable confirmed result is 60 minutes');
create temp table sealed as select * from private.attendance_period_closes where period_start='2026-11-01';
set local role authenticated;
select is(pg_temp.add_time('2026-11-02',39600,40500)->>'creditedSeconds','900','15 minutes corrected after close');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-11-01','2026-12-01')->>'reason','stale',
 'no worker or salary reader may reuse the stale close');
set local role authenticated;
select is(pg_temp.seal('2026-11-01','2026-12-01')->>'reason','reason','replacement seal needs the correction reason');
select is(pg_temp.seal('2026-11-01','2026-12-01',21,'handover')->>'status','applied','confirmed correction reseals once');
select is(public.read_attendance_work(pg_temp.w(11),'2026-11-01','2026-12-01',false,pg_temp.w(21)::text)
  #>>'{staff,0,period,history,0,changes,0,before}','3600','manager sees original seconds in change history');
select is(public.read_attendance_work(pg_temp.w(11),'2026-11-01','2026-12-01',false,pg_temp.w(21)::text)
  #>>'{staff,0,period,history,0,changes,0,after}','4500','manager sees corrected seconds in change history');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-11-01','2026-12-01')->>'workedSeconds','4500',
 'current source is 75 minutes');
select is((select to_jsonb(c) from private.attendance_period_closes c join sealed s using(close_id)),
  (select to_jsonb(s) from sealed s),'the previous seal retains all evidence byte-for-byte');
select throws_ok($$update private.attendance_period_closes set reason='rewrite'$$,'55000',
  'attendance privilege evidence is append-only','even a privileged writer cannot overwrite history');

-- A closing day of the 15th crossing December. No month seal, no demand for
-- future work, and the next unrelated day cannot invalidate the earlier pin.
set local role authenticated;
select is(pg_temp.add_time('2026-12-14',36000,39600,24)->>'status','applied','unlinked worker can be managed');
select is((select count(*) from generate_series(0,29) n where n<>28 and pg_temp.off_day(date '2026-11-16'+n,24)->>'status'='applied'),
 29::bigint,'all actual payroll dates only');
select is(pg_temp.seal('2026-11-16','2026-12-16',24)->>'status','applied','15th close uses just its own period');
select is(pg_temp.day('2026-12-16',24)->>'reason','unconfirmed','December 16 still unconfirmed');
select is(pg_temp.add_time('2026-12-16',36000,39600,24)->>'status','applied','an unrelated later day added');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-11-16','2026-12-16')->>'status','ready',
  'later employment does not reopen earlier payroll');

-- The first partial week does not depend on all older premium-month
-- activity. Confirmation of an office's own payroll employer is independent.
set local role authenticated;
select is(public.read_attendance_work(pg_temp.w(11),'2026-11-16','2026-12-16',false,pg_temp.w(24)::text)
 #>>'{staff,0,period,history,0,version}','1','period numbering does not leak another employee seal');
select is(pg_temp.add_time('2026-11-12',36000,39600,24)->>'status','applied','older unrelated source was received');
select set_config('work.office',public.set_attendance_office(pg_temp.w(11),current_setting('work.office')::bigint,true,false,true)::text,true);
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-11-16','2026-12-16')->>'status','ready',
 'office employer confirmation does not require a second seal');
set local role authenticated;
select is(pg_temp.add_time('2026-10-21',36000,39600,24)->>'status','applied','Wednesday requires only current week context');
select is(pg_temp.seal('2026-10-21','2026-10-22',24)->>'status','applied','current week confirmed to extent needed');
select is(pg_temp.add_time('2026-10-14',39600,40500,24)->>'status','applied','unrelated correction in previous week');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-10-21','2026-10-22')->>'status','ready',
 'a different week with no premium dependency cannot reopen this period');
set local role authenticated;
select set_config('work.departure',public.set_attendance_staff(pg_temp.w(11),pg_temp.w(24),0,0,null,
 '2027-02-01',null,false,false,false,false)::text,true);
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-11-16','2026-12-16')->>'status','ready',
 'recording a later departure for the first time leaves the earlier seal usable');
set local role authenticated;
select set_config('work.departure',public.set_attendance_staff(pg_temp.w(11),pg_temp.w(24),
 current_setting('work.departure')::bigint,0,null,'2027-02-15',null,false,false,false,false)::text,true);
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-11-16','2026-12-16')->>'status','ready',
 'changing only the future departure does not force a historical reclose');
set local role authenticated;
select set_config('work.departure',public.set_attendance_staff(pg_temp.w(11),pg_temp.w(24),
 current_setting('work.departure')::bigint,0,null,'2026-12-15',null,false,false,false,false)::text,true);
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-11-16','2026-12-16')->>'reason','outside',
 'a change inside the sealed period still stops use of the seal');
set local role authenticated;
select public.set_attendance_staff(pg_temp.w(11),pg_temp.w(24),current_setting('work.departure')::bigint,
 0,null,null,null,false,false,false,false);
reset role;

-- Shifted week, extra weekly hours, 60-hour threshold and holiday overlap.
set local role authenticated;
select is(pg_temp.off_day('2026-11-30',23)->>'status','applied','carry-in for Tuesday calendar start');
select is((select count(*) from generate_series(1,11) n where n<>6
  and pg_temp.add_time(date '2026-11-30'+n,25200,75600,23)->>'status'='applied'),10::bigint,
 'ten 14-hour actuals, six overtime hours each');
select is(pg_temp.add_time('2026-12-06',50400,79200,23)->>'status','applied','8 statutory holiday hours');
select is(pg_temp.add_time('2026-12-12',79200,86400,23)->>'status','applied','Saturday weekly overtime occurs at night');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'dailySeconds',
 '216000','60 daily overtime hours across the month');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'additionalWeeklySeconds',
 '7200','only Saturday adds two weekly hours, excluding daily tails');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'over60Seconds',
 '7200','only the excess above 60 hours enters the higher bucket');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'overtimeSeconds',
 '216000','regular overtime excludes the excess bucket');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'holidaySeconds',
 '28800','statutory holiday outside weekly and monthly caps');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')#>>'{days,11,overtimeNightSeconds}',
 '7200','night and overtime intersection retains its seconds');

-- Individual holiday dates do not change a colleague's calendar. The
-- replacement really is assigned in the ordinary schedule before the swap.
select set_config('work.sunday',(date_trunc('week',statement_timestamp() at time zone 'Asia/Tokyo')::date+20)::text,true);
insert into public.shifts(id,organization_id,client_id,start_at,end_at) values
 (pg_temp.w(42),pg_temp.w(11),pg_temp.w(30),
   (current_setting('work.sunday')::date+1+time '09:00') at time zone 'Asia/Tokyo',
   (current_setting('work.sunday')::date+1+time '17:00') at time zone 'Asia/Tokyo');
insert into public.shift_staffs(shift_id,staff_id) values(pg_temp.w(42),pg_temp.w(24));
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-12-13',
 'staffId',pg_temp.w(24),'statutory',false,'reason','individual calendar'))->>'status','applied',
 'explicit date for an individual employee');
select is(pg_temp.day('2026-12-13',24)->>'holiday','false','the selected employee has a regular day');
select is(pg_temp.day('2026-12-13',23)->>'holiday','true','another same-office Sunday stays statutory');
select is(pg_temp.settings(jsonb_build_object('kind','holiday_pair','effectiveFrom',current_setting('work.sunday'),
 'replacement',current_setting('work.sunday')::date+1,'staffId',pg_temp.w(24),'action','predesignated_substitute',
 'reason','prior arrangement'))->>'status','applied','both future dates are designated together');
select is(pg_temp.day(current_setting('work.sunday')::date,24)->>'holiday','false','former holiday now a workday');
select is(pg_temp.day(current_setting('work.sunday')::date+1,24)->>'holiday','true','substitute is statutory');
select is(pg_temp.day(current_setting('work.sunday')::date+1,24)->>'workedSeconds',null::text,
 'the schedule does not become an actual attendance or nonwork statement');
select is(pg_temp.day(current_setting('work.sunday')::date,23)->>'holiday','true','a peer keeps the original Sunday');
select is(pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom',current_setting('work.sunday'),
 'staffId',pg_temp.w(24),'statutory',true,'reason','only one side'))->>'reason','holiday_overlap',
 'a currently paired date cannot be replaced alone');
select is(pg_temp.settings(jsonb_build_object('kind','holiday_pair','effectiveFrom',current_setting('work.sunday'),
 'replacement',current_setting('work.sunday')::date+1,'staffId',pg_temp.w(24),'action','restore',
 'reason','agreement withdrawn'))->>'status','applied','two dates restored in the same operation');
select is(pg_temp.day(current_setting('work.sunday')::date,24)->>'holiday','true','original Sunday restored');
select is(pg_temp.day(current_setting('work.sunday')::date+1,24)->>'holiday','false','original workday restored');
select is(pg_temp.settings(jsonb_build_object('kind','holiday_pair','effectiveFrom','2026-10-18',
 'replacement','2026-10-19','staffId',pg_temp.w(21),'action','predesignated_substitute',
 'reason','late designation'))->>'reason','holiday_timing','no retroactive predesignation');
select is(pg_temp.settings(jsonb_build_object('kind','holiday_pair','effectiveFrom','2026-12-06',
 'replacement','2026-12-14','staffId',pg_temp.w(23),'action','retroactive_rest',
 'reason','compensatory rest'))->>'status','applied','later compensatory rest stays distinct');
select is(pg_temp.day('2026-12-14',23)->>'holiday','false','a rest day does not itself become a statutory holiday');
select is(pg_temp.day('2026-12-14',23)->>'workedSeconds',null::text,'rest does not silently declare no work');
select is(pg_temp.day('2026-12-06',23)->>'pairedDate','2026-12-14','rest date appears in the actual day history');
select throws_ok($$select pg_temp.settings(jsonb_build_object('kind','holiday','effectiveFrom','2026-12-13',
 'staffId',pg_temp.w(22),'statutory',false,'reason','other office'))$$,'42501','work_denied',
 'individual designation is scoped to the office');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(23),'2026-12-01','2026-12-13')->>'holidaySeconds',
 '28800','later rest preserves all holiday premium seconds');
select is((select count(*) from private.attendance_work_holidays where staff_id=pg_temp.w(24) and paired_date is not null),
 4::bigint,'restoration appends two records and preserves both original dates');

-- Long continuous duty runs from 20:00 until 07:00 with one explicit hour
-- of leave from work, giving two daily overtime hours at the end.
set local role authenticated;
select set_config('work.long',pg_temp.submit_internal('2026-09-01 20:00+09','2026-09-02 07:00+09',11),true);
select is(pg_temp.review_internal('2026-09-01',current_setting('work.long'),'{"verb":"approve"}')->>'status',
  'applied','ordinary authorized overnight approval');
select is(pg_temp.event('2026-09-02','{"verb":"submit","kind":"break","start":3600,"end":7200,"reason":"unpaid rest"}')->>'status',
  'applied','actual rest during overnight work');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-01','2026-09-03')->>'workedSeconds',
 '36000','ten worked hours without a midnight restart');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-01','2026-09-03')->>'dailySeconds',
 '7200','cross-day duty carries daily overtime');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-01','2026-09-03')->>'nightSeconds',
 '21600','the unpaid hour is removed from night seconds');
set local time zone 'America/Los_Angeles';
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-02','2026-09-03')->>'dailySeconds',
 '7200','next period has the actual tail, independent of viewer time zone');
set local time zone 'UTC';

-- An explicit extension of approved office work is one duty. Midnight
-- splits the payable dates but does not give the worker another eight hours.
set local role authenticated;
select set_config('work.bridge',pg_temp.submit_internal('2026-07-01 20:00+09','2026-07-02 01:00+09',5),true);
select is(pg_temp.review_internal('2026-07-01',current_setting('work.bridge'),'{"verb":"approve"}')->>'status',
  'applied','approve the cross-midnight source once');
select set_config('work.anchor',pg_temp.day('2026-07-02')->>'previousDutyPin',true);
select is(pg_temp.day('2026-07-02')->>'continuationUntil','3600','manual extension can start at the primary end, not only at 00:00');
select is(pg_temp.add_time('2026-07-02',3600,21600)->>'reason','continuation_choice','do not silently split this duty');
select set_config('work.tail',pg_temp.event('2026-07-02',jsonb_build_object('verb','submit','kind','work','start',3600,
  'end',21600,'reason','Extended night work','continuityPin',current_setting('work.anchor')))->>'id',true);
select is(pg_temp.day('2026-07-02')#>>'{history,0,continued}','true','the manager sees the explicit continuation');
select is(pg_temp.event('2026-07-02','{"verb":"submit","kind":"break","start":3600,"end":21600,
  "reason":"The entire supplement was a rest"}')->>'state','confirmed','a rest can cover the full supplement');
select is(pg_temp.seal('2026-07-02','2026-07-03')->>'status','applied','seal the original with no paid extension');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')#>'{days,0}'
 @> '{"workedSeconds":3600,"nightSeconds":3600,"dutyStartDay":false,"dailySeconds":0}'::jsonb,
 'the overnight original alone is credited after a full rest');
set local role authenticated;
select is(pg_temp.event('2026-07-02',jsonb_build_object('verb','cancel','reason','The shift was worked',
 'eventId',pg_temp.day('2026-07-02')#>>'{history,0,id}'))->>'state','cancelled','the extension is restored');
select is(pg_temp.seal('2026-07-02','2026-07-03',21,'Restore work')->>'status','applied','seal the actual next-day portion alone');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'workedSeconds',
  '21600','next payroll period receives only six hours');
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'dailySeconds',
  '7200','five hours of office work plus five hours of supplements make two daily excess hours');
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')#>>'{days,0,dutyStartDay}',
  'false','a new pay period does not earn another daily rate for a continued duty');
set local role authenticated;
select is(pg_temp.review_internal('2026-07-01',current_setting('work.bridge'),'{"verb":"remand","reason":"Earlier start"}')->>'status',
  'applied','return the approved original for correction');
select is(pg_temp.day('2026-07-02')->>'reason','continuation','a withdrawn primary cannot silently start a fresh shift');
select is(pg_temp.review_internal('2026-07-01',current_setting('work.bridge'),
  '{"verb":"resubmit","reason":"Correct time","startAt":"2026-07-01T19:00:00+09:00","endAt":"2026-07-02T01:00:00+09:00","hours":6}')
  ->>'status','applied','resubmit the real start');
select is(pg_temp.review_internal('2026-07-01',current_setting('work.bridge'),'{"verb":"approve"}')->>'status',
  'applied','approve the corrected original');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'reason',
  'continuation','the previous manual link does not transfer to a new source version');
set local role authenticated;
select is(pg_temp.event('2026-07-02',jsonb_build_object('verb','cancel','eventId',current_setting('work.tail'),
  'reason','Update the linked duty'))->>'status','applied','manager cancels the old link without changing the original');
select is(pg_temp.event('2026-07-02',jsonb_build_object('verb','submit','kind','work','start',3600,'end',21600,
  'reason','Stale version','continuityPin',current_setting('work.anchor')))->>'reason','continuation',
  'old source proof rejected even with a fresh day');
select is(pg_temp.event('2026-07-02',jsonb_build_object('verb','submit','kind','work','start',3600,'end',21600,
  'reason','Updated duty','continuityPin',pg_temp.day('2026-07-02')->>'previousDutyPin'))->>'status','applied',
  'manager can reconnect to the current version');
select is(pg_temp.event('2026-07-02','{"verb":"submit","kind":"break","start":7200,"end":10800,"reason":"Recorded rest"}')
  ->>'status','applied','subtract a genuine hour of rest on the extended portion');
select is(pg_temp.seal('2026-07-02','2026-07-03',21,'Corrected hours and rest')->>'status','applied',
  'the corrected overnight work can be sealed again');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'workedSeconds',
  '18000','current payroll period receives only the actual five hours after rest');
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'dailySeconds',
  '7200','a break does not restart the daily allowance');
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-07-02','2026-07-03')->>'nightSeconds',
  '14400','rest does not earn a night premium');
set local role authenticated;
select set_config('work.exact',pg_temp.submit_internal('2026-07-03 20:00+09','2026-07-04 00:00+09',4),true);
select is(pg_temp.review_internal('2026-07-03',current_setting('work.exact'),'{"verb":"approve"}')->>'status',
  'applied','an original may end exactly at midnight');
select set_config('work.separate',pg_temp.event('2026-07-04','{"verb":"submit","kind":"work","start":0,"end":21600,
  "reason":"Independent shift","separateDuty":true}')->>'id',true);
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-07-04','2026-07-05')->>'dailySeconds',
  '0','an explicitly separate duty is not fused by adjacency alone');
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-07-04','2026-07-05')#>>'{days,0,dutyStartDay}',
  'true','a separate new duty qualifies for its own daily rate');
set local role authenticated;
select is(pg_temp.event('2026-07-04',jsonb_build_object('verb','cancel','eventId',current_setting('work.separate'),
  'reason','Joined duty confirmed'))->>'status','applied','replace the independent shift');
select set_config('work.office',public.set_attendance_office(pg_temp.w(11),current_setting('work.office')::bigint,true,true,true)::text,true);
select is(pg_temp.event('2026-07-04',jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
  'reason','Continuous duty','continuityPin',pg_temp.day('2026-07-04',21,true)->>'previousDutyPin'),21,true)->>'state',
  'pending','employee continuation respects the manual approval policy');
select is(pg_temp.event('2026-07-04',jsonb_build_object('verb','approve','eventId',pg_temp.day('2026-07-04')#>>'{pending,0}'))
  ->>'state','confirmed','approval retains the link to the primary');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-07-04','2026-07-05')->>'dailySeconds',
  '7200','original ending at midnight and manual continuation carry daily overtime');
set local role authenticated;
select is(pg_temp.add_time('2026-07-03',32400,61200)->>'status','applied','independent daytime work before the original');
select is(pg_temp.event('2026-07-03','{"verb":"submit","kind":"break","start":72000,"end":86400,
  "reason":"No active work in this interval"}')->>'state','confirmed','the entire midnight original is now rest');
select is(pg_temp.day('2026-07-03')->>'workedSeconds','28800','only the unrelated daytime duty remains before the original');
select is(pg_temp.day('2026-07-04')->>'reason','continuation','an empty original cannot connect daytime work to the next shift');
reset role;

-- A confirmed change at the opening of the next week must not require
-- two artificial payroll periods. Each week contains 44 worked hours.
set local role authenticated;
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-03-01",
 "weekStart":0,"weeklyHours":44,"premiumStart":1,"holiday":0}')->>'status','applied','first week limit is 44');
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-03-08",
 "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status','applied','second week limit is 40');
select is((select count(*) from generate_series(0,13) n where
 (case when n%7=0 then pg_temp.off_day(date '2026-03-01'+n,24)
  else pg_temp.add_time(date '2026-03-01'+n,32400,case when n%7=6 then 46800 else 61200 end,24) end)->>'status'='applied'),
 14::bigint,'record both weeks, including nonworking Sundays');
select is(pg_temp.seal('2026-03-01','2026-03-15',24)->>'status','applied','one seal across a valid rule change');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-03-01','2026-03-15')
 #>>'{days,6,additionalWeeklySeconds}','0','first Saturday remains inside its 44-hour week');
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-03-01','2026-03-15')
 #>>'{days,13,additionalWeeklySeconds}','14400','second Saturday exceeds its 40-hour week by four hours');
set local role authenticated;
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-03-12",
 "weekStart":0,"weeklyHours":44,"premiumStart":1,"holiday":0}')->>'status','applied','record a partial week change');
reset role;
select is(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(24),'2026-03-01','2026-03-15')->>'reason',
 'rules','ambiguous partial-week cap cannot silently reclassify past work');
set local role authenticated;
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-03-15",
 "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status','applied','next complete week starts cleanly');
reset role;

-- An authenticated record creator, payroll manager, attendance manager and
-- a scoped internal reviewer have independent capabilities.
set local role authenticated;
select pg_temp.login(3);
select set_config('work.scoped',pg_temp.submit_internal('2026-09-07 09:00+09','2026-09-07 10:00+09',1,23),true);
select throws_ok($$select pg_temp.review_internal('2026-09-07',current_setting('work.scoped'),'{"verb":"approve"}',23)$$,
  '42501','internal_denied','creation is not internal approval');
select throws_ok($$insert into public.internal_work_records(organization_id,staff_id,recorded_by,title,work_type,
 start_at,end_at,work_hours,status) values(pg_temp.w(11),pg_temp.w(23),pg_temp.w(3),'Synthetic','meeting',
 '2026-09-08 09:00+09','2026-09-08 10:00+09',1,'approved')$$,
 '42501',null,'direct insertion cannot bypass pending');
select throws_ok($$select pg_temp.day('2026-10-23',21,true)$$,'42501','work_denied','employee cannot select another roster identity');
select throws_ok($$select public.read_attendance_work(pg_temp.w(12),'2026-09-07','2026-09-08',false)$$,
 '42501','attendance_denied','other organization has no reader');
select is(public.read_attendance_work_receipts(pg_temp.w(11),array[pg_temp.w(70)]),'[]'::jsonb,
 'someone else cannot look up request IDs');
select pg_temp.login(1);
select set_config('work.grants',public.set_attendance_permissions(pg_temp.w(11),current_setting('work.member')::uuid,0,
 '[{"permission":"payroll_manage","scope":"all","targetId":null}]')::text,true);
select pg_temp.login(3);
select throws_ok($$select pg_temp.review_internal('2026-09-07',current_setting('work.scoped'),'{"verb":"approve"}',23)$$,
 '42501','internal_denied','payroll management is not internal approval');
select throws_ok($$select pg_temp.day('2026-09-07',23)$$,'42501','work_denied','payroll management is not attendance management');
select pg_temp.login(1);
select set_config('work.grants',public.set_attendance_permissions(pg_temp.w(11),current_setting('work.member')::uuid,
 current_setting('work.grants')::bigint,jsonb_build_array(jsonb_build_object('permission','internal_approve',
 'scope','staff','targetId',pg_temp.w(23))))::text,true);
select pg_temp.login(3);
select ok(public.read_attendance_internal(pg_temp.w(11),'2026-09-07','2026-09-08')::text not like '%Private%',
 'review without source view reveals no title or narrative');
select is(public.read_attendance_work(pg_temp.w(11),'2026-09-07','2026-09-08',false,pg_temp.w(23)::text)#>'{staff,0,days}',
 '[]'::jsonb,'review-only role cannot read attendance');
select is(pg_temp.review_internal('2026-09-07',current_setting('work.scoped'),'{"verb":"approve"}',23)->>'status',
 'applied','a scoped reviewer can approve their own original');
select is(public.read_attendance_internal(pg_temp.w(11),'2026-10-20','2026-10-21',pg_temp.w(21)),
  '[]'::jsonb,'reviewer cannot discover sources outside assignment');
select throws_ok($$select pg_temp.review_internal('2026-10-20',current_setting('work.other'),'{"verb":"remand","reason":"out of scope"}')$$,
  '42501','internal_denied','direct review outside assignment denied');
select pg_temp.login(1);
select set_config('work.grants',public.set_attendance_permissions(pg_temp.w(11),current_setting('work.member')::uuid,
 current_setting('work.grants')::bigint,jsonb_build_array(jsonb_build_object('permission','attendance',
 'scope','staff','targetId',pg_temp.w(23))))::text,true);
select pg_temp.login(3);
select throws_ok($$select pg_temp.review_internal('2026-09-07',current_setting('work.scoped'),'{"verb":"remand","reason":"no role"}',23)$$,
 '42501','internal_denied','attendance alone cannot edit an original');
select is(pg_temp.day('2026-09-07',23)#>>'{sources,0,recordId}',null::text,'source link withheld without source view');
select is(pg_temp.day('2026-10-23',23)#>'{sources,0,claim}','null'::jsonb,'claim not visible without record permissions');
select throws_ok($$select public.read_attendance_work_settings(pg_temp.w(11))$$,'42501','work_denied',
 'one staff grant cannot read all-office rules or leave grants');
select throws_ok($$select public.record_attendance_event(pg_temp.w(11),pg_temp.w(21),'2026-09-07',gen_random_uuid(),
  repeat('a',64),false,'{"verb":"submit","kind":"nonwork"}')$$,'42501','work_denied',
 'staff grant does not broaden when acting via direct RPC');
reset role;

-- Existing canonical assignments are a separate multi-office regression.
-- They are not setup data or a prerequisite for the ordinary workload above.
insert into private.attendance_v2_identity_employers
 values(pg_temp.w(80),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(90));
insert into private.attendance_v2_identity_people
 values(pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(91));
insert into private.attendance_v2_identity_staff
 values(pg_temp.w(82),pg_temp.w(80),pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(92));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
 legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.w(n),pg_temp.w(80),pg_temp.w(s),pg_temp.w(o),pg_temp.w(l),pg_temp.w(a),pg_temp.w(e),'approved',
 case n when 95 then date '2026-09-12' when 96 then date '2026-09-13' when 97 then date '2026-09-01' else date '2026-08-01' end,
 case n when 87 then date '2026-08-03' when 86 then date '2026-09-12' when 95 then date '2026-09-13' when 97 then date '2026-09-03' end,
 now()-interval '7 days',now()-interval '6 days',pg_temp.w(2),pg_temp.w(93)
from (values
 ('employer',80,null::int,null::int,null::int,null::int,null::int),('staff',82,82,null,null,null,null),
 ('account',83,82,null,null,1,null),('employment',84,82,null,null,null,null),
 ('assignment',86,82,11,21,null,84),('assignment',87,82,12,22,null,84),
 ('assignment',95,82,12,22,null,84),('assignment',96,82,11,21,null,84),('assignment',97,82,12,22,null,84)
) x(k,n,s,o,l,a,e);
set local role authenticated;
select pg_temp.login(1);
select is(public.set_attendance_work_settings(pg_temp.w(12),gen_random_uuid(),
 public.read_attendance_work_settings(pg_temp.w(12))->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01","weekStart":0,"weeklyHours":40,
 "premiumStart":1,"holiday":0}')->>'status','applied','second office records its own policy');
select is(pg_temp.add_time('2026-08-02',32400,43200)->>'status','applied','first assignment 09-12');
reset role;
select is(private.attendance_employer_day(pg_temp.w(11),pg_temp.w(21),'2026-08-02')->>'reason','employer_conflict',
  'another actual assignment cannot be silently treated as zero');
set local role authenticated;
select is(public.record_attendance_event(pg_temp.w(12),pg_temp.w(22),'2026-08-02',gen_random_uuid(),
  public.read_attendance_work(pg_temp.w(12),'2026-08-02','2026-08-03',false,pg_temp.w(22)::text)#>>'{staff,0,days,0,pin}',
  false,'{"verb":"submit","kind":"work","start":39600,"end":50400,"reason":"Other office"}')->>'status',
 'applied','second assignment 11-14');
select is(pg_temp.day('2026-08-02')->>'workedSeconds','10800','local reader shows local time only');
select ok(pg_temp.day('2026-08-02')::text not like '%Other office%','no cross-office narrative in detail');
select is(pg_temp.add_time('2026-08-03',32400,43200)->>'status','applied','next day after second assignment expires');
reset role;
select is(private.attendance_employer_day(pg_temp.w(11),pg_temp.w(21),'2026-08-02')->>'workedSeconds','18000',
 'verified assignment overlap counted once for employer');
select is(private.attendance_employer_day(pg_temp.w(11),pg_temp.w(21),'2026-08-03')->>'status','ready',
 'no false dependency on an expired assignment');
select is(private.attendance_day(pg_temp.w(12),pg_temp.w(22),'2026-08-03')->>'status','excluded',
 'assignment interval is half open');
set local role authenticated;
select is((select count(*) from generate_series(0,1) n where
  public.record_attendance_event(pg_temp.w(12),pg_temp.w(22),date '2026-09-01'+n,gen_random_uuid(),
    public.read_attendance_work(pg_temp.w(12),date '2026-09-01'+n,date '2026-09-02'+n,false,pg_temp.w(22)::text)
      #>>'{staff,0,days,0,pin}',false,'{"verb":"submit","kind":"nonwork"}')->>'status'='applied'),
  2::bigint,'the other office confirms both days separately');
reset role;
select is(private.attendance_period_preview(pg_temp.w(12),pg_temp.w(22),'2026-09-01','2026-09-03')#>>'{days,0,dutyStartDay}',
  'true','verified same-employer night duty starts once across both offices');
select is(private.attendance_period_preview(pg_temp.w(12),pg_temp.w(22),'2026-09-01','2026-09-03')#>>'{days,1,dutyStartDay}',
  'false','carried overnight time earns no second daily rate at another office');
set local role authenticated;
select pg_temp.login(4);
select throws_ok($$select pg_temp.day('2026-09-01')$$,'42501','attendance_denied','B-only owner cannot open A');
select set_config('work.local',public.read_attendance_work(pg_temp.w(12),'2026-09-01','2026-09-03',false,
 pg_temp.w(22)::text)::text,true);
select ok(current_setting('work.local')::jsonb#>'{staff,0,period}' @>
 '{"officeOnly":true,"workedSeconds":0,"nightSeconds":0,"dailySeconds":null,"over60Seconds":null,
    "additionalWeeklySeconds":null,"holidaySeconds":0,"paidLeaveSeconds":0}'::jsonb,
 'B-only preview never exposes same-day A totals or premiums');
select is(public.close_attendance_period(pg_temp.w(12),pg_temp.w(22),'2026-09-01','2026-09-03',
 current_setting('work.local')::jsonb#>>'{staff,0,period,pin}',gen_random_uuid())->>'status',
 'applied','a B-only owner closes the reviewed interval');
select ok(public.read_attendance_work(pg_temp.w(12),'2026-09-01','2026-09-03',false,pg_temp.w(22)::text)
 #>'{staff,0,period,history,0}' @> '{"current":true,"workedSeconds":0,"nightSeconds":0,"dailySeconds":null}'::jsonb,
 'the sealed B history is also local');
select throws_ok($$select public.read_attendance_own_closes(pg_temp.w(12))$$,'42501','attendance_denied',
 'the unlinked manager cannot use the personal route');
select pg_temp.login(1);
select is(public.read_attendance_own_closes(pg_temp.w(12))#>>'{entries,0,workedSeconds}','0',
 'own closure only shows the local hours, never the 10 hours at A');
select pg_temp.login(4);
reset role;
select ok(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-01','2026-09-03')
 @> '{"workedSeconds":36000,"nightSeconds":21600,"dailySeconds":7200}'::jsonb,
 'the protected salary snapshot still carries the full same-employer result');
select ok((select evidence#>>'{0,pin}'=private.attendance_day(pg_temp.w(12),pg_temp.w(22),'2026-09-01')->>'pin'
 and evidence#>>'{0,workedSeconds}'='0' and evidence#>'{0,sources}'='[]'::jsonb
 from private.attendance_period_closes where organization_id=pg_temp.w(12) and period_start='2026-09-01'),
 'a seal retains exactly the evidence for that local day, without A records');
select pg_temp.login(1);

-- A one-day transfer on Saturday. A has no assignment that day and B has
-- none earlier in the week. Only the approved same-employer link counts.
set local role authenticated;
select is((select count(*) from generate_series(0,4) n
 where pg_temp.add_time(date '2026-09-07'+n,32400,61200)->>'status'='applied'),5::bigint,'A Monday to Friday 40h');
select is((select count(*) from generate_series(0,2) n
 where pg_temp.off_day(date '2026-09-03'+n)->>'status'='applied'),3::bigint,'A earlier premium dependencies');
select is(public.record_attendance_event(pg_temp.w(12),pg_temp.w(22),'2026-09-12',gen_random_uuid(),
  public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',false,pg_temp.w(22)::text)#>>'{staff,0,days,0,pin}',
  false,'{"verb":"submit","kind":"work","start":32400,"end":46800,"reason":"B Saturday"}')->>'status',
 'applied','B confirms four hours on Saturday');
select set_config('work.transfer',public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',false,
 pg_temp.w(22)::text)::text,true);
select is(current_setting('work.transfer')::jsonb#>>'{staff,0,days,0,workedSeconds}','14400','B reads only local actual work');
select ok(current_setting('work.transfer') not like '%Documented work%'
  and current_setting('work.transfer') not like '%'||pg_temp.w(21)||'%','B receives no A narrative or staff ID');
select is(current_setting('work.transfer')::jsonb#>>'{staff,0,period,additionalWeeklySeconds}',null::text,
  'earlier assignments are not disclosed through a local weekly overtime figure');
select is(public.close_attendance_period(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13',
  current_setting('work.transfer')::jsonb#>>'{staff,0,period,pin}',gen_random_uuid())->>'status','applied',
  'seal the actual interval without a future day in either office');
reset role;
select is(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')
  #>>'{days,0,overtimeSeconds}','14400','payroll reads all four weekly overtime hours');
set local role authenticated;
select is(pg_temp.event('2026-09-11','{"verb":"submit","kind":"subtract","start":57600,"end":61200,"reason":"A correction"}')
  ->>'status','applied','shorten the last A day by one hour');
reset role;
select is(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')->>'reason','stale',
 'the crossed period is stale after the earlier office corrects its own day');
set local role authenticated;
select set_config('work.transfer',public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',false,
 pg_temp.w(22)::text)::text,true);
select is(public.close_attendance_period(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13',
  current_setting('work.transfer')::jsonb#>>'{staff,0,period,pin}',gen_random_uuid(),
  current_setting('work.transfer')::jsonb#>>'{staff,0,period,history,0,id}','Updated weekly premium')->>'status',
  'applied','B can seal the corrected period');
reset role;
select is(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')
  #>>'{days,0,overtimeSeconds}','10800','payroll rereads the corrected three hours');
select is((select snapshot->>'overtimeSeconds' from private.attendance_period_closes where organization_id=pg_temp.w(12)
   and period_start='2026-09-12' and prior_id is null),'14400','original B result stays intact');

update public.user_session_activity set revoked_at=clock_timestamp() where user_id=pg_temp.w(1);
set local role authenticated;
select throws_ok($$select pg_temp.day('2026-08-02')$$,'42501','attendance_denied','revoked session has no read path');
reset role;

-- Session restored only in this isolated fixture after the revocation check.
update public.user_session_activity set revoked_at=null where user_id=pg_temp.w(1);
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.add_time('2026-09-21',72000,86400)->>'status','applied','explicit manual duty reaches midnight');
select is(pg_temp.event('2026-09-22',jsonb_build_object('verb','submit','kind','work','start',0,'end',21600,
  'reason','same duty','continuityId',pg_temp.day('2026-09-21')#>>'{history,0,id}'))->>'status',
 'applied','employee explicitly identifies continuing manual duty');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-21','2026-09-23')->>'dailySeconds',
 '7200','explicitly split manual night shift has 2 daily overtime hours');
set local role authenticated;
select is(pg_temp.event('2026-09-21','{"verb":"submit","kind":"break","start":84600,"end":86400,
  "reason":"Rest across midnight"}')->>'state','confirmed','a break may occupy the final half hour of the first day');
reset role;
select is(private.attendance_period_preview(pg_temp.w(11),pg_temp.w(21),'2026-09-21','2026-09-23')->>'dailySeconds',
 '5400','a break ending at midnight reduces the continuing duty by 30 minutes');
set local role authenticated;
select set_config('work.midnight_rest',pg_temp.day('2026-09-21')#>>'{history,0,id}',true);
select is(pg_temp.event('2026-09-21','{"verb":"submit","kind":"subtract","start":82800,"end":84600,
  "reason":"Actual duty ended earlier"}')->>'state','confirmed','a shorter shift before the last rest can be recorded');
select is(pg_temp.day('2026-09-22')->>'reason','continuation','correcting the last active interval before a rest loses the link');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','cancel','reason','Restore the original end',
 'eventId',pg_temp.day('2026-09-21')#>>'{history,0,id}'))->>'state','cancelled','restore the last active interval');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','cancel','reason','Remove rest before the next case',
 'eventId',current_setting('work.midnight_rest')))->>'state','cancelled','removing rest restores the working interval');
select set_config('work.daytime',pg_temp.event('2026-09-21','{"verb":"submit","kind":"work","start":32400,"end":61200,
 "reason":"Earlier shift"}')->>'id',true);
select is(pg_temp.event('2026-09-21','{"verb":"submit","kind":"break","start":72000,"end":86400,
  "reason":"No active work in this interval"}')->>'state','confirmed','the entire midnight supplement is now rest');
select is(pg_temp.day('2026-09-21')->>'workedSeconds','28800','only the unrelated daytime duty remains before the supplement');
select is(pg_temp.day('2026-09-22')->>'reason','continuation','an empty supplement cannot connect daytime work to the next shift');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','cancel','reason','Restore the last interval',
 'eventId',pg_temp.day('2026-09-21')#>>'{history,0,id}'))->>'state','cancelled','restore the midnight supplement');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','cancel','reason','Remove the independent daytime work',
 'eventId',current_setting('work.daytime')))->>'state','cancelled','remove the independent duty');
select is(pg_temp.day('2026-09-21')->>'workedSeconds','14400','the restored time is visible before the outside work scenario');
select is(pg_temp.settings(jsonb_build_object('kind','limit','staffId',pg_temp.w(21),'effectiveFrom','2026-09-21',
 'until','2026-09-23','target',28800,'general',false,'cap',3600))->>'status','applied',
 'an applicable work limit can be registered independently of pay');
select is(public.read_attendance_work(pg_temp.w(11),'2026-09-21','2026-09-23',true)#>'{staff,0,limits,0,alerts}',
 '["actual","cap"]'::jsonb,'employee sees the same cumulative and overtime warnings');
select is(pg_temp.event('2026-09-21','{"verb":"submit","kind":"external",
 "intervals":[{"startSecond":43200,"endSecond":46800,"contractOrder":"unknown","scheduledStatus":"unknown"}]}',21,true)->>'status',
 'applied','unknown external terms can be reported without guessing');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','approve','eventId',
  pg_temp.day('2026-09-21')#>>'{pending,0}'))->>'reason','external_conflict','unclear order cannot be approved');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','remand','eventId',
  pg_temp.day('2026-09-21')#>>'{pending,0}','reason','confirm ordering'))->>'status','applied','review return');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','resubmit','kind','external','eventId',
  pg_temp.day('2026-09-21')#>>'{history,0,id}','reason','order confirmed','intervals',
  '[{"startSecond":43200,"endSecond":46800,"contractOrder":"later","scheduledStatus":"scheduled"}]'::jsonb),21,true)
  ->>'status','applied','employee supplies the missing facts');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','approve','eventId',
  pg_temp.day('2026-09-21')#>>'{pending,0}'))->>'state','confirmed','authorized reviewer can acknowledge external facts');
select is(pg_temp.day('2026-09-21')->>'reason','external','no guessed multi-employer legal calculation');
select is(pg_temp.day('2026-09-21')->>'workedSeconds','14400','outside employer seconds never enter local attendance');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','resubmit','kind','external','eventId',
  pg_temp.day('2026-09-21')#>>'{history,0,id}','reason','withdrawn external assignment','intervals','[]'::jsonb),21,true)
  ->>'status','applied','correction preserves prior external declaration');
select is(pg_temp.event('2026-09-21',jsonb_build_object('verb','approve','eventId',
  pg_temp.day('2026-09-21')#>>'{pending,0}'))->>'state','confirmed','corrected no-work evidence confirmed');
select is(pg_temp.day('2026-09-21')->>'status','ready','only affected external hold is cleared');
reset role;

-- Same person and employer, with an actual transfer at midnight. The
-- current office never learns the identity or hours of the previous one.
create function pg_temp.transfer_day(own boolean default false) returns jsonb language sql as $$
 select public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',own,pg_temp.w(22)::text)
    #>'{staff,0,days,0}'
$$;
create function pg_temp.transfer_event(cmd jsonb,own boolean default false) returns jsonb language sql as $$
 select public.record_attendance_event(pg_temp.w(12),pg_temp.w(22),'2026-09-12',gen_random_uuid(),
    pg_temp.transfer_day(own)->>'pin',own,cmd)
$$;
grant execute on function pg_temp.transfer_day(boolean),pg_temp.transfer_event(jsonb,boolean) to authenticated;
set local role authenticated;
select is(pg_temp.event('2026-09-11',jsonb_build_object('verb','cancel','reason','reconstruct the shift',
 'eventId',pg_temp.day('2026-09-11')#>>'{history,0,id}'))->>'state','cancelled','reverse the prior adjustment in A');
select is(pg_temp.event('2026-09-11',jsonb_build_object('verb','cancel','reason','replace the daytime entry',
 'eventId',pg_temp.day('2026-09-11')#>>'{history,2,id}'))->>'state','cancelled','reverse the original A hours');
select is(pg_temp.add_time('2026-09-11',72000,86400)->>'state','confirmed','a new A shift ends at 24:00');
select set_config('work.anchor',pg_temp.day('2026-09-11')#>>'{history,0,id}',true);
select pg_temp.login(4);
select is(pg_temp.transfer_event(jsonb_build_object('verb','cancel','reason','replace day shift',
 'eventId',pg_temp.transfer_day()#>>'{history,0,id}'))->>'state','cancelled','B independently reverses its own day shift');
select is(pg_temp.transfer_event('{"verb":"submit","kind":"work","start":60,"end":21600,
 "reason":"delayed start","continueAtMidnight":true}')->>'reason','continuation_choice',
 'a later start cannot invent a continuous transfer');
select is(pg_temp.transfer_event('{"verb":"submit","kind":"work","start":0,"end":21600,
 "reason":"unknown link"}')->>'reason','continuation_choice','midnight requires an explicit local declaration');
select pg_temp.login(1);
select ok(pg_temp.transfer_day(true) @> '{"allowMidnight":true,"previousDuty":null,"previousDutyPin":null}'::jsonb,
 'the employee can declare continuation without retrieving another office’s proof');
select is(pg_temp.transfer_event('{"verb":"submit","kind":"work","start":0,"end":21600,
 "reason":"joined duty","continueAtMidnight":true}',true)->>'state','pending','employee declares the joined duty');
select pg_temp.login(4);
select is(pg_temp.transfer_event(jsonb_build_object('verb','approve','eventId',
 pg_temp.transfer_day()#>>'{pending,0}'))->>'state','confirmed','a B-only manager approves the declared relationship');
select set_config('work.day',pg_temp.transfer_day()::text,true);
select ok(current_setting('work.day')::jsonb @> '{"workedSeconds":21600,"previousDuty":null,"previousDutyPin":null,
 "history":[{"continued":true,"continuityId":null}]}'::jsonb
 and current_setting('work.day') not like '%'||current_setting('work.anchor')||'%'
 and current_setting('work.day') not like '%'||pg_temp.w(21)||'%' and current_setting('work.day') not like '%Documented work%',
 'B receives only the related declaration and B hours');
select set_config('work.transfer',public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',false,
 pg_temp.w(22)::text)::text,true);
select is(public.close_attendance_period(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13',
 current_setting('work.transfer')::jsonb#>>'{staff,0,period,pin}',gen_random_uuid(),
 current_setting('work.transfer')::jsonb#>>'{staff,0,period,history,0,id}','Transferred duty')->>'status',
 'applied','B closes its verified six-hour shift without access to A');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')
  #>'{days,0}' @> '{"dutyStartDay":false,"workedSeconds":21600,"dailySeconds":7200,"nightSeconds":18000}'::jsonb,
  'the protected salary basis credits one duty, two overtime hours and five local night hours');
-- The break is part of the same duty, even though B has no payable
-- second at midnight. A later withdrawal of A still invalidates B.
set local role authenticated;
select is(pg_temp.transfer_event('{"verb":"submit","kind":"subtract","start":0,"end":1800,
 "reason":"Later start"}')->>'state','confirmed','B can correct an erroneously reported start');
reset role;
select is(private.attendance_period_preview(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')->>'reason',
 'continuation','a genuine start correction cannot silently join an earlier duty');
set local role authenticated;
select is(pg_temp.transfer_event(jsonb_build_object('verb','cancel','reason','It was a break',
 'eventId',pg_temp.transfer_day()#>>'{history,0,id}'))->>'state','cancelled','B withdraws its mistaken correction');
select is(pg_temp.transfer_event('{"verb":"submit","kind":"break","start":0,"end":1800,
 "reason":"Unpaid rest at transfer"}')->>'state','confirmed','B records rest beginning at midnight');
select is(pg_temp.transfer_event('{"verb":"submit","kind":"subtract","start":1800,"end":3600,
 "reason":"Start corrected after rest"}')->>'state','confirmed','B shortens the first non-rest part of the duty');
reset role;
select is(private.attendance_period_preview(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')->>'reason',
 'continuation','a later start next to an approved midnight break needs a new declaration');
set local role authenticated;
select is(pg_temp.transfer_event(jsonb_build_object('verb','cancel','reason','Restore the approved start',
 'eventId',pg_temp.transfer_day()#>>'{history,0,id}'))->>'state','cancelled','withdraw only the shortening after the break');
select set_config('work.day',pg_temp.transfer_day()::text,true);
select is(current_setting('work.day')::jsonb->>'workedSeconds','19800','B shows 5.5 local hours');
select set_config('work.transfer',public.read_attendance_work(pg_temp.w(12),'2026-09-12','2026-09-13',false,
 pg_temp.w(22)::text)::text,true);
select is(public.close_attendance_period(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13',
 current_setting('work.transfer')::jsonb#>>'{staff,0,period,pin}',gen_random_uuid(),
 current_setting('work.transfer')::jsonb#>>'{staff,0,period,history,0,id}','Actual rest')->>'status',
 'applied','a midnight break permits resealing the transferred duty');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')
  #>'{days,0}' @> '{"dutyStartDay":false,"workedSeconds":19800,"dailySeconds":5400,"nightSeconds":16200}'::jsonb,
 'rest reduces daily overtime and night time without introducing a second duty');
set local role authenticated;
select pg_temp.login(2);
select is(pg_temp.event('2026-09-11',jsonb_build_object('verb','cancel','reason','old evidence withdrawn',
 'eventId',current_setting('work.anchor')))->>'state','cancelled','A withdraws the previous duty');
select pg_temp.login(4);
select is(pg_temp.transfer_day(),current_setting('work.day')::jsonb,
 'no prior-office change is disclosed through the B day reader or its pin');
reset role;
select is(private.attendance_period_basis(pg_temp.w(12),pg_temp.w(22),'2026-09-12','2026-09-13')->>'reason',
 'continuation','withdrawing the A evidence invalidates B through the joined duty');

-- Existing signed openings can be read from the ordinary work screen.
-- No former operator grant, special mode or transition action is necessary.
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,
 employment_contract_id,state,effective_from,registered_at,approved_at,approved_by,approval_basis_id)
values('payroll',pg_temp.w(125),pg_temp.w(80),pg_temp.w(82),pg_temp.w(84),'approved',
 '2026-09-13',now()-interval '5 days',now()-interval '4 days',pg_temp.w(2),pg_temp.w(126));
insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
 assignment_version,employment_version,payroll_version,scope_basis_id,valid_from,valid_until,active)
select pg_temp.w(130+i),pg_temp.w(11),pg_temp.w(80),pg_temp.w(129),'worker',pg_temp.w(82),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.w(96)),
 (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.w(84)),
 case when i=1 then (select version from private.attendance_v2_identity_revisions where entity_id=pg_temp.w(125)) end,
 pg_temp.w(140+i),'2026-09-13','2099-01-01',true from generate_series(0,1) i;
set local role authenticated;
select pg_temp.login(1);
select is((select count(*) from generate_series(0,4) n
 where pg_temp.add_time(date '2026-12-01'+n,3600,82800)->>'status'='applied'),5::bigint,
 'five long workdays produce seventy confirmed overtime hours');
reset role;
insert into private.attendance_v2_work_agreements(agreement_id,organization_id,employer_id,worker_id,binding_version,
 mode_version,evidence,approved_by,approved_at,active,period_from,period_until,general_limits,
 annual_from,annual_cap,opening_basis,year_overtime,previous_combined)
select pg_temp.w(142),pg_temp.w(11),pg_temp.w(80),pg_temp.w(82),version,1,pg_temp.w(143),pg_temp.w(2),
 statement_timestamp(),true,'2026-12-01','2026-12-06',true,'2026-11-01',540000,pg_temp.w(144),342000,array[342000]
 from private.attendance_v2_privilege_bindings where binding_id=pg_temp.w(130);
select ok((select private.attendance_limit_checks(r,pg_temp.w(21),252000,0)
 @> '{"combined":false,"average2":true,"annual":true}'::jsonb from private.attendance_v2_work_agreements r
 where agreement_id=pg_temp.w(142)), 'a certified 95 h opening and 70 h of work breach the rolling and annual caps');
set local role authenticated;
select is(public.read_attendance_work(pg_temp.w(11),'2026-12-01','2026-12-06',false,pg_temp.w(21)::text)
 #>'{staff,0,limits,0,alerts}','["cap"]'::jsonb,'the manager sees the inherited cap warning');
select is(public.read_attendance_work(pg_temp.w(11),'2026-12-01','2026-12-06',true)
 #>'{staff,0,limits,0,alerts}','["cap"]'::jsonb,'the worker sees the same inherited cap warning');
reset role;
insert into private.attendance_v2_dependency_receipts
 (source_kind,source_key,organization_id,employer_id,worker_id,effective_from,effective_until,effect)
 values('actual','work-corrected-opening',pg_temp.w(11),pg_temp.w(80),pg_temp.w(21),'2026-11-02','2026-11-03','time');
set local role authenticated;
select ok(public.read_attendance_work(pg_temp.w(11),'2026-12-01','2026-12-06',true)
 #>'{staff,0,limits,0}' @> '{"alerts":[],"incomplete":true}'::jsonb,
 'a prior correction invalidates the attestation without treating absent history as zero');
reset role;

insert into private.attendance_v2_leave_entitlements(entitlement_id,organization_id,employer_id,worker_id,actor_id,
 binding_version,payroll_version,policy_version,type_id,kind,label,hire_date,attendance_basis,grant_basis,request_mandate,
 approved_by,approved_at,valid_from,expires,day_minutes,granted_minutes,carried_minutes,consumed_minutes,
 full_day,hourly_available,paid)
select pg_temp.w(145),organization_id,employer_id,staff_id,pg_temp.w(1),version,payroll_version,
 pg_temp.w(146),pg_temp.w(147),'statutory','年次有給休暇','2026-08-01',pg_temp.w(148),pg_temp.w(149),pg_temp.w(150),
 pg_temp.w(2),statement_timestamp(),'2026-12-01','2099-01-01',480,960,0,480,true,480,true
 from private.attendance_v2_privilege_bindings where binding_id=pg_temp.w(131);
insert into public.shifts(id,organization_id,client_id,start_at,end_at)
 select pg_temp.w(151+i),pg_temp.w(11),pg_temp.w(30),'2026-12-07 09:00+09'::timestamptz+i*interval '1 day',
   '2026-12-07 17:00+09'::timestamptz+i*interval '1 day' from generate_series(0,1) i;
insert into public.shift_staffs(shift_id,staff_id) select pg_temp.w(151+i),pg_temp.w(21) from generate_series(0,1) i;
set local role authenticated;
select is(pg_temp.day('2026-12-07',21,true)#>>'{lots,0,remaining}','480','a carried lot retains prior consumption');
select is(pg_temp.event('2026-12-07',jsonb_build_object('verb','submit','kind','leave','unit','day',
 'leaveId',pg_temp.w(145)),21,true)->>'state','pending','the employee can request the existing lot');
select is(pg_temp.event('2026-12-07',jsonb_build_object('verb','approve',
 'eventId',pg_temp.day('2026-12-07')#>>'{pending,0}'))->>'state','confirmed','the current manager approves the same lot');
select is(pg_temp.day('2026-12-08')#>>'{lots,0,remaining}','0','one approval exhausts that entitlement');
select is(pg_temp.event('2026-12-08',jsonb_build_object('verb','submit','kind','leave','unit','day',
 'leaveId',pg_temp.w(145)))->>'reason','leave_coverage','the old lot cannot be consumed twice');
select is(pg_temp.event('2026-12-07',jsonb_build_object('verb','cancel','reason','reversal',
 'eventId',pg_temp.day('2026-12-07')#>>'{history,0,id}'))->>'state','cancelled','reverse the new approval only');
select is(pg_temp.day('2026-12-08')#>>'{lots,0,remaining}','480','the signed opening is still immutable after cancellation');
reset role;

-- No prior close, supplement, claim or internal review. Ordinary sources
-- alone must keep the actual provider reachable through the roster.
insert into public.staffs(id,organization_id,name) values
 (pg_temp.w(25),pg_temp.w(11),'Internal source only'),(pg_temp.w(26),pg_temp.w(11),'Visit source only'),
 (pg_temp.w(27),pg_temp.w(11),'Duplicate');
insert into public.retention_policies(organization_id,resource_type,retention_years,legal_basis)
 values(pg_temp.w(11),'staff',8,'Synthetic retention');
set local role authenticated;
select pg_temp.login(1);
select ok(pg_temp.submit_internal('2026-10-02 09:00+09','2026-10-02 10:00+09',1,25) is not null,
 'ordinary pending internal work saved for another staff member');
select set_config('work.roster_visit',pg_temp.visit('2026-10-02',26)->>'recordId',true);
select public.transition_reports_authorized(pg_temp.w(11),array[current_setting('work.roster_visit')::uuid],'approve');
reset role;
select throws_ok($$update public.staffs set deleted_at=clock_timestamp() where id=pg_temp.w(25)$$,
 'P0285','staff_history_requires_archive','a pending internal record keeps the employee reachable');
select throws_ok($$update public.staffs set deleted_at=clock_timestamp() where id=pg_temp.w(26)$$,
 'P0285','staff_history_requires_archive','the actual provider of an unsealed visit cannot be removed');
set local role authenticated;
select is(pg_temp.day('2026-10-02',25)->>'reason','pending','the internal record can still be reviewed');
select is(pg_temp.day('2026-10-02',26)->>'workedSeconds','5400','the actual provider still has the original 90 minutes');
select pg_temp.login(3);
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(27),'test')$$,
 '42501','staff_denied','a member without staff permissions cannot remove a roster entry');
select pg_temp.login(4);
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(27),'test')$$,
 '42501','attendance_denied','the manager of another office cannot remove a roster entry');
select pg_temp.login(1);
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(25),'test')$$,
 'P0285','staff_history_requires_archive','the authorized writer cannot strand pending internal work');
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(26),'test')$$,
 'P0285','staff_history_requires_archive','the authorized writer cannot strand an unsealed visit');
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(27),' ')$$,
 '22023','invalid_request','a blank removal reason is rejected');
select lives_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(27),'Duplicate entry')$$,
 'an authorized roster manager can withdraw an unused entry');
select is((select count(*) from public.staffs where id=pg_temp.w(27)),0::bigint,'RLS continues to hide the withdrawn entry');
select throws_ok($$select public.soft_delete_staff_authorized(pg_temp.w(11),pg_temp.w(27),'Duplicate again')$$,
 '42501','staff_denied','a retry never extends or replaces the first removal');
reset role;
select ok((select deleted_by=pg_temp.w(1) and deletion_reason='Duplicate entry' and retention_until>=deleted_at+interval '8 years'
 from public.staffs where id=pg_temp.w(27)),'the row, actor, reason and longer retention remain intact');
select is((select count(*) from public.audit_events where organization_id=pg_temp.w(11)
 and action_type='staff.retention_started' and resource_id=pg_temp.w(27)::text and actor_id=pg_temp.w(1)),1::bigint,
 'the retention transition has a single atomic audit event');
select * from finish();
rollback;
