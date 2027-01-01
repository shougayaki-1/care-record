-- #281. A late hourly rate between two already known rates. All pay
-- operations, including the first and corrected statements, use Web RPCs.
begin;
create extension if not exists pgtap with schema extensions;
set search_path to public, extensions;
select no_plan();
select gen_random_uuid() as actor, gen_random_uuid() as office, gen_random_uuid() as staff \gset
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
values (:'actor','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 'interim-rate@example.invalid','x',now(),now(),now());
insert into public.profiles(id,name) values(:'actor','合成 職員') on conflict(id) do nothing;
insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
 values ('interim-rate-hash','interim-rate-session',:'actor',now(),now()+interval '1 hour');
insert into public.organizations(id,name) values (:'office','合成 事業所');
insert into public.organization_members(organization_id,user_id,role) values(:'office',:'actor','owner');
insert into public.staffs(id,organization_id,name,user_id) values(:'staff',:'office','合成 職員',:'actor');
select set_config('test.office',:'office',true),set_config('test.staff',:'staff',true);
select set_config('request.jwt.claims',json_build_object('sub',:'actor','role','authenticated',
 'session_id','interim-rate-session')::text,true);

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
create function pg_temp.change(a date,b date,yen int,prior uuid,following uuid default null,
                               request uuid default gen_random_uuid()) returns jsonb language sql as $$
 select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),prior,a,b,
   case when following is null then pg_temp.rate(yen)
        else jsonb_build_object('policy',pg_temp.rate(yen),'nextTerm',following) end,
   '合成 単価訂正',request)
$$;
create function pg_temp.card(a date) returns jsonb language sql as $$
 select public.read_payroll_target(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),a,(a+interval '1 month')::date)
