-- #281 / #293 T09. Ordinary internal review, independent visit
-- approval and correction via the authenticated source and work RPCs.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

create function pg_temp.w(n int) returns uuid language sql immutable as $$
 select ('28154000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.login(n int) returns void language sql as $$
 select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.w(n),'role','authenticated',
    'session_id','break-281-session-'||n)::text,true)
$$;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
 select pg_temp.w(i),pg_temp.w(0),'authenticated','authenticated','break-'||i||'@example.invalid','x',now(),now(),now()
 from generate_series(1,2) i;
insert into public.profiles(id,name) select pg_temp.w(i),'Synthetic manager '||i from generate_series(1,2) i
 on conflict(id) do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 select 'break-hash-'||i,'break-281-session-'||i,pg_temp.w(i),now(),now()+interval '1 hour' from generate_series(1,2) i;
insert into public.organizations(id,name)
 select pg_temp.w(i),'Synthetic office '||i from generate_series(11,12) i;
insert into public.organization_members(organization_id,user_id,role)
 select pg_temp.w(i),pg_temp.w(n),'owner' from generate_series(11,12) i cross join generate_series(1,2) n;
insert into public.staffs(id,organization_id,user_id,name)
 values(pg_temp.w(21),pg_temp.w(11),pg_temp.w(1),'Synthetic employee'),
       (pg_temp.w(22),pg_temp.w(12),pg_temp.w(1),'Synthetic employee in B'),
       (pg_temp.w(23),pg_temp.w(11),null,'Different employee');
insert into public.clients(id,organization_id,name) values(pg_temp.w(30),pg_temp.w(11),'Synthetic client');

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
create function pg_temp.visit(d date)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
 result:=public.save_report_versioned(p_organization_id=>pg_temp.w(11),p_report_id=>null,p_client_id=>pg_temp.w(30),
   p_shift_id=>null,p_segment_id=>null,p_start_at=>(d+time '12:15') at time zone 'Asia/Tokyo',
   p_end_at=>(d+time '12:30') at time zone 'Asia/Tokyo',p_status=>'pending',p_values=>'{"note":"Private care note"}',
   p_expected_version=>0,p_idempotency_key=>gen_random_uuid(),p_session_id=>'break-281-session-1',
   p_actual_staffs=>jsonb_build_array(jsonb_build_object('staff_id',pg_temp.w(21))));
 -- Simulate the separate approval request after the complete save.
 perform set_config('care_record.skip_version','off',true);
 return result;
end $$;

grant execute on function pg_temp.w(int),pg_temp.login(int),pg_temp.day(date,int,boolean),
  pg_temp.event(date,jsonb,int,boolean),pg_temp.add_time(date,int,int,int,boolean),
  pg_temp.settings(jsonb),pg_temp.seal(date,date,int,text),pg_temp.submit_internal(timestamptz,timestamptz,numeric,int),
  pg_temp.review_internal(date,text,jsonb,int),pg_temp.visit(date) to authenticated;

create function pg_temp.approve_break(d date,rec text) returns text language sql as $$
 select pg_temp.review_internal(d,rec,jsonb_build_object('verb','approve','breaks',
   jsonb_build_array(jsonb_build_object('startAt',d||'T12:00:00+09:00','endAt',d||'T13:00:00+09:00'))))->>'status'
$$;
grant execute on function pg_temp.approve_break(date,text) to authenticated;

select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_day_input(uuid,uuid,date,boolean)','execute')
    or has_function_privilege(r,'private.attendance_employer_day(uuid,uuid,date)','execute')
    or has_function_privilege(r,'private.attendance_present_day(uuid,uuid,date,boolean,boolean)','execute')),
 'source, aggregate and presentation routines remain private');
