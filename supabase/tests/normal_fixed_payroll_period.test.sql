-- #281 / #301. An adjacent cutoff change cannot make a completed
-- period unreadable, unpublished or ineligible for its first issuance.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();
select gen_random_uuid() as actor, gen_random_uuid() as office, gen_random_uuid() as staff \gset
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at)
values (:'actor','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'payroll-cutoff@example.invalid',now(),now(),now());
insert into public.profiles(id,name) values(:'actor','合成 職員') on conflict(id) do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values ('payroll-cutoff-hash','payroll-cutoff-session',:'actor',now(),now()+interval '1 hour');
insert into public.organizations(id,name) values (:'office','合成 事業所');
insert into public.organization_members(organization_id,user_id,role) values(:'office',:'actor','owner');
insert into public.staffs(id,organization_id,name,user_id) values(:'staff',:'office','合成 職員',:'actor');
select set_config('test.office',:'office',true),set_config('test.staff',:'staff',true);
select set_config('request.jwt.claims',json_build_object('sub',:'actor','role','authenticated',
 'session_id','payroll-cutoff-session')::text,true);

create function pg_temp.org() returns uuid language sql as $$ select current_setting('test.office')::uuid $$;
create function pg_temp.staff() returns uuid language sql as $$ select current_setting('test.staff')::uuid $$;
create function pg_temp.contract() returns uuid language sql as $$
 select (public.read_payroll_terms(pg_temp.org())#>>'{staff,0,terms,0,contractId}')::uuid
$$;
create function pg_temp.rate(yen int) returns jsonb language sql as $$
 select '{"source":"internal","closingDay":15,"shortMonth":"hold","unit":"hour","visitYen":null,
   "internalYen":null,"supplementYen":null,"premiumBasisYen":null,"premiumBps":[null,null,null,null],
   "leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}'::jsonb
   ||jsonb_build_object('baseYen',yen::text)
$$;
create function pg_temp.input_day(d date) returns text language plpgsql as $$
declare source_id uuid; pin text;
begin
  source_id:=(public.save_internal_work_idempotent(pg_temp.org(),pg_temp.staff(),gen_random_uuid(),
    'Training','meeting',(d+time '09:00') at time zone 'Asia/Tokyo',
    (d+time '10:00') at time zone 'Asia/Tokyo',1,'')->>'id')::uuid;
  pin:=public.read_attendance_internal(pg_temp.org(),d,d+1,pg_temp.staff())#>>'{0,pin}';
  return public.review_attendance_internal(pg_temp.org(),pg_temp.staff(),source_id,gen_random_uuid(),pin,
    '{"verb":"approve","breaks":[]}')->>'status';
end $$;
create function pg_temp.seal(a date) returns text language sql as $$
 select public.close_attendance_period(pg_temp.org(),pg_temp.staff(),a,'2026-12-16',
   public.read_attendance_work(pg_temp.org(),a,'2026-12-16',false,pg_temp.staff()::text)#>>'{staff,0,period,pin}',
   gen_random_uuid())->>'status'
$$;
create function pg_temp.card() returns jsonb language sql as $$
 select public.read_payroll_target(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),'2026-11-16','2026-12-16')
$$;
create function pg_temp.act(verb text,request uuid default gen_random_uuid(),shown jsonb default pg_temp.card())
returns jsonb language sql as $$
 select public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),'2026-11-16','2026-12-16',
    verb,shown->>'pin',(shown#>>'{history,0,id}')::uuid,request)
$$;
create function pg_temp.issue() returns jsonb language sql as $$
 select public.download_payroll_statement(pg_temp.org(),pg_temp.staff(),(c#>>'{history,0,id}')::uuid,true,
    (c#>>'{history,1,issueId}')::uuid,gen_random_uuid()) from pg_temp.card() c
$$;
create function pg_temp.rate_change(a date,b date,prior uuid,cutoff int,yen int default 1200,
  successor uuid default null,nonce uuid default gen_random_uuid()) returns jsonb language sql as $$
 select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),prior,a,b,
    case when successor is null then policy else jsonb_build_object('policy',policy,'nextTerm',successor) end,
    'Updated contract',nonce)
 from (select pg_temp.rate(yen)||jsonb_build_object('closingDay',cutoff) policy) p
$$;
grant execute on function pg_temp.rate_change(date,date,uuid,int,int,uuid,uuid),pg_temp.org(),pg_temp.staff(),pg_temp.contract(),pg_temp.rate(int),
  pg_temp.input_day(date),pg_temp.seal(date),pg_temp.card(),pg_temp.act(text,uuid,jsonb),pg_temp.issue() to authenticated;

set local role authenticated;
select public.set_attendance_office(:'office',0,true,false,true);
select public.set_attendance_staff(:'office',:'staff',0,0,'2026-12-14',null,null,false,false,false,false) as hire1 \gset
select is(public.set_attendance_work_settings(:'office',gen_random_uuid(),public.read_attendance_work_settings(:'office')->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-12-14","weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status',
 'applied','rules from start of employment');
select is(public.save_payroll_terms(:'office',:'staff',null,null,'2026-11-16',null,pg_temp.rate(1200),null,gen_random_uuid())->>'status',
 'recorded','ordinary hourly terms');
select is(pg_temp.input_day('2026-12-14'),'applied','first approved original');
select is(pg_temp.input_day('2026-12-15'),'applied','second approved original');
select public.read_attendance_internal(:'office','2026-12-14','2026-12-16',:'staff') as originals \gset
select is(pg_temp.seal('2026-12-14'),'applied','seal both days');
select is(pg_temp.card()#>>'{detail,gross}','2400','original two hours');
select is(pg_temp.act('review')->>'status','recorded','review original');
select is(pg_temp.act('finalize')->>'status','recorded','confirm original');

select pg_temp.card() as sealed,(public.read_payroll_terms(:'office')#>>'{staff,0,terms,0,id}')::uuid as initial_term \gset
select is(:'sealed'::jsonb->>'state','finalized','the first edition is final and private');
select is(:'sealed'::jsonb#>>'{history,0,issueId}',null::text,'no issuance yet');

-- No direct overlap. These changes would nevertheless make a saved
-- statement fail payroll_plan with period or transition on its next use.
reset role;
select count(*) as receipts from private.attendance_v2_dependency_receipts
 where organization_id=:'office' and source_kind='payroll-rate' \gset
set local role authenticated;
select '{"status":"held","reason":"fixed-period"}'::jsonb as fixed \gset
select is(pg_temp.rate_change('2026-12-16',null,:'initial_term',0),:'fixed'::jsonb,
 'a second December cut-off cannot swallow the 15th');
select is(pg_temp.rate_change('2026-12-20',null,:'initial_term',20),:'fixed'::jsonb,
 'the day of the proposed cut-off is included');
select is(pg_temp.rate_change('2026-12-31',null,:'initial_term',0),:'fixed'::jsonb,
 'one day is sufficient to add a month-end cut-off');
select is(pg_temp.rate_change('2026-10-01','2026-11-16',:'initial_term',10),:'fixed'::jsonb,
 'a prepend cannot extend the start of the finalized period');
select is(pg_temp.rate_change('2026-10-01','2026-11-16',:'initial_term',20),:'fixed'::jsonb,
 'a prepend cannot move the preceding cut-off past the start');
select is(pg_temp.rate_change('2026-11-16',null,:'initial_term',20),:'fixed'::jsonb,
 'a direct change of an overlapping cut-off is still held');
reset role;
select is((select count(*) from private.attendance_v2_statement_terms where organization_id=:'office'),1::bigint,
 'held proposals write no versions');
select is((select count(*) from private.attendance_v2_dependency_receipts
 where organization_id=:'office' and source_kind='payroll-rate'),:'receipts'::bigint,
 'held proposals generate no recalculation');
set local role authenticated;
select is(pg_temp.card(),:'sealed'::jsonb,'saved private detail, history and action pin remain usable');

-- Controls for the exact boundary. Keep changes out of subsequent cases.
savepoint isolated;
select pg_temp.rate_change('2026-10-01','2026-11-16',:'initial_term',15)->>'status' as prepended \gset
select pg_temp.card()->>'state' as state \gset
rollback to isolated;
select is(:'prepended'::text,'recorded','older matching rate remains admissible');
select is(:'state'::text,'finalized','compatible preceding cut-off keeps the finalized period');
savepoint later;
select pg_temp.rate_change('2026-12-31',null,:'initial_term',30)->>'status' as changed \gset
select pg_temp.card()->>'state' as state \gset
rollback to later;
select is(:'changed'::text,'recorded','a different December cut-off that has passed adds no second period');
select is(:'state'::text,'finalized','closed December period is unaffected');
savepoint january;
select pg_temp.rate_change('2027-01-01',null,:'initial_term',0)->>'status' as changed \gset
select pg_temp.card()->>'state' as state \gset
rollback to january;
select is(:'changed'::text,'recorded','a month-end change starting next month does not rewrite December');
select is(:'state'::text,'finalized','December still readable after a next-month change');

-- Exercise the ordinary split, replay and same-start correction paths.
select pg_temp.rate_change('2027-01-16',null,:'initial_term',15,1400)->>'id' as successor \gset
select is(pg_temp.rate_change('2026-12-16','2027-01-16',:'initial_term',0,1300,:'successor'),:'fixed'::jsonb,
 'an interim rate may not add another December cut-off');
select gen_random_uuid() as request \gset
select pg_temp.rate_change('2026-12-16','2027-01-16',:'initial_term',15,1300,:'successor',:'request') as split \gset
select is(:'split'::jsonb->>'status','recorded','price change on the day after closing is allowed');
select is(pg_temp.rate_change('2026-12-16','2027-01-16',:'initial_term',15,1300,:'successor',:'request'),
 jsonb_build_object('status','unchanged','id',:'split'::jsonb->>'id'),'same authorized request replays');
select is(pg_temp.rate_change('2026-12-16','2027-01-16',(:'split'::jsonb->>'id')::uuid,20),:'fixed'::jsonb,
 'changing the cut-off on the same effective date cannot merge months either');
select is(pg_temp.rate_change('2026-12-16','2027-01-16',(:'split'::jsonb->>'id')::uuid,15,1320)->>'status',
 'recorded','same-day price correction with a successor remains allowed');
select is(pg_temp.card(),:'sealed'::jsonb,'future prices do not invalidate the existing action');
select is(pg_temp.issue()#>>'{document,grossYen}','2400','first CSV of the original private statement');
select is(public.read_payroll_statements(:'office',null,false),'[]'::jsonb,'CSV does not publish');
select is(pg_temp.act('release',gen_random_uuid(),:'sealed')->>'status','recorded','publish the saved private edition');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2400','recipient sees original');
select pg_temp.card() as released \gset
select is(pg_temp.rate_change('2026-11-16',null,:'initial_term',15,1250)->>'status','recorded',
 'a same-period price correction remains possible after publication');
select is(pg_temp.card()#>>'{detail,gross}','2500','corrected price applied to the original period');
select is(pg_temp.act('review')->>'status','recorded','review correction');
select is(pg_temp.act('finalize')->>'status','recorded','confirm correction');
select is(pg_temp.issue()#>>'{document,grossYenDifference}','100','CSV delta against last issued amount');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2400','private correction stays private');
select is(pg_temp.act('release')->>'status','recorded','publish the correction');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2500','recipient sees latest release');
select is(pg_temp.card()#>'{history,1}',:'released'::jsonb#>'{history,0}','original release preserved');
select * from finish();
rollback;