$$;
create function pg_temp.act(a date,verb text) returns text language sql as $$
 select public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(),pg_temp.contract(),a,(a+interval '1 month')::date,
    verb,c->>'pin',(c#>>'{history,0,id}')::uuid,gen_random_uuid())->>'status'
   from pg_temp.card(a) c
$$;
create function pg_temp.close_days(a date,b date) returns text language plpgsql as $$
declare d date; pin text; reply jsonb;
begin
  for i in 0..(b-a)-1 loop
    d:=a+i;
    pin:=public.read_attendance_work(pg_temp.org(),d,d+1,false,pg_temp.staff()::text)#>>'{staff,0,days,0,pin}';
    reply:=public.record_attendance_event(pg_temp.org(),pg_temp.staff(),d,gen_random_uuid(),pin,false,
      case when d in ('2026-10-14','2026-10-16','2026-11-10','2026-11-16')
        then '{"verb":"submit","kind":"work","start":32400,"end":36000,"reason":"合成 研修"}'::jsonb
        else '{"verb":"submit","kind":"nonwork"}'::jsonb end);
    if reply->>'status'<>'applied' then return reply::text;end if;
  end loop;
  pin:=public.read_attendance_work(pg_temp.org(),a,b,false,pg_temp.staff()::text)#>>'{staff,0,period,pin}';
  return public.close_attendance_period(pg_temp.org(),pg_temp.staff(),a,b,pin,gen_random_uuid())->>'status';
end $$;
grant execute on function pg_temp.org(),pg_temp.staff(),pg_temp.contract(),pg_temp.rate(int),
  pg_temp.change(date,date,int,uuid,uuid,uuid),pg_temp.card(date),pg_temp.act(date,text),
  pg_temp.close_days(date,date) to authenticated;
select ok(not has_function_privilege('anon','public.save_payroll_terms(uuid,uuid,uuid,uuid,date,date,jsonb,text,uuid)','EXECUTE'),
  'anonymous caller still cannot write rates');
set local role authenticated;
select public.set_attendance_office(:'office',0,true,false,true);
select public.set_attendance_staff(:'office',:'staff',0,0,'2026-10-14',null,null,false,false,false,false);
select is(public.set_attendance_work_settings(:'office',gen_random_uuid(),public.read_attendance_work_settings(:'office')->>'pin',
 '{"kind":"rule","regime":"ordinary","effectiveFrom":"2026-10-14","weekStart":1,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status',
 'applied','rules from start of employment');
select pg_temp.change('2026-10-14',null,1200,null)->>'id' as first_id \gset
select pg_temp.change('2026-11-16',null,1400,:'first_id')->>'id' as next_id \gset
select is(pg_temp.close_days('2026-10-14','2026-10-16'),'applied','seal employment segment');
select is(pg_temp.close_days('2026-10-16','2026-11-16'),'applied','seal rate change period once');
select is(pg_temp.close_days('2026-11-16','2026-12-16'),'applied','seal next period');
select is(pg_temp.act(a,'review'),'recorded','review '||a) from (values
 ('2026-09-16'::date),('2026-10-16'),('2026-11-16')) periods(a);
select is(pg_temp.act(a,'finalize'),'recorded','finalize '||a) from (values
 ('2026-09-16'::date),('2026-10-16'),('2026-11-16')) periods(a);
select is(pg_temp.act('2026-10-16','release'),'recorded','publish before correction');
select is(pg_temp.card('2026-10-16')#>>'{history,0,detail,gross}','2400','original two hours');
select pg_temp.card('2026-09-16') as before_card,pg_temp.card('2026-11-16') as after_card,
  pg_temp.card('2026-10-16') as original,gen_random_uuid() as request \gset

-- Stale predecessor, stale successor and intervening appends must not overwrite
-- a different change. A request without a bounded interval is never a split.
select is(pg_temp.change('2026-11-10',null,1300,:'first_id',:'next_id')->>'reason','invalid','no implicit end');
select is(pg_temp.change('2026-11-10','2026-11-17',1300,:'first_id',:'next_id')->>'reason','gap','do not change successor');
select is(pg_temp.change('2026-11-10','2026-11-15',1300,:'first_id',:'next_id')->>'reason','gap','no accidental gap');
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id')->>'reason','stale','both neighbours are required');
select is(public.save_payroll_terms(:'office',:'staff',pg_temp.contract(),:'first_id','2026-11-10','2026-11-16',
 jsonb_build_object('policy',pg_temp.rate(1300),'nextTerm',:'next_id'::uuid,'other','extra'),'合成',gen_random_uuid())->>'reason',
 'invalid','unexpected envelope keys rejected');
savepoint neighbour;
select pg_temp.change('2026-11-16',null,1450,:'next_id');
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',:'next_id')->>'reason','stale','next version changed');
rollback to neighbour;
select pg_temp.change('2026-10-14','2026-11-13',1200,:'first_id')->>'id' as shorter \gset
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',:'next_id')->>'reason','stale','previous version changed');
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'shorter',:'next_id')->>'reason','gap','do not span a real gap');
select is(pg_temp.change('2026-11-10','2026-11-13',1300,:'shorter',:'next_id')->>'status','recorded','respect earlier expiration');
select is(pg_temp.card('2026-10-16')->>'reason','gap','remaining gap prevents calculation');
select public.read_payroll_terms(:'office')#>>'{staff,0,terms,1,id}' as shortened_id \gset
select is(pg_temp.change('2026-11-13','2026-11-16',1300,:'shortened_id',:'next_id')->>'status',
 'recorded','can explicitly supply the missing term');
select is(pg_temp.card('2026-10-16')#>>'{detail,gross}','2500','candidate only after gap filled');
rollback to neighbour;
select pg_temp.change('2026-11-11','2026-11-16',1250,:'first_id',:'next_id');
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',:'next_id')->>'reason','stale','new intervening version');
rollback to neighbour;

select pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',:'next_id',:'request')->>'id' as inserted_id \gset
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',:'next_id',:'request'),
  jsonb_build_object('status','unchanged','id',:'inserted_id'::uuid),'retry reuses the same immutable version');
select is(pg_temp.change('2026-11-10','2026-11-16',1300,:'first_id',gen_random_uuid(),:'request')->>'reason',
 'stale','request identity binds successor');
select is(jsonb_array_length(public.read_payroll_terms(:'office')#>'{staff,0,terms}'),3,'one insertion only');
select is(public.read_payroll_terms(:'office')#>'{staff,0,terms,1,policy}',pg_temp.rate(1300),'no transport fields in policy');
select is(pg_temp.card('2026-09-16'),:'before_card'::jsonb,'prior approved version and pin unchanged');
select is(pg_temp.card('2026-11-16'),:'after_card'::jsonb,'next approved version and pin unchanged');
select is(pg_temp.card('2026-10-16')->>'state','candidate','new review required on affected period');
select is(pg_temp.card('2026-10-16')#>>'{detail,seal}',:'original'::jsonb#>>'{detail,seal}','same work close');
select is(pg_temp.card('2026-10-16')#>>'{detail,gross}','2500','only the second hour changed');
select is(pg_temp.act('2026-10-16','finalize'),'held','cannot skip re-review');
select is(pg_temp.act('2026-10-16','review'),'recorded','review correction');
select is(pg_temp.act('2026-10-16','finalize'),'recorded','confirm correction');
select is(pg_temp.card('2026-10-16')#>'{history,1}',:'original'::jsonb#>'{history,0}','original statement evidence intact');
select is(pg_temp.card('2026-10-16')#>>'{history,0,difference}','100','difference after correction');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2400','unreleased correction remains private');
select is(pg_temp.act('2026-10-16','release'),'recorded','publish correction');
select is(public.read_payroll_statements(:'office',null,false)#>>'{0,detail,gross}','2500','public version read after publish');
reset role;
select * from finish();
rollback;