set local role authenticated;
select pg_temp.login(1);
select is(pg_temp.settings('{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01",
 "weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status','applied','ordinary work rule saved');
select set_config('work.break',pg_temp.submit_internal('2026-09-01 09:00+09','2026-09-01 18:00+09',8),true);
select is(pg_temp.review_internal('2026-09-01',current_setting('work.break'),
  '{"verb":"approve","breaks":[{"startAt":"2026-09-01T12:00:00+09:00","endAt":"2026-09-01T13:00:00+09:00"}]}')->>'status',
  'applied','approved one hour internal break');
select is(pg_temp.day('2026-09-01')->>'workedSeconds','28800','no overlap yet');
select is(pg_temp.seal('2026-09-01','2026-09-02')->>'status','applied','original 8h period sealed');
select set_config('work.visit',pg_temp.visit('2026-09-01')::text,true);
select is(pg_temp.day('2026-09-01')->>'reason','pending','pending visit is not yet a conflicting fact');
select public.transition_reports_authorized(pg_temp.w(11),array[(current_setting('work.visit')::jsonb->>'recordId')::uuid],'approve');
select is(pg_temp.day('2026-09-01')->>'workedSeconds','29700','approved visit interrupts break for 15 minutes');
select ok(pg_temp.day('2026-09-01') @>
 '{"status":"held","reason":"interrupted_break","visitSeconds":900,"internalSeconds":28800,
   "restSeconds":2700,"interruptedBreaks":[[44100,45000]]}'::jsonb,
 'only 45 distinct rest minutes remain, with the disputed quarter hour identified');
select is((select x->>'breaks' from jsonb_array_elements(pg_temp.day('2026-09-01')->'sources') x
 where x->>'kind'='internal'),'3600','the original hour remains in the source evidence');
select is(pg_temp.seal('2026-09-01','2026-09-02',21,'cannot reconcile by resealing')->>'reason',
 'interrupted_break','an earlier close cannot be reused or replaced while the conflict remains');
select is(public.rerun_attendance_calculation(pg_temp.w(11),pg_temp.w(21),'2026-09-01','time',gen_random_uuid())
 #>>'{periods,0,reason}','interrupted_break','same hold through the registered recalculation target');
select is(pg_temp.add_time('2026-09-01',32400,36000,23)->>'status','applied','different employee works normally');
select is(pg_temp.seal('2026-09-01','2026-09-02',23)->>'status','applied','different employee can close');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-09-01','2026-09-02') @>
 '{"status":"held","reason":"interrupted_break","closeId":null}'::jsonb,'payroll also holds the stale seal');

-- Correct the source through the ordinary return path. Both original
-- and revised intervals are retained. The visit must still count once.
set local role authenticated;
select is(pg_temp.review_internal('2026-09-01',current_setting('work.break'),
 '{"verb":"remand","reason":"Check the interruption"}')->>'status','applied','return the original for correction');
select ok(pg_temp.day('2026-09-01') @> '{"workedSeconds":900,"restSeconds":0,"interruptedBreaks":[]}'::jsonb,
 'a remanded record supplies neither work nor breaks');
select is(pg_temp.review_internal('2026-09-01',current_setting('work.break'),
 '{"verb":"resubmit","startAt":"2026-09-01T09:00:00+09:00","endAt":"2026-09-01T18:00:00+09:00",
   "hours":8.25,"reason":"Confirmed the work during lunch"}')->>'status','applied','resubmit the corrected work');
select is(pg_temp.review_internal('2026-09-01',current_setting('work.break'),
 '{"verb":"approve","breaks":[{"startAt":"2026-09-01T12:00:00+09:00","endAt":"2026-09-01T12:15:00+09:00"},
 {"startAt":"2026-09-01T12:30:00+09:00","endAt":"2026-09-01T13:00:00+09:00"}]}')->>'status',
 'applied','confirm only the actual two rest intervals');
select ok(pg_temp.day('2026-09-01') @> '{"status":"ready","workedSeconds":29700,"restSeconds":2700,
 "interruptedBreaks":[],"visitSeconds":900,"internalSeconds":28800}'::jsonb,'the source correction restores exactly 495 minutes');
select is(pg_temp.seal('2026-09-01','2026-09-02',21,'confirmed the actual breaks')->>'status','applied',
 'the corrected work can close');
select is(public.rerun_attendance_calculation(pg_temp.w(11),pg_temp.w(21),'2026-09-01','time',gen_random_uuid())
 #>>'{periods,0,workedSeconds}','29700','the same target now rereads the actual seconds');
reset role;
select ok(private.attendance_period_basis(pg_temp.w(11),pg_temp.w(21),'2026-09-01','2026-09-02') @>
 '{"status":"ready","workedSeconds":29700,"dailySeconds":900}'::jsonb,'T09 reaches payroll with 15 daily overtime minutes');
select is((select snapshot->>'workedSeconds' from private.attendance_period_closes
 where staff_id=pg_temp.w(21) and period_start='2026-09-01' and prior_id is null),'28800','the old 480 minutes stay immutable');

-- Two copies of the same interval cannot create twice the break or twice
-- the paid time. A later supplemental second has its own proof.
set local role authenticated;
select is(pg_temp.approve_break('2026-09-02',pg_temp.submit_internal('2026-09-02 09:00+09','2026-09-02 18:00+09',8)),
 'applied','first full break');
select is(pg_temp.approve_break('2026-09-02',pg_temp.submit_internal('2026-09-02 09:00+09','2026-09-02 18:00+09',8)),
 'applied','a second source with the same rest');
select ok(pg_temp.day('2026-09-02') @> '{"status":"ready","restSeconds":3600,"workedSeconds":28800}'::jsonb,
 'one rest and one shift, not two');
select is(pg_temp.add_time('2026-09-02',64800,65700)->>'status','applied','independent supplemental work');
select ok(pg_temp.day('2026-09-02') @> '{"status":"ready","restSeconds":3600,"workedSeconds":29700}'::jsonb,
 'a real extension leaves the break alone');
select set_config('work.interruption',pg_temp.add_time('2026-09-02',44100,44101)->>'id',true);
select ok(pg_temp.day('2026-09-02') @> '{"status":"held","reason":"interrupted_break","restSeconds":3599,
 "workedSeconds":29701,"interruptedBreaks":[[44100,44101]]}'::jsonb,'one conflicting second never becomes free labor');
select is(pg_temp.event('2026-09-02',jsonb_build_object('verb','cancel','eventId',current_setting('work.interruption'),
  'reason','Correction of the entered time'))->>'state','cancelled','correct the supplement instead of the original');
select ok(pg_temp.day('2026-09-02') @> '{"status":"ready","restSeconds":3600,"workedSeconds":29700}'::jsonb,
 'withdrawal recovers the independent extension');
select is(pg_temp.event('2026-09-02','{"verb":"submit","kind":"break","start":57600,"end":58500,
 "reason":"Another actual break"}')->>'state','confirmed','document a separate afternoon break');
select ok(pg_temp.day('2026-09-02') @> '{"status":"ready","restSeconds":4500,"workedSeconds":28800}'::jsonb,
 'one afternoon rest and one lunch, preserving the corrected seconds');

-- Slice the rest at JST midnight and hold only the interrupted day.
select is(pg_temp.review_internal('2026-09-30',pg_temp.submit_internal('2026-09-30 23:00+09','2026-10-01 01:00+09',1.5),
 '{"verb":"approve","breaks":[{"startAt":"2026-09-30T23:45:00+09:00","endAt":"2026-10-01T00:15:00+09:00"}]}')->>'status',
 'applied','approve one break across midnight');
select is(pg_temp.event('2026-10-01','{"verb":"submit","kind":"work","start":1,"end":5,
 "reason":"Independent task during the interruption","separateDuty":true}')->>'status','applied','four real seconds after midnight');
select ok(pg_temp.day('2026-09-30') @> '{"status":"ready","workedSeconds":2700,"restSeconds":900}'::jsonb,
 'the original first day is unaffected');
select ok(pg_temp.day('2026-10-01') @> '{"reason":"interrupted_break","workedSeconds":2704,"restSeconds":896,
 "interruptedBreaks":[[1,5]]}'::jsonb,'the actual four seconds belong only to the new day');
reset role;

-- Reuse the approved employment and assignment pattern of #288. Never
-- send another office's work or break intervals to its local counterpart.
insert into private.attendance_v2_identity_employers
 values(pg_temp.w(80),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(90));
insert into private.attendance_v2_identity_people
 values(pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(91));
insert into private.attendance_v2_identity_staff
 values(pg_temp.w(82),pg_temp.w(80),pg_temp.w(81),now()-interval '8 days',now()-interval '7 days',pg_temp.w(2),pg_temp.w(92));
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
 legacy_staff_id,actor_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select k,pg_temp.w(n),pg_temp.w(80),pg_temp.w(s),pg_temp.w(o),pg_temp.w(l),pg_temp.w(a),pg_temp.w(e),'approved',
 date '2026-10-01',date '2026-11-01',
 now()-interval '7 days',now()-interval '6 days',pg_temp.w(2),pg_temp.w(93)
from (values
 ('employer',80,null::int,null::int,null::int,null::int,null::int),('staff',82,82,null,null,null,null),
 ('account',83,82,null,null,1,null),('employment',84,82,null,null,null,null),
 ('assignment',86,82,11,21,null,84),('assignment',87,82,12,22,null,84)
) x(k,n,s,o,l,a,e);
set local role authenticated;
select pg_temp.login(1);
select is(public.set_attendance_work_settings(pg_temp.w(12),gen_random_uuid(),
 public.read_attendance_work_settings(pg_temp.w(12))->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-01-01","weekStart":0,"weeklyHours":40,
 "premiumStart":1,"holiday":0}')->>'status','applied','second office records its own policy');
select is(pg_temp.approve_break('2026-10-05',pg_temp.submit_internal('2026-10-05 09:00+09','2026-10-05 18:00+09',8)),
 'applied','A approves lunch');
select is(public.record_attendance_event(pg_temp.w(12),pg_temp.w(22),'2026-10-05',gen_random_uuid(),
  public.read_attendance_work(pg_temp.w(12),'2026-10-05','2026-10-06',false,pg_temp.w(22)::text)#>>'{staff,0,days,0,pin}',
  false,'{"verb":"submit","kind":"work","start":44100,"end":45000,"reason":"Other office"}')->>'status',
 'applied','B confirms 15 minutes');
select ok(pg_temp.day('2026-10-05') @> '{"status":"ready","restSeconds":3600,"workedSeconds":28800,
 "interruptedBreaks":[]}'::jsonb,'local details do not infer the other assignment');
select ok(public.read_attendance_work(pg_temp.w(12),'2026-10-05','2026-10-06',false,pg_temp.w(22)::text)
 #>'{staff,0,days,0}' @> '{"status":"ready","restSeconds":0,"workedSeconds":900,"interruptedBreaks":[]}'::jsonb,
 'no A information appears in B');
select is(pg_temp.seal('2026-10-05','2026-10-06')->>'reason','employer_conflict',
 'the internal employer calculation holds the conflicting day');
reset role;
select is(private.attendance_employer_day(pg_temp.w(12),pg_temp.w(22),'2026-10-05')->>'reason',
 'employer_conflict','reversing the offices does not change the outcome');
select * from finish();
rollback;
