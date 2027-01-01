-- #281. Restore the original joining date after a payroll correction. The
-- original close and approved work must survive, while the payroll decision
-- and any adjustment use the most recent confirmed statement as predecessor.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();
select gen_random_uuid() as actor, gen_random_uuid() as office, gen_random_uuid() as staff \gset
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,created_at,updated_at)
values (:'actor','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'payroll-reversion@example.invalid',now(),now(),now());
insert into public.profiles(id,name) values(:'actor','合成 職員') on conflict(id) do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values ('payroll-reversion-hash','payroll-reversion-session',:'actor',now(),now()+interval '1 hour');
insert into public.organizations(id,name) values (:'office','合成 事業所');
insert into public.organization_members(organization_id,user_id,role) values(:'office',:'actor','owner');
insert into public.staffs(id,organization_id,name,user_id) values(:'staff',:'office','合成 職員',:'actor');
select set_config('test.office',:'office',true),set_config('test.staff',:'staff',true);
select set_config('request.jwt.claims',json_build_object('sub',:'actor','role','authenticated',
 'session_id','payroll-reversion-session')::text,true);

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
grant execute on function pg_temp.org(),pg_temp.staff(),pg_temp.contract(),pg_temp.rate(int),
  pg_temp.input_day(date),pg_temp.seal(date),pg_temp.card(),pg_temp.act(text,uuid,jsonb),pg_temp.issue() to authenticated;

set local role authenticated;
select public.set_attendance_office(:'office',0,true,false,true);
select public.set_attendance_staff(:'office',:'staff',0,0,'2026-12-14',null,null,false,false,false,false) as hire1 \gset
select is(public.set_attendance_work_settings(:'office',gen_random_uuid(),public.read_attendance_work_settings(:'office')->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-12-14","weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status',
 'applied','rules from start of employment');
select is(public.save_payroll_terms(:'office',:'staff',null,null,'2026-12-14',null,pg_temp.rate(1200),null,gen_random_uuid())->>'status',
 'recorded','ordinary hourly terms');
select is(pg_temp.input_day('2026-12-14'),'applied','first approved original');
select is(pg_temp.input_day('2026-12-15'),'applied','second approved original');
select public.read_attendance_internal(:'office','2026-12-14','2026-12-16',:'staff') as originals \gset
select is(pg_temp.seal('2026-12-14'),'applied','seal both days');
select is(pg_temp.card()#>>'{detail,gross}','2400','original two hours');
select is(pg_temp.act('review')->>'status','recorded','review original');
select is(pg_temp.act('finalize')->>'status','recorded','confirm original');
select is(pg_temp.issue()#>>'{document,grossYen}','2400','issue original amount');
select is(pg_temp.act('release')->>'status','recorded','publish original');
select pg_temp.card() as first_card \gset

select public.set_attendance_staff(:'office',:'staff',:'hire1',0,'2026-12-15',null,null,false,false,false,false) as hire2 \gset
select is(pg_temp.card()->>'reason','unsealed','the amended joining date needs a shorter close');
select is(pg_temp.seal('2026-12-15'),'applied','seal just the remaining day');
select is(pg_temp.card()#>>'{detail,gross}','1200','corrected one hour');
select is(pg_temp.act('review')->>'status','recorded','review first correction');
select pg_temp.card() as checked_correction \gset
select is(:'checked_correction'::jsonb->>'state','reviewed','a reviewed correction remains ready to finalize');
select is(pg_temp.act('review')->>'status','unchanged','same pending correction and predecessor keep their review');
select is(pg_temp.act('finalize',gen_random_uuid(),:'checked_correction')->>'status','recorded','confirm first correction');
select is(pg_temp.issue()#>>'{document,grossYenDifference}','-1200','issue negative adjustment');
select is(pg_temp.act('release')->>'status','recorded','publish first correction');
select pg_temp.card() as second_card \gset

-- Correct the mistake through the same authorized roster action. Nothing
-- changed about the work performed or its original two-day close.
select public.set_attendance_staff(:'office',:'staff',:'hire2',0,'2026-12-14',null,null,false,false,false,false) as hire3 \gset
select is(public.read_attendance_internal(:'office','2026-12-14','2026-12-16',:'staff'),
  :'originals'::jsonb,'no original or approval was lost');
select is(pg_temp.card()->'detail',:'first_card'::jsonb->'detail','same hours, rates and two-day seal');
select is(pg_temp.card()->>'state','candidate','old review cannot confirm a later correction');
select isnt(pg_temp.card()->>'pin',:'first_card'::jsonb->>'pin','a fresh review identifies the changed predecessor');
select is(pg_temp.act('finalize')->>'reason','review','confirmation requires a new review');
select is(pg_temp.act('review')->>'status','recorded','review restoration');
select pg_temp.card() as shown,gen_random_uuid() as request \gset
select is(pg_temp.act('finalize',:'request',:'shown')->>'status','recorded','confirm restoration');
select is(pg_temp.act('finalize',:'request',:'shown')->>'status','unchanged','replay after lost result');
select is(pg_temp.act('finalize',gen_random_uuid(),:'shown')->>'status','unchanged','same edition in a second tab');
select is(pg_temp.card()->>'state','finalized','the restored statement is current and private');
select is(pg_temp.card()#>>'{history,0,revision}','3','exactly three editions');
select is(pg_temp.card()#>>'{history,0,difference}','1200','change from the immediately previous edition');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','1200','earlier publication stays visible');
select is(pg_temp.issue()#>>'{document,grossYenDifference}','1200','positive adjustment from last issue');
select is(pg_temp.act('release')->>'status','recorded','publish restoration');
select is(pg_temp.card()->>'state','published','publication does not itself create another candidate');
select is(pg_temp.act('review')->>'status','unchanged','rechecking the latest evidence does not start an edition');
select is(pg_temp.act('finalize')->>'status','unchanged','same evidence cannot create a fourth statement');
select is(pg_temp.act('release')->>'status','unchanged','publication is idempotent');
select is(pg_temp.act('finalize',gen_random_uuid(),:'first_card')->>'reason','stale','a stale tab has the wrong predecessor');
select is(pg_temp.card()#>'{history,1}',:'second_card'::jsonb#>'{history,0}','second edition intact');
select is(pg_temp.card()#>'{history,2}',:'first_card'::jsonb#>'{history,0}','first edition intact');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2400','payee reads restored amount');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,difference}','1200','employee sees publication difference');
select is(jsonb_array_length(public.read_payroll_statements(:'office',null,false)),3,'all three publications visible');

-- Return to the second amount. The payroll predecessor changed again,
-- so this is another correction even though both work closes already exist.
select public.set_attendance_staff(:'office',:'staff',:'hire3',0,'2026-12-15',null,null,false,false,false,false);
select is(pg_temp.card()->'detail',:'second_card'::jsonb->'detail','reuse the one-day work evidence');
select is(pg_temp.card()->>'state','candidate','a new correction is never self-confirming');
select is(pg_temp.act('finalize',gen_random_uuid(),:'checked_correction')->>'reason','stale',
  'prior difference review cannot be replayed for a later correction');
select is(pg_temp.act('review')->>'status','recorded','review against the restored edition');
select is(pg_temp.act('finalize')->>'status','recorded','subsequent corrections also work');
select is(pg_temp.card()#>>'{history,0,revision}','4','correct successor number');
select is(pg_temp.card()#>>'{history,0,difference}','-1200','correct successor difference');
select is(pg_temp.card()->>'state','finalized','the new edition stays private until explicitly released');
select is(jsonb_array_length(public.read_payroll_statements(:'office',null,false)),3,
  'the private correction does not publish automatically');

select * from finish();
rollback;
