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
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'issue288-' || n || '@example.invalid', 'x', now(), now(), now() FROM generate_series(1,3) n;
INSERT INTO public.profiles (id, name)
SELECT ('28800000-0000-4000-8000-00000000000' || n)::uuid, 'Synthetic actor ' || n FROM generate_series(1,3) n ON CONFLICT (id) DO NOTHING;
INSERT INTO public.organizations (id, name) VALUES
 ('28800000-0000-4000-8000-000000000011', 'Synthetic org A'),
 ('28800000-0000-4000-8000-000000000012', 'Synthetic org B');
INSERT INTO public.organization_members (organization_id, user_id, role) VALUES
 ('28800000-0000-4000-8000-000000000011', '28800000-0000-4000-8000-000000000001', 'owner'),
 ('28800000-0000-4000-8000-000000000012', '28800000-0000-4000-8000-000000000001', 'owner'),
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
SELECT 'issue288-hash-' || n, 'issue288-session-' || n, ('28800000-0000-4000-8000-00000000000' || n)::uuid, now(), now() + interval '1 hour' FROM generate_series(1,3) n;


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
select is(pg_temp.add_time('2026-10-29',36000,39600,21,true)->>'reason','nonwork_conflict',
 'new work cannot silently overwrite no-work evidence');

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
select is(pg_temp.event('2026-10-19',jsonb_build_object('verb','cancel','reason','withdrawal',
 'eventId',pg_temp.day('2026-10-19')#>>'{history,0,id}'))->>'state','cancelled','leave cancellation is an appended decision');
select is(pg_temp.day('2026-10-19')#>>'{lots,0,remaining}','960','exact balance restoration');
select is(pg_temp.day('2026-10-19')->>'paidLeaveSeconds','0','reversal reflected in attendance');
reset role;
select * from finish();
rollback;
