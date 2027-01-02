BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path TO public, extensions;
SELECT no_plan();
INSERT INTO auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
SELECT ('36a00000-0000-4000-8000-00000000000'||i)::uuid,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','payroll-cycles-fixture-'||i||'@example.invalid','x',now(),now(),now()
FROM generate_series(1,7) i;
INSERT INTO public.profiles(id,name)
SELECT ('36a00000-0000-4000-8000-00000000000'||i)::uuid,'Fixture '||i FROM generate_series(1,7) i
ON CONFLICT(id) DO UPDATE SET name=excluded.name;
INSERT INTO public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
SELECT 'payroll-cycle-hash-'||i,'payroll-cycle-session-'||i,('36a00000-0000-4000-8000-00000000000'||i)::uuid,now(),now()+interval '1 hour' FROM generate_series(1,7) i;
INSERT INTO public.organizations(id,name) VALUES
  ('36b00000-0000-4000-8000-000000000001','Fixture A'),('36b00000-0000-4000-8000-000000000002','Fixture B');
INSERT INTO public.organization_members(id,organization_id,user_id,role) VALUES
 ('36c00000-0000-4000-8000-000000000001','36b00000-0000-4000-8000-000000000001','36a00000-0000-4000-8000-000000000001','owner'),
 ('36c00000-0000-4000-8000-000000000002','36b00000-0000-4000-8000-000000000001','36a00000-0000-4000-8000-000000000002','member'),
 ('36c00000-0000-4000-8000-000000000003','36b00000-0000-4000-8000-000000000002','36a00000-0000-4000-8000-000000000003','owner'),
 ('36c00000-0000-4000-8000-000000000004','36b00000-0000-4000-8000-000000000001','36a00000-0000-4000-8000-000000000004','member'),
 ('36c00000-0000-4000-8000-000000000005','36b00000-0000-4000-8000-000000000001','36a00000-0000-4000-8000-000000000005','member');
INSERT INTO public.organization_roles(id,organization_id,name,permissions) VALUES
 ('36d00000-0000-4000-8000-000000000002','36b00000-0000-4000-8000-000000000001','Existing manager',
 '{"management":{"roles":true,"accounts":true,"reports":true}}');
INSERT INTO public.organization_member_roles(organization_id,user_id,role_id) VALUES
 ('36b00000-0000-4000-8000-000000000001','36a00000-0000-4000-8000-000000000002','36d00000-0000-4000-8000-000000000002');

insert into public.staffs(id,organization_id,name,user_id) values
 ('36e00000-0000-4000-8000-000000000001','36b00000-0000-4000-8000-000000000001','同姓同名','36a00000-0000-4000-8000-000000000001'),
 ('36e00000-0000-4000-8000-000000000002','36b00000-0000-4000-8000-000000000001','同姓同名','36a00000-0000-4000-8000-000000000002'),
 ('36e00000-0000-4000-8000-000000000003','36b00000-0000-4000-8000-000000000002','別事業所','36a00000-0000-4000-8000-000000000003'),
 ('36e00000-0000-4000-8000-000000000004','36b00000-0000-4000-8000-000000000001','退職者','36a00000-0000-4000-8000-000000000004');
create function pg_temp.actor(i int) returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub','36a00000-0000-4000-8000-00000000000'||i,
    'role','authenticated','session_id','payroll-cycle-session-'||i)::text,true)
$$;
create function pg_temp.org() returns uuid language sql as $$select '36b00000-0000-4000-8000-000000000001'::uuid$$;
create function pg_temp.staff(i int) returns uuid language sql as $$select ('36e00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.member(i int) returns uuid language sql as $$select ('36c00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.who(i int) returns uuid language sql as $$select ('36a00000-0000-4000-8000-00000000000'||i)::uuid$$;
create function pg_temp.today() returns date language sql as $$select (now() at time zone 'Asia/Tokyo')::date$$;

grant execute on function pg_temp.actor(integer),pg_temp.org(),pg_temp.staff(integer),pg_temp.member(integer),
  pg_temp.who(integer),pg_temp.today() to authenticated;

-- The only pre-existing objects are normal users, roster and membership.
-- No imported grants, contracts, closes, candidates, or statements.
select ok(not has_function_privilege('anon','public.read_payroll_register(uuid,date)','EXECUTE'),'anonymous registry denied');
select ok(not has_function_privilege('authenticated','private.payroll_refresh(uuid,uuid,date,date,date)','EXECUTE'),'worker is private');
select ok(not has_function_privilege('authenticated',
 'private.payroll_legacy_publication(private.attendance_v2_statements,private.attendance_v2_statement_terms,private.attendance_v2_statement_events,uuid)',
 'EXECUTE'),'legacy publication check is internal to the authenticated reader');
select ok(not has_table_privilege('service_role','private.payroll_candidates','INSERT'),'cannot directly adopt a cache row');
select ok(not has_table_privilege('authenticated','private.attendance_v2_statements','SELECT'),'statements private');
select is((select period_start from private.payroll_cycle('2027-01-01',15,'last')),'2026-12-16','15th cutoff crosses year');
select is((select period_end from private.payroll_cycle('2027-01-01',15,'last')),'2027-01-16','cutoff + 1 is exclusive');
select is(private.payroll_due('2027-01-16','2027-01-15T14:59:59.999999+00'),false,'not before Tokyo midnight after cutoff');
select is(private.payroll_due('2027-01-16','2027-01-15T15:00:00+00'),true,'first instant on January 16 in Tokyo');
select is((select period_end from private.payroll_cycle('2028-02-01',0,'last')),'2028-03-01','leap-year end');
select is((select settled from private.payroll_cycle('2027-02-01',30,'hold')),false,'short February is not assumed');
select is((select period_start from private.payroll_cycle('2027-03-01',30,'last')),'2027-03-01','explicit short-month rule');

create function pg_temp.policy() returns jsonb language sql as $$
 select '{"source":"internal","closingDay":15,"shortMonth":"last","unit":"hour","baseYen":"1600",
  "visitYen":null,"internalYen":null,"supplementYen":null,"premiumBasisYen":null,
  "premiumBps":[2500,5000,3500,2500],"leave":"hold","leaveYen":null,"partial":"actual","rounding":"none","items":[]}'::jsonb
$$;
create function pg_temp.sample(p jsonb,facts jsonb default null) returns jsonb language sql as $$
 select private.payroll_calculation('2026-01-01','2026-01-02',1,
   jsonb_build_array(jsonb_build_object('from','2026-01-01','until','2026-01-02','policy',p)),
   '{"status":"ready","dailySeconds":36000,"additionalWeeklySeconds":0,"over60Seconds":0,"workedSeconds":64800,
   "paidLeaveSeconds":0,"days":[{"workDate":"2026-01-01","dailySeconds":36000,"additionalWeeklySeconds":0,
   "over60Seconds":0,"overtimeSeconds":36000,"holidaySeconds":0,"nightSeconds":0,"paidLeaveSeconds":0,
   "visitCount":85,"visitSeconds":36000,"internalSeconds":25200,"supplementSeconds":3600,"workedSeconds":64800}]}',facts)
$$;
create function pg_temp.monthly() returns jsonb language sql as $$
 select pg_temp.policy()||'{"unit":"month","baseYen":"220000","premiumBasisYen":"1500","items":[
  {"label":"資格","kind":"allowance","unit":"fixed","rateYen":"10000"},
  {"label":"訪問","kind":"allowance","unit":"visit","rateYen":"200"},
  {"label":"夜勤","kind":"allowance","unit":"shift","rateYen":"8000"},
  {"label":"通勤","kind":"allowance","unit":"fixed","rateYen":"8400"},
  {"label":"旅費","kind":"expense","unit":"km","rateYen":"20"}]}'
$$;
create function pg_temp.facts() returns jsonb language sql as $$
 select '{"reference":"confirmed","grossYen":null,"workedSeconds":null,"quantities":{"2026-01-01/3":4,"2026-01-01/5":1500}}'::jsonb
$$;
select ok(private.payroll_valid_policy(pg_temp.monthly()),'monthly policy');
select is(private.payroll_valid_policy(pg_temp.policy()||'{"premiumBps":[2499,null,null,null]}'),false,'no below-floor premium');
select is(private.payroll_valid_policy(pg_temp.policy()||'{"baseYen":"0.0000000000000000001"}'),false,'no rate truncation');
select is(pg_temp.sample(pg_temp.monthly())->>'reason','materials','no assumed shifts or distance');
select is(pg_temp.sample(pg_temp.monthly(),pg_temp.facts())#>>'{detail,gross}','306150','X10 exact gross excluding actual distance');
select is(pg_temp.sample(pg_temp.monthly(),pg_temp.facts())#>>'{detail,lines,6,units}','108000000000000000000000','1.5 km expense separately');
select is(pg_temp.sample(pg_temp.monthly()||'{"source":"external-confirmed"}',pg_temp.facts()||'{"grossYen":306151,"workedSeconds":64800}')->>'reason',
  'reconcile','external result must agree exactly');
select is(pg_temp.sample(pg_temp.monthly()||'{"source":"external-confirmed"}',pg_temp.facts()||'{"grossYen":306150,"workedSeconds":64800}')#>>'{detail,gross}',
  '306150','only a verified external result');
select is(pg_temp.sample(pg_temp.policy()||'{"baseYen":"1600.1"}')->>'reason','rounding','fractions held without authority');
select is(pg_temp.sample(pg_temp.policy()||'{"baseYen":"1600.1","rounding":"confirmed-final-yen-ceiling"}')#>>'{detail,gross}',
  '32803','ceil only once across all components');
select is(pg_temp.sample(pg_temp.policy()||'{"unit":"split","baseYen":null,"visitYen":"1800","internalYen":"1500","premiumBasisYen":"1600"}')->>'reason',
 'rate','missing only a used component holds');
select is(pg_temp.sample(pg_temp.policy()||'{"unit":"split","baseYen":null,"visitYen":"1800","internalYen":"1500","supplementYen":"1200","premiumBasisYen":"1600"}')#>>'{detail,gross}',
 '33700','multiple source rates with separately confirmed premium basis');
select is(pg_temp.sample(pg_temp.policy()||'{"unit":"day","premiumBasisYen":"1200"}')->>'reason',
 'attendance','no guessed day wages when the duty origin is missing');

-- Two active hourly rates in a single statutory payroll period. One fixed
-- allowance covers the whole period, even if the rate changes in the middle.
create function pg_temp.mixed_rates(change_fixed boolean) returns jsonb language sql as $$
  with days as (
    select d,d::date as day from (values ('2026-01-01'),('2026-01-02')) v(d)
  )
  select private.payroll_calculation('2026-01-01','2026-01-03',1,
    jsonb_agg(jsonb_build_object('from',day,'until',day+1,
      'policy',pg_temp.policy()||jsonb_build_object('baseYen',case when d='2026-01-01' then '1200' else '1800' end,
       'items',jsonb_build_array(jsonb_build_object('kind','allowance','unit','fixed','label','固定手当',
        'rateYen',case when change_fixed and d='2026-01-02' then '1000' else '500' end)))) order by day),
    jsonb_build_object('status','ready','dailySeconds',0,'additionalWeeklySeconds',0,'over60Seconds',0,
      'workedSeconds',7200,'paidLeaveSeconds',0,'days',
      jsonb_agg(jsonb_build_object('workDate',day,'dailySeconds',0,'additionalWeeklySeconds',0,'over60Seconds',0,
        'overtimeSeconds',0,'holidaySeconds',0,'nightSeconds',0,'paidLeaveSeconds',0,'visitCount',1,
        'visitSeconds',3600,'internalSeconds',0,'supplementSeconds',0,'workedSeconds',3600) order by day)),null)
    from days
$$;
select is(pg_temp.mixed_rates(false)#>>'{detail,gross}','3500','two hourly rates and a single fixed amount');
select is(pg_temp.mixed_rates(false)#>>'{detail,lines,0,until}','2026-01-02','first rate through day one');
select is(pg_temp.mixed_rates(false)#>>'{detail,lines,1,until}','2026-01-03','fixed amount covers both days');
select is(pg_temp.mixed_rates(false)#>>'{detail,lines,2,day}','2026-01-02','second rate effective from day two');
select is(pg_temp.mixed_rates(true)->>'reason','partial','never infer proration or pay a second fixed amount');
select is(private.payroll_calculation('2026-01-01','2026-01-02',1,
  jsonb_build_array(jsonb_build_object('from','2026-01-01','until','2026-01-02','policy',
    pg_temp.policy()||'{"leave":"hour","leaveYen":"1200"}'::jsonb)),
  '{"status":"ready","dailySeconds":3600,"additionalWeeklySeconds":3600,"over60Seconds":3600,"workedSeconds":10800,
   "paidLeaveSeconds":1800,"days":[{"workDate":"2026-01-01","dailySeconds":3600,"additionalWeeklySeconds":3600,
   "over60Seconds":3600,"overtimeSeconds":3600,"holidaySeconds":3600,"nightSeconds":3600,"paidLeaveSeconds":1800,
   "visitCount":1,"visitSeconds":3600,"internalSeconds":3600,"supplementSeconds":3600,"workedSeconds":10800}]}',
  null)#>>'{detail,gross}','7560','three base hours plus separate daily, over-60h, holiday, night and paid leave increments');

-- Exercise real, permission-checked W1 entry points with explicit nonwork.
create function pg_temp.close_days(who integer,a date,b date,worked date,split boolean)
returns text language plpgsql as $$
declare d date; pin text; response jsonb; body jsonb;
begin
  for i in 0..(b-a)-1 loop
    d:=a+i;
    pin:=public.read_attendance_work(pg_temp.org(),d,d+1,false,pg_temp.staff(who)::text)#>>'{staff,0,days,0,pin}';
    body:=case when d<>worked or worked is null then '{"verb":"submit","kind":"nonwork"}'::jsonb
      when not split then '{"verb":"submit","kind":"work","start":32400,"end":36000,"reason":"会議"}'::jsonb
      else '{"verb":"submit","kind":"work","start":32400,"end":50400,"reason":"研修"}'::jsonb end;
    response:=public.record_attendance_event(pg_temp.org(),pg_temp.staff(who),d,gen_random_uuid(),pin,false,body);
    if response->>'status'<>'applied' then return response::text;end if;
    if d=worked and split then
      pin:=public.read_attendance_work(pg_temp.org(),d,d+1,false,pg_temp.staff(who)::text)#>>'{staff,0,days,0,pin}';
      response:=public.record_attendance_event(pg_temp.org(),pg_temp.staff(who),d,gen_random_uuid(),pin,false,
        '{"verb":"submit","kind":"work","start":54000,"end":72000,"reason":"研修"}');
      if response->>'status'<>'applied' then return response::text;end if;
    end if;
  end loop;
  pin:=public.read_attendance_work(pg_temp.org(),a,b,false,pg_temp.staff(who)::text)#>>'{staff,0,period,pin}';
  response:=public.close_attendance_period(pg_temp.org(),pg_temp.staff(who),a,b,pin,gen_random_uuid());
  return coalesce(response->>'reason',response->>'status');
end $$;
create function pg_temp.contract(who integer) returns uuid language sql as $$
  select (s#>>'{terms,0,contractId}')::uuid from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s
   where (s->>'staffId')::uuid=pg_temp.staff(who)
$$;
create function pg_temp.change_rate(rate text) returns text language sql as $$
 select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),(s#>>'{terms,0,id}')::uuid,
   '2025-12-16',null,pg_temp.policy()||jsonb_build_object('baseYen',rate),'訂正',gen_random_uuid())->>'status'
  from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s where (s->>'staffId')::uuid=pg_temp.staff(1)
$$;
create function pg_temp.detail() returns jsonb language sql as $$
 select public.read_payroll_target(pg_temp.org(),pg_temp.staff(1),current_setting('test.contract')::uuid,'2025-12-16','2026-01-16')
$$;
create function pg_temp.act(verb text,request_id uuid default gen_random_uuid()) returns text language plpgsql as $$
declare card jsonb:=pg_temp.detail(); reply jsonb;
begin
 reply:=public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(1),current_setting('test.contract')::uuid,'2025-12-16','2026-01-16',
   verb,card->>'pin',(card#>>'{history,0,id}')::uuid,request_id);
 return coalesce(reply->>'reason',reply->>'status');
end $$;
create function pg_temp.issue(document uuid,new_issue boolean,base uuid default null) returns jsonb language sql as $$
 select public.download_payroll_statement(pg_temp.org(),pg_temp.staff(1),document,new_issue,base,gen_random_uuid())
$$;

grant execute on function pg_temp.policy(),pg_temp.close_days(integer,date,date,date,boolean),pg_temp.contract(integer),
 pg_temp.change_rate(text),pg_temp.detail(),pg_temp.act(text,uuid),pg_temp.issue(uuid,boolean,uuid) to authenticated;

set local role authenticated;
select pg_temp.actor(1);
select is(jsonb_array_length(public.read_payroll_register(pg_temp.org(),'2026-01-01')->'rows'),3,'all scoped roster rows before any configuration');
select is(public.read_payroll_register(pg_temp.org(),'2026-01-01')#>>'{rows,0,confirmed}',null,'unknown is not zero');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),null,null,'2025-12-16',null,pg_temp.policy(),null,gen_random_uuid())->>'reason',
 'employer','employer cannot be guessed');
select set_config('test.office',public.set_attendance_office(pg_temp.org(),0,true,false,true)::text,true);
select is(public.set_attendance_work_settings(pg_temp.org(),gen_random_uuid(),public.read_attendance_work_settings(pg_temp.org())->>'pin',
  '{"kind":"rule","regime":"ordinary","effectiveFrom":"2025-01-01","weekStart":0,"weeklyHours":40,"premiumStart":1,"holiday":0}')->>'status',
  'applied','normal work rule');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),null,null,'2025-12-16',null,pg_temp.policy(),null,
 '36e00000-0000-4000-8000-000000000101')->>'status','recorded','first rate');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),null,null,'2025-12-16',null,pg_temp.policy(),null,
 '36e00000-0000-4000-8000-000000000101')->>'status','unchanged','retry does not duplicate');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),null,null,'2025-12-16',null,pg_temp.policy(),null,
 gen_random_uuid())->>'reason','allocation','overlapping contract cannot double-count employment');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(2),null,null,'2026-01-01',null,pg_temp.policy()||'{"closingDay":0}',null,
 gen_random_uuid())->>'status','recorded','second same-name employee, end-of-month cutoff');
select is((select count(*)::int from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),'2026-01-01')->'rows') r
 where (r->>'periodEnd')::date in ('2026-01-16','2026-02-01') or r->>'reason'='terms'),3,'15th, EOM and missing employee appear together');
select set_config('test.contract',pg_temp.contract(1)::text,true);
select is(pg_temp.detail()->>'reason','unsealed','no assumption for incomplete period');
select is(pg_temp.close_days(1,'2025-12-16','2026-01-16','2026-01-05',true),'applied','ordinary user seals only the actual period');
select is(pg_temp.detail()#>>'{detail,worked}','36000','09-14 and 15-20 hours');
select is(pg_temp.detail()#>>'{detail,daily}','7200','two overtime hours');
select is(pg_temp.detail()#>>'{detail,gross}','16800','1600 hourly plus 25 percent overtime');
select is(pg_temp.detail()#>>'{detail,lines,0,until}','2026-01-16','the base line applies through the cut-off, not just the first day');
-- #304 exact canonical Web preview without saving a new rate or facts.
-- Synthetic 10h includes 2h overtime; the existing calculator must include
-- that premium (separate pure test covers 10 ordinary hours without premium).
reset role;
select jsonb_build_array((select count(*) from private.payroll_period_inputs),(select count(*) from private.payroll_candidates),
 (select count(*) from private.attendance_v2_statements),(select count(*) from private.attendance_v2_statement_events),
 (select count(*) from private.attendance_v2_statement_terms),(select count(*) from private.attendance_period_closes)) as before_rate_trial \gset
select ok(not has_function_privilege('mcp_import','public.preview_payroll_hourly_rate(uuid,uuid,uuid,date,date,text,text)','execute'),'no external trial amount permission');
set local role authenticated;
select pg_temp.actor(1);
select pg_temp.detail()->>'pin' as trial_pin \gset
select is(public.preview_payroll_hourly_rate(pg_temp.org(),pg_temp.staff(1),current_setting('test.contract')::uuid,
 '2025-12-16','2026-01-16',:'trial_pin','1700')->>'state','ready','actual closed canonical hourly preview');
select is(public.preview_payroll_hourly_rate(pg_temp.org(),pg_temp.staff(1),current_setting('test.contract')::uuid,
 '2025-12-16','2026-01-16',:'trial_pin','1700')->>'differenceYen','1050','current 10h including legal daily premium');
select is(public.preview_payroll_hourly_rate(pg_temp.org(),pg_temp.staff(1),current_setting('test.contract')::uuid,
 '2025-12-16','2026-01-16',repeat('a',64),'1700')->>'reason','stale','changed evidence not previewed');
reset role;
select is(jsonb_build_array((select count(*) from private.payroll_period_inputs),(select count(*) from private.payroll_candidates),
 (select count(*) from private.attendance_v2_statements),(select count(*) from private.attendance_v2_statement_events),
 (select count(*) from private.attendance_v2_statement_terms),(select count(*) from private.attendance_period_closes)),
 :'before_rate_trial'::jsonb,'no settings, inputs, candidate, close, statement or action records created');
set local role authenticated;
select pg_temp.actor(1);
select is(pg_temp.act('finalize'),'review','confirmation cannot be skipped');
select is(pg_temp.act('review','36e00000-0000-4000-8000-000000000102'),'recorded','owner may review own wages');
select is(pg_temp.act('review','36e00000-0000-4000-8000-000000000102'),'unchanged','review replay');
select is(pg_temp.act('finalize'),'recorded','same user finalizes separately');
select is(jsonb_array_length(pg_temp.detail()->'history'),1,'one immutable statement');
select is(public.read_payroll_statements(pg_temp.org(),null,false),'[]'::jsonb,'initially unpublished');
select set_config('test.v1',pg_temp.detail()#>>'{history,0,id}',true);
-- A correction to the same term that only changes its future exclusive
-- end must leave this period's review, issuance and publication intact.
select pg_temp.detail()->>'pin' as approved_pin,
 (select (s#>>'{terms,0,id}')::uuid from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s
   where (s->>'staffId')::uuid=pg_temp.staff(1)) as initial_terms \gset
reset role;
select count(*) as prior_notices from private.attendance_v2_dependency_receipts
  where organization_id=pg_temp.org() and worker_id=pg_temp.staff(1) and source_kind='payroll-rate' \gset
set local role authenticated;
select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),:'initial_terms',
 '2025-12-16','2026-04-01',pg_temp.policy(),'将来の終期',gen_random_uuid())->>'id' as future_end \gset
select is(pg_temp.detail()->>'pin',:'approved_pin','future-only termination keeps the accepted period');
reset role;
select is((select count(*) from private.attendance_v2_dependency_receipts
  where organization_id=pg_temp.org() and worker_id=pg_temp.staff(1) and source_kind='payroll-rate'),
  :'prior_notices'::bigint+1,'only the effective delta triggers recalculation');
select ok(exists(select from private.attendance_v2_dependency_receipts where organization_id=pg_temp.org()
  and worker_id=pg_temp.staff(1) and source_kind='payroll-rate'
  and effective_from='2026-04-01' and effective_until='infinity'),'the already closed period is outside the delta');
set local role authenticated;
select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),:'future_end',
 '2025-12-16','2026-01-16',pg_temp.policy(),'締日までの適用',gen_random_uuid())->>'id' as exact_end \gset
select is(pg_temp.detail()->>'state','finalized','a term ending at the exclusive boundary still covers the whole period');
savepoint shortened_inside_period;
select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),:'exact_end',
 '2025-12-16','2026-01-15',pg_temp.policy(),'締日当日の条件は未確認',gen_random_uuid())->>'id' as short_end \gset
select pg_temp.detail()->>'state' as shortened_state,pg_temp.act('release') as blocked_release \gset
rollback to shortened_inside_period;
select is(:'shortened_state'::text,'held','a lost day of required coverage still holds');
select isnt(:'blocked_release'::text,'recorded','missing actual terms block publication');
select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),:'exact_end',
 '2025-12-16',null,pg_temp.policy(),'継続',gen_random_uuid())->>'id' as renewed_terms \gset
select is(pg_temp.detail()->>'pin',:'approved_pin','successive future edits keep the original evidence');
select is(pg_temp.detail()#>>'{history,0,id}',current_setting('test.v1'),'the version before issuance is unchanged');
select set_config('test.file1',pg_temp.issue(current_setting('test.v1')::uuid,true)::text,true);
select is(current_setting('test.file1')::jsonb#>>'{document,grossYen}','16800','initial CSV full total');
select is(public.read_payroll_statements(pg_temp.org(),null,false),'[]'::jsonb,'CSV does not publish');
select is(pg_temp.act('release'),'recorded','explicit recipient release');
select is(public.read_payroll_statements(pg_temp.org(),'2026-01-01',false)#>>'{0,detail,gross}','16800','own published read');


-- A publication does not create external permission. Check the live
-- connector against that exact Web statement, without any formal-mode row.
savepoint check_disclosure;
reset role;
select pg_temp.org() as office,pg_temp.who(1) as payee,gen_random_uuid() as client,gen_random_uuid() as sid,
 gen_random_uuid() as consent_permit,current_setting('test.v1') as document \gset
update public.profiles set last_organization_id=:'office' where id=:'payee';
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
 values(:'client','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values(gen_random_uuid(),:'payee',:'client','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
 select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where client_id=:'client';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values(:'sid',:'payee',:'client',clock_timestamp());
select jsonb_build_object('sub',:'payee','role','mcp_import','exp',4102444800,
  'client_id',:'client','session_id',:'sid') as oauth_context \gset
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is null) as no_grant \gset
reset role;
select pg_temp.actor(1);
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(1),0,
  coalesce((select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(1)),0),
  '2025-12-16',null,null,false,false,false,false) as employment_revision \gset
insert into private.attendance_v2_mcp_permits
 (permit_id,organization_id,actor_id,membership_id,membership_role,client_id,session_id,consent_at,purpose,
  resource_id,office_version,release_event_id,grant_version,actor_consent_id,authority_id,approved_by,expires_at)
select :'consent_permit',:'office',:'payee',m.id,m.role::text,:'client',:'sid',c.granted_at,'own-payroll',
 :'document',current_setting('test.office')::bigint,r.event_id,:'employment_revision',gen_random_uuid(),gen_random_uuid(),
 pg_temp.who(2),clock_timestamp()+interval '10 minutes'
 from public.organization_members m join auth.oauth_consents c using(user_id)
 join private.attendance_v2_statement_events r on r.stage='release' and r.statement_id=:'document'
 where m.organization_id=:'office' and c.client_id=:'client';
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is null) as no_acceptance \gset
set local role authenticated;
select pg_temp.actor(1);
select (public.attendance_connector_choices(:'office',:'consent_permit','confirm')='{"state":"confirmed"}'::jsonb)
  as accepted \gset
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is not distinct from '{"grossYen":16800}'::jsonb)
 as gross_only \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',gen_random_uuid()) is null) as different_statement \gset
set local role authenticated;
select pg_temp.actor(1);
savepoint release_after_departure;
reset role;
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(1),:'employment_revision',
  coalesce((select max(version) from private.attendance_account_bindings where staff_id=pg_temp.staff(1)),0),
  '2025-12-16',pg_temp.today(),null,false,false,false,false);
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is null) as left_office \gset
rollback to release_after_departure;
savepoint disable_connector;
select public.set_attendance_office(pg_temp.org(),current_setting('test.office')::bigint,false,true,true);
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is null) as disabled_read \gset
set local role authenticated;
select pg_temp.actor(1);
select (public.attendance_connector_choices(:'office',null,'list') @> jsonb_build_array(jsonb_build_object(
 'id',:'consent_permit','confirmed',true,'stopOnly',true))) as stop_visible \gset
select (public.attendance_connector_choices(:'office',:'consent_permit','stop')='{"state":"stopped"}'::jsonb)
 as stopped \gset
select (public.attendance_connector_choices(:'office',null,'list')='[]'::jsonb) as stop_removed \gset
rollback to disable_connector;
select public.set_attendance_office(pg_temp.org(),current_setting('test.office')::bigint,true,true,true);
set local role mcp_import;
select set_config('request.jwt.claims',:'oauth_context',true) as claims \gset
select (public.read_mcp_attendance_review(:'office','own-payroll',:'document') is null) as prior_generation \gset
rollback to check_disclosure;
select ok(:'no_grant'::boolean,'Web publication alone grants no MCP rights');
select ok(:'no_acceptance'::boolean,'MCP still requires personal consent');
select ok(:'accepted'::boolean,'current recipient consents to one statement');
select ok(:'gross_only'::boolean,'the real connector releases only the published gross');
select ok(:'left_office'::boolean,'ordinary consent cannot outlive the active employment');
select ok(:'different_statement'::boolean,'current permit is not a list or a blanket grant');
select ok(:'disabled_read'::boolean and :'stop_visible'::boolean,'stopped office blocks release and preserves withdrawal');
select ok(:'stopped'::boolean and :'stop_removed'::boolean,'stopping a confirmed release is effective during suspension');
select ok(:'prior_generation'::boolean,'office policy generation invalidates old consent');

select set_config('test.issue1',pg_temp.detail()#>>'{history,0,issueId}',true);
select is(pg_temp.change_rate('1800'),'recorded','append rate correction');
select is(pg_temp.detail()->>'state','candidate','previous review not reused');
select is(pg_temp.act('finalize'),'review','changed basis needs fresh review');
select is(pg_temp.act('review'),'recorded','review correction');
select is(pg_temp.act('finalize'),'recorded','correction creates second statement');
select is(pg_temp.detail()#>>'{history,0,difference}','2100','difference retained');
select is(pg_temp.detail()#>>'{history,1,detail,gross}','16800','previous statement unchanged');
select is(jsonb_array_length(public.read_payroll_statements(pg_temp.org(),null,false)),1,'unreleased correction invisible');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,previous}','true','previous publication remains visible');
select set_config('test.v2',pg_temp.detail()#>>'{history,0,id}',true);
select is(pg_temp.issue(current_setting('test.v2')::uuid,true,null)->>'reason','stale','reject unseen issuance baseline');
select is(pg_temp.issue(current_setting('test.v2')::uuid,true,current_setting('test.issue1')::uuid)#>>'{document,grossYenDifference}',
 '2100','second issue uses first issue');
select set_config('test.issue2',pg_temp.detail()#>>'{history,0,issueId}',true);
select is(pg_temp.issue(current_setting('test.v1')::uuid,false,current_setting('test.issue1')::uuid)->'document',
 current_setting('test.file1')::jsonb->'document','identical old reprint with same record id');
select is(pg_temp.act('release'),'recorded','explicit replacement publication');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,difference}','2100','previous published difference only');
select is(pg_temp.change_rate('1400'),'recorded','second correction');
select is(pg_temp.act('review'),'recorded','fresh candidate');
select is(pg_temp.act('finalize'),'recorded','third immutable statement');
select set_config('test.v3',pg_temp.detail()#>>'{history,0,id}',true);
select is(pg_temp.issue(current_setting('test.v3')::uuid,true,current_setting('test.issue2')::uuid)->>'reason','frequency','three CSV operations per minute');

-- Scope is per target. No implicit permissions from an unrelated assignment,
-- role, self relationship, or same-name staff record.
select pg_temp.actor(2);
select is(public.read_payroll_statements(pg_temp.org(),null,false),'[]'::jsonb,'same-name user sees no statements');
select throws_ok($$select pg_temp.detail()$$,'42501',null,'legacy account-management role is insufficient');
select pg_temp.actor(3);
select throws_ok($$select pg_temp.detail()$$,'42501',null,'cross-org detail forbidden');
select throws_ok($$select pg_temp.act('review')$$,'42501',null,'cross-org adoption forbidden');
select pg_temp.actor(1);
select set_config('test.access',public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),0,
  jsonb_build_array(jsonb_build_object('permission','payroll_manage','scope','staff','targetId',pg_temp.staff(1)),
                    jsonb_build_object('permission','payroll_read','scope','staff','targetId',pg_temp.staff(2))))::text,true);
select pg_temp.actor(2);
select is(jsonb_array_length(public.read_payroll_register(pg_temp.org(),'2026-01-01')->'rows'),2,'scoped roster');
select is(jsonb_array_length(public.read_payroll_terms(pg_temp.org())->'staff'),1,'settings scoped by manage only');
select throws_ok($$select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(2),null,null,'2026-01-01',null,
    pg_temp.policy(),null,gen_random_uuid())$$,'42501',null,'read on B and manage on A never combine');
select is(pg_temp.issue(current_setting('test.v3')::uuid,true,current_setting('test.issue1')::uuid)->>'reason','stale','old reprint did not move baseline');
select is(pg_temp.issue(current_setting('test.v3')::uuid,true,current_setting('test.issue2')::uuid)#>>'{document,grossYenDifference}',
 '-4200','signed negative from last issued revision');
select is(public.read_payroll_statements(pg_temp.org(),null,false),'[]'::jsonb,'manager access is separate from payee access');
select pg_temp.actor(1);
select set_config('test.revoked',public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),current_setting('test.access')::bigint,'[]')::text,true);
select pg_temp.actor(2);
select throws_ok($$select pg_temp.issue(current_setting('test.v3')::uuid,false,null)$$,'42501',null,'no reprint after revocation');
select pg_temp.actor(1);
select is(pg_temp.detail()->>'state','finalized','release still optional');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(1),pg_temp.contract(1),
 (select (s#>>'{terms,0,id}')::uuid from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s
   where (s->>'staffId')::uuid=pg_temp.staff(1)),'2026-01-16',null,pg_temp.policy(),'次期',gen_random_uuid())->>'status',
 'recorded','future-only rate');
select is(pg_temp.detail()->>'state','finalized','future rate no new approval');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(1),0,0,null,pg_temp.today()+30,
 public.create_attendance_group(pg_temp.org(),'来月の退職予定'),false,false,false,false);
select is(pg_temp.detail()->>'state','finalized','future termination and a first group assignment do not reopen an earlier payroll');
select is(pg_temp.act('release'),'recorded','future period need not close');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,detail,gross}','14700','only genuine current payee reads after publisher rights change');

-- An unissued first edition must not become the adjustment baseline.
-- Also prove a confirmed zero is distinct from an employee with no terms.
reset role;
insert into public.staffs(id,organization_id,name) values
  (pg_temp.staff(5),pg_temp.org(),'途中入職'),(pg_temp.staff(6),pg_temp.org(),'非勤務'),
  (pg_temp.staff(7),pg_temp.org(),'契約交代'),(pg_temp.staff(8),pg_temp.org(),'給与対象外');
set local role authenticated;
select set_config('test.version5',public.set_attendance_staff(pg_temp.org(),pg_temp.staff(5),0,0,
 '2026-12-14',null,null,false,false,false,false)::text,true);
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(5),null,null,'2026-12-14',null,
 pg_temp.policy()||'{"baseYen":"1200"}',null,gen_random_uuid())->>'status','recorded','onboarding on the 14th');
select is(pg_temp.close_days(5,'2026-12-14','2026-12-16','2026-12-14',false),'applied','only the active employment segment seals');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(6),0,0,'2026-12-31',null,null,false,false,false,false);
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(6),null,null,'2026-12-31',null,
 pg_temp.policy()||'{"closingDay":0}',null,gen_random_uuid())->>'status','recorded','end of month hire');
select is(pg_temp.close_days(6,'2026-12-31','2027-01-01',null,false),'applied','explicit nonwork close');
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(6),pg_temp.contract(6),'2026-12-01','2027-01-01')#>>'{detail,gross}',
 '0','confirmed zero is 0 yen');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(8),0,0,'2026-12-31',null,null,false,true,false,false);
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(8),null,null,'2026-12-31',null,
 pg_temp.policy()||'{"closingDay":0}',null,gen_random_uuid())->>'status','recorded','payroll exclusion does not remove settings');
select ok(not exists(select from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),'2026-12-01')->'rows') s
 where (s->>'staffId')::uuid=pg_temp.staff(8)),'explicit payroll exclusion with no history is respected');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(7),0,0,'2026-12-30',null,null,false,false,false,false);
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(7),null,null,'2026-12-30','2026-12-31',
 pg_temp.policy()||'{"closingDay":0}',null,gen_random_uuid())->>'status','recorded','transition contract A');
select set_config('test.contract7',pg_temp.contract(7)::text,true);
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(7),pg_temp.contract(7),'2026-12-01','2027-01-01')->>'reason',
 'gap','a rate ending before last day of employment is not a retirement');
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(7),null,null,'2026-12-31',null,
 pg_temp.policy()||'{"closingDay":0,"baseYen":"1200"}',null,gen_random_uuid())->>'status','recorded','transition contract B');
select is((select string_agg((s->>'contractStart')||'/'||(s->>'contractEnd'),',' order by s->>'contractStart')
 from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),'2026-12-01')->'rows') s
 where (s->>'staffId')::uuid=pg_temp.staff(7)),'2026-12-30/2026-12-31,2026-12-31/2027-01-01',
 'both contracts under one nominal payroll month display their own effective dates before calculation');
select is(pg_temp.close_days(7,'2026-12-30','2026-12-31','2026-12-30',false),'applied','sealed first contract only');
reset role;
select ok((select r->>'status'='held' and r->'contractPins' ? current_setting('test.contract7')
 and r->'contractReasons' ? pg_temp.contract(7)::text
 from (select private.payroll_refresh(pg_temp.org(),pg_temp.staff(7),'2026-12-31','2026-12-01','2027-01-01') r) t),
 'a held second contract does not hide the first ready version');
set local role authenticated;
select public.rerun_attendance_calculation(pg_temp.org(),pg_temp.staff(7),'2026-12-31','payroll',gen_random_uuid());
select is((select string_agg(s->>'state',',' order by s->>'state')
 from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),'2026-12-01')->'rows') s
 where (s->>'staffId')::uuid=pg_temp.staff(7)),'candidate,held','manual rerun preserves a ready contract next to a held one');
select is(pg_temp.close_days(7,'2026-12-31','2027-01-01','2026-12-31',false),'applied','sealed second contract');
reset role;
select is((select count(*)::int from jsonb_object_keys(private.payroll_refresh(pg_temp.org(),pg_temp.staff(7),'2026-12-31',
 '2026-12-01','2027-01-01')->'contractPins')),2,'two separate pins under one cutoff after switch');
set local role authenticated;
select public.rerun_attendance_calculation(pg_temp.org(),pg_temp.staff(7),'2026-12-31','payroll',gen_random_uuid());
select is((select string_agg(s->>'state',',' order by s->>'state')
 from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),'2026-12-01')->'rows') s
 where (s->>'staffId')::uuid=pg_temp.staff(7)),'candidate,candidate','manual rerun exposes both ready contracts in the same payroll month');
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(7),pg_temp.contract(7),'2026-12-01','2027-01-01')#>>'{detail,gross}',
 '1200','second contract only covers its own day');

select set_config('test.contract5',pg_temp.contract(5)::text,true);
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),pg_temp.contract(5),
 '2026-11-16','2026-12-16')#>>'{detail,gross}','1200','no future days or calendar month closure');
do $$
declare
 card jsonb; doc uuid; v1 uuid; reply jsonb; contract uuid:=pg_temp.contract(5);
begin
 for v in 1..2 loop
  if v=2 then
    select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(5),contract,(s#>>'{terms,0,id}')::uuid,
      '2026-12-14',null,pg_temp.policy()||'{"baseYen":"1400"}','訂正',gen_random_uuid()) into reply
     from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s where (s->>'staffId')::uuid=pg_temp.staff(5);
    if reply->>'status' is distinct from 'recorded' then raise exception 'revision rejected';end if;
  end if;
  card:=public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16');
  reply:=public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16',
    'review',card->>'pin',doc,gen_random_uuid());
  if reply->>'status' is distinct from 'recorded' then raise exception 'review rejected';end if;
  reply:=public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16',
    'finalize',card->>'pin',doc,gen_random_uuid());
  if reply->>'status' is distinct from 'recorded' then raise exception 'final rejected';end if;
  card:=public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16');
  doc:=(card#>>'{history,0,id}')::uuid;
  if v=1 then v1:=doc;end if;
 end loop;
 perform set_config('test.first',v1::text,true);
 perform set_config('test.second',doc::text,true);
 perform set_config('test.pin5',card->>'pin',true);
end $$;
select is(public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(5),pg_temp.contract(5),'2026-11-16','2026-12-16',
  'release',current_setting('test.pin5'),current_setting('test.second')::uuid,gen_random_uuid())->>'reason',
  'recipient','unlinked worker may be calculated but never published by name');
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(5),current_setting('test.version5')::bigint,0,
 '2026-12-14',null,public.create_attendance_group(pg_temp.org(),'所属変更'),false,false,false,false);
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),pg_temp.contract(5),
 '2026-11-16','2026-12-16')->>'pin',current_setting('test.pin5'),'an administrative group edit preserves the final evidence');
select public.set_attendance_permissions(pg_temp.org(),pg_temp.member(2),current_setting('test.revoked')::bigint,
 jsonb_build_array(jsonb_build_object('permission','payroll_manage','scope','staff','targetId',pg_temp.staff(5))));
select pg_temp.actor(2);
select is(public.download_payroll_statement(pg_temp.org(),pg_temp.staff(5),current_setting('test.first')::uuid,
 true,null,gen_random_uuid())->>'reason','stale','old unissued statement cannot be issued');
select is(public.download_payroll_statement(pg_temp.org(),pg_temp.staff(5),current_setting('test.second')::uuid,
 true,null,gen_random_uuid())#>>'{document,grossYen}','1400','first issuance of revision 2 is the full amount');
reset role;
select is(private.payroll_refresh(pg_temp.org(),pg_temp.staff(5),'2026-12-14','2026-11-16','2026-12-16')->>'pin',
 current_setting('test.pin5'),'worker and interactive candidates agree');
select is((select count(*)::int from private.payroll_candidates where staff_id=pg_temp.staff(5)),2,'one candidate per version');
set local role authenticated;
select pg_temp.actor(1);

-- The first verified account link does not transfer previously issued pay.
-- Re-review and a separate release must be possible without editing wages.
update public.staffs set user_id=pg_temp.who(5) where id=pg_temp.staff(5);
select is(public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),pg_temp.contract(5),
 '2026-11-16','2026-12-16')->>'state','candidate','first binding makes a fresh candidate without changing the wage');
select is(public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(5),pg_temp.contract(5),'2026-11-16','2026-12-16',
 'release',current_setting('test.pin5'),current_setting('test.second')::uuid,gen_random_uuid())->>'reason','stale',
 'no automatic transfer of a previously finalized unlinked statement');
select pg_temp.actor(5);
select is(public.read_payroll_statements(pg_temp.org(),null,false),'[]'::jsonb,'nothing disclosed on first link');
select pg_temp.actor(1);
do $$
declare
  contract uuid:=pg_temp.contract(5); card jsonb; op text; reply jsonb;
begin
  foreach op in array array['review','finalize','release'] loop
    card:=public.read_payroll_target(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16');
    reply:=public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(5),contract,'2026-11-16','2026-12-16',
      op,card->>'pin',(card#>>'{history,0,id}')::uuid,gen_random_uuid());
    if reply->>'status' is distinct from 'recorded' then raise exception 'verified link failed at % (%)',op,reply->>'reason';end if;
  end loop;
end $$;
select pg_temp.actor(5);
select is(jsonb_array_length(public.read_payroll_statements(pg_temp.org(),null,false)),1,'only the explicitly published new revision');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,detail,gross}','1400','linked recipient sees the corrected amount');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,revision}','3',
  'the first public edition keeps its actual statement revision after two private revisions');
select is(public.read_payroll_statements(pg_temp.org(),null,false)#>>'{0,difference}',null,
  'a private predecessor is not used to calculate a public difference');

-- #856: reuse the actual published and two private editions above. No
-- artificial statement fixtures or monetary scope expansion.
reset role;
grant usage on schema extensions to mcp_import;
grant execute on all functions in schema extensions to mcp_import;
grant execute on function pg_temp.org() to mcp_import;
update public.profiles set last_organization_id=pg_temp.org() where id=pg_temp.who(5);
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
 values('85600000-0000-4000-8000-000000000053','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes)
 values('85600000-0000-4000-8000-000000000054',pg_temp.who(5),'85600000-0000-4000-8000-000000000053','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
 select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where id='85600000-0000-4000-8000-000000000054';
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
 values('85600000-0000-4000-8000-000000000055',pg_temp.who(5),'85600000-0000-4000-8000-000000000053',clock_timestamp());
select jsonb_build_object('sub',pg_temp.who(5),'role','mcp_import','exp',4102444800,
 'client_id','85600000-0000-4000-8000-000000000053','session_id','85600000-0000-4000-8000-000000000055') as mcp_context \gset
set local role authenticated;
select pg_temp.actor(5);
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000055','statements','allow')->>'state','allowed','explicit current recipient metadata consent');
reset role;
set local role mcp_import;
select set_config('request.jwt.claims',:'mcp_context',true);
select is(jsonb_array_length(public.read_mcp_my_overview(pg_temp.org(),'2026-12-01','2027-01-01','statements')->'rows'),1,
 'MCP metadata contains the actual released statement only');
select is(public.read_mcp_my_overview(pg_temp.org(),'2026-12-01','2027-01-01','statements')#>>'{rows,0,revision}','3',
 'MCP released edition matches Web edition');
select is((select count(*)::int from jsonb_object_keys(public.read_mcp_my_overview(pg_temp.org(),'2026-12-01','2027-01-01','statements')#>'{rows,0}')),5,
 'metadata excludes amounts, private editions, and detail');
reset role;
set local role authenticated;
select pg_temp.actor(5);
select is(public.mcp_personal_overview_choices(pg_temp.org(),'85600000-0000-4000-8000-000000000055','statements','stop')->>'state','stopped','withdraw metadata consent');
select pg_temp.actor(1);

-- #859: same actual published edition; different actor (owner).
-- Grant is separate from the recipient's #856 consent above, exact tuple
-- and OAuth session only; do not expose detail or any money.
reset role;
select pg_temp.org() as status_org,pg_temp.staff(5) as status_staff,pg_temp.contract(5) as status_contract,
 pg_temp.who(1) as status_owner,gen_random_uuid() as status_client,gen_random_uuid() as status_session \gset
update public.profiles set last_organization_id=:'status_org' where id=:'status_owner';
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,client_type,token_endpoint_auth_method)
 values(:'status_client','dynamic','http://localhost/callback','authorization_code','public','none');
insert into auth.oauth_consents(id,user_id,client_id,scopes) values(gen_random_uuid(),:'status_owner',:'status_client','openid');
insert into private.mcp_reauth_proofs(user_id,client_id,consent_granted_at,verified_at)
 select user_id,client_id,granted_at,clock_timestamp() from auth.oauth_consents where client_id=:'status_client';
insert into auth.sessions(id,user_id,oauth_client_id,created_at) values(:'status_session',:'status_owner',:'status_client',clock_timestamp());
select jsonb_build_object('sub',:'status_owner','role','mcp_import','exp',4102444800,
 'client_id',:'status_client','session_id',:'status_session') as status_context \gset
select ok(not has_function_privilege('authenticated','public.read_mcp_payroll_target_status(uuid,uuid,uuid,date,date)','execute'),'Web cannot spoof external status role');
select ok(not has_function_privilege('mcp_import','public.mcp_admin_payroll_status_choice(uuid,uuid,uuid,uuid,date,date,text)','execute'),'MCP cannot grant itself target status');
set local role authenticated;
select pg_temp.actor(1);
select public.read_payroll_target(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16') as status_web_doc \gset
select :'status_web_doc'::jsonb->>'state' as status_web, :'status_web_doc'::jsonb->>'canPublish' as status_web_can_publish,
 exists(select from jsonb_array_elements(:'status_web_doc'::jsonb->'history') h where h->>'issueId' is not null) as status_web_has_issued_history \gset
reset role;
set local role mcp_import;
select set_config('request.jwt.claims',:'status_context',true);
select throws_ok(format('select public.read_mcp_payroll_target_status(%L,%L,%L,%L,%L)',
 :'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16'),'42501',null,'owner OAuth alone cannot read');
reset role;
set local role authenticated;
select pg_temp.actor(1);
select is(public.mcp_admin_payroll_status_choice(:'status_org',:'status_session',:'status_staff',:'status_contract','2026-11-16','2026-12-16','allow')->>'state','allowed','exact Web owner consent');
reset role;
-- The real owner-generated Web request IDs of the released version,
-- captured from immutable fixture events, not fabricated result objects.
select d.statement_id as receipt_statement, d.candidate_id as receipt_candidate
 from private.attendance_v2_statements d where d.staff_id=:'status_staff' and d.contract_id=:'status_contract'
 order by d.revision desc limit 1 \gset
select e.request_id as receipt_review from private.attendance_v2_statement_events e
 where e.candidate_id=:'receipt_candidate' and e.stage='review' and e.actor_id=:'status_owner' \gset
select e.request_id as receipt_finalize from private.attendance_v2_statement_events e
 where e.statement_id=:'receipt_statement' and e.stage='finalize' and e.actor_id=:'status_owner' \gset
select e.request_id as receipt_release from private.attendance_v2_statement_events e
 where e.statement_id=:'receipt_statement' and e.stage='release' and e.actor_id=:'status_owner' \gset
-- Earlier real issuance was performed by the delegated manager, not owner.
select e.request_id as other_actor_issue from private.attendance_v2_statement_events e
 where e.statement_id=current_setting('test.second')::uuid and e.stage='issue' and e.actor_id=pg_temp.who(2) \gset
set local role mcp_import;
select set_config('request.jwt.claims',:'status_context',true);
select is(public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16')->>'state',
 :'status_web','MCP status equals actual Web state');
select is((select count(*)::int from jsonb_object_keys(public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16'))),10,'status only projection excludes amounts and detail');
select is((public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16')->>'can_publish')::boolean,
 :'status_web_can_publish'::boolean,'canonical publication eligibility equals Web, no recipient data');
select is((public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16')->>'has_issued_history')::boolean,
 :'status_web_has_issued_history'::boolean,'historical issued availability equals Web');
select is((public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16')->>'csv_issued')::boolean,
 false,'current released revision is not issued');
select is((public.read_mcp_payroll_target_status(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16')->>'has_issued_history')::boolean,
 true,'earlier issued revision remains retrievable');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','review',:'receipt_review')->>'operation','review','recorded review receipt');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','finalize',:'receipt_finalize')->>'statement_id',:'receipt_statement','recorded finalize exact statement');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','release',:'receipt_release')->>'statement_id',:'receipt_statement','recorded release exact statement');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','csv_issue',:'receipt_release'),null::jsonb,'release is not a CSV issue');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','csv_issue',:'other_actor_issue'),null::jsonb,'another actor issuance is not own operation receipt');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','materials',:'receipt_review'),null::jsonb,'review is not a materials input receipt');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','release',gen_random_uuid()),null::jsonb,'unknown request is not success');
select is((select count(*)::int from jsonb_object_keys(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','release',:'receipt_release'))),9,'receipt excludes money and raw operation contents');
select throws_ok(format('select public.read_mcp_payroll_target_status(%L,%L,%L,%L,%L)',
 :'status_org',:'status_staff',:'status_contract','2026-11-17','2026-12-16'),'42501',null,'another period denied');
select throws_ok(format('select public.read_mcp_payroll_target_status(%L,%L,%L,%L,%L)',
 :'status_org','36e00000-0000-4000-8000-000000000001',:'status_contract','2026-11-16','2026-12-16'),'42501',null,'another target denied');
reset role;
set local role authenticated;
select pg_temp.actor(1);
select is(public.mcp_admin_payroll_status_choice(:'status_org',:'status_session',:'status_staff',:'status_contract','2026-11-16','2026-12-16','stop')->>'state','stopped','exact status consent withdrawn');
reset role;
set local role mcp_import;
select set_config('request.jwt.claims',:'status_context',true);
select throws_ok(format('select public.read_mcp_payroll_target_status(%L,%L,%L,%L,%L)',
 :'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16'),'42501',null,'withdrawn status denied');
select throws_ok(format('select public.get_mcp_payroll_operation_receipt(%L,%L,%L,%L,%L,%L,%L)',
 :'status_org',:'status_staff',:'status_contract','2026-11-16','2026-12-16','release',:'receipt_release'),'42501',null,'withdrawn receipt denied');

-- Same owner, a newly selected exact target/period, known historical
-- issuance and retrieval of the original immutable statement. These
-- request IDs originate from the genuine fixture calls above.
reset role;
select pg_temp.staff(1) as status_owner_staff,current_setting('test.contract')::uuid as status_owner_contract,
 current_setting('test.v1')::uuid as receipt_original_statement \gset
select e.request_id as receipt_issue from private.attendance_v2_statement_events e
 where e.statement_id=:'receipt_original_statement' and e.stage='issue' and e.actor_id=:'status_owner' \gset
select e.request_id as receipt_retrieve from private.attendance_v2_statement_events e
 where e.statement_id=:'receipt_original_statement' and e.stage='retrieve' and e.actor_id=:'status_owner'
 order by e.recorded_at limit 1 \gset
set local role authenticated;
select pg_temp.actor(1);
select is(public.mcp_admin_payroll_status_choice(:'status_org',:'status_session',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','allow')->>'state','allowed','separate exact original period consent');
reset role;
set local role mcp_import;
select set_config('request.jwt.claims',:'status_context',true);
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','csv_issue',:'receipt_issue')->>'statement_id',:'receipt_original_statement',
 'actual CSV issuance receipt binds original immutable statement');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','csv_retrieve',:'receipt_retrieve')->>'statement_id',:'receipt_original_statement',
 'actual CSV retrieval receipt binds same immutable statement');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','csv_retrieve',:'receipt_issue'),null::jsonb,'issuance is not retrieval');
select is(public.get_mcp_payroll_operation_receipt(:'status_org',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','csv_issue',:'receipt_retrieve'),null::jsonb,'retrieval is not issuance');
reset role;
set local role authenticated;
select pg_temp.actor(1);
select is(public.mcp_admin_payroll_status_choice(:'status_org',:'status_session',:'status_owner_staff',:'status_owner_contract',
 '2025-12-16','2026-01-16','stop')->>'state','stopped','historical exact consent withdrawn');

-- One hour of actual work across two dates and two rates. The verified
-- start belongs to day 1. Day 2 still earns its own night premium.
reset role;
insert into public.staffs(id,organization_id,name) values(pg_temp.staff(9),pg_temp.org(),'日給夜勤');
create function pg_temp.night_card() returns jsonb language sql as $$
  select public.read_payroll_target(pg_temp.org(),pg_temp.staff(9),pg_temp.contract(9),'2026-11-16','2026-12-16')
$$;
create function pg_temp.night_terms(a date,b date,prior uuid) returns jsonb language sql as $$
  select public.save_payroll_terms(pg_temp.org(),pg_temp.staff(9),pg_temp.contract(9),prior,a,b,
    pg_temp.policy()||jsonb_build_object('unit','day','baseYen',case when a='2026-12-14' then '10000' else '12000' end,
      'premiumBasisYen','1200','items','[{"kind":"allowance","unit":"day","label":"勤務手当","rateYen":"500"}]'::jsonb),
    '適用開始日を確認',gen_random_uuid())
$$;
grant execute on function pg_temp.night_card(),pg_temp.night_terms(date,date,uuid) to authenticated;
set local role authenticated;
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(9),0,0,'2026-12-14',null,null,false,false,false,false);
select set_config('test.first_term',pg_temp.night_terms('2026-12-15',null,null)->>'id',true);
select is(pg_temp.night_card()->>'reason','gap','missing day before the first contractual rate is not presumed zero');
select is(pg_temp.night_terms('2026-12-14',null,current_setting('test.first_term')::uuid)->>'reason','gap',
 'cannot silently override an existing rate while inserting a missing interval');
select is(pg_temp.night_terms('2026-12-14','2026-12-15',current_setting('test.first_term')::uuid)->>'status','recorded',
 'entering the missing first day preserves this contract and the subsequent rate');
select is(public.record_attendance_event(pg_temp.org(),pg_temp.staff(9),'2026-12-14',gen_random_uuid(),
  public.read_attendance_work(pg_temp.org(),'2026-12-14','2026-12-15',false,pg_temp.staff(9)::text)#>>'{staff,0,days,0,pin}',false,
  '{"verb":"submit","kind":"work","start":84600,"end":86400,"reason":"夜勤"}')->>'status','applied','duty starts at 23:30');
select is(public.record_attendance_event(pg_temp.org(),pg_temp.staff(9),'2026-12-15',gen_random_uuid(),
  public.read_attendance_work(pg_temp.org(),'2026-12-15','2026-12-16',false,pg_temp.staff(9)::text)#>>'{staff,0,days,0,pin}',false,
  jsonb_build_object('verb','submit','kind','work','start',0,'end',1800,'reason','継続中の夜勤','continuityId',
    public.read_attendance_work(pg_temp.org(),'2026-12-14','2026-12-15',false,pg_temp.staff(9)::text)#>>'{staff,0,days,0,history,0,id}'))
  ->>'status','applied','same duty continues to 00:30');
select is(public.close_attendance_period(pg_temp.org(),pg_temp.staff(9),'2026-12-14','2026-12-16',
  public.read_attendance_work(pg_temp.org(),'2026-12-14','2026-12-16',false,pg_temp.staff(9)::text)#>>'{staff,0,period,pin}',
  gen_random_uuid())->>'status','applied','close both calendar days');
select is(pg_temp.night_card()#>>'{detail,worked}','3600','two calendar dates, one continuous hour');
select is(pg_temp.night_card()#>>'{detail,gross}','10800','one 10000 day, one 500 allowance, both 150 night premiums');
select is(pg_temp.night_card()#>>'{detail,lines,3,quantity}','0','no second base day at the later rate');
select is(pg_temp.night_card()#>>'{detail,lines,5,quantity}','0','no second day allowance');

-- Terminal period closes on yesterday in JST. Nothing on or after today
-- is filled. A partial contract uses only the two days actually employed.
select public.set_attendance_staff(pg_temp.org(),pg_temp.staff(4),0,0,pg_temp.today()-2,pg_temp.today(),null,false,false,false,false);
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(4),null,null,pg_temp.today()-2,pg_temp.today(),
 pg_temp.policy()||jsonb_build_object('unit','split','baseYen',null,'visitYen','1800','internalYen','1500','supplementYen','1200',
  'premiumBasisYen','1200','closingDay',case when extract(day from pg_temp.today())=1 then 0 else extract(day from pg_temp.today()-1)::int end),
 null,gen_random_uuid())->>'status','recorded','partial employment terms');
select is(pg_temp.close_days(4,pg_temp.today()-2,pg_temp.today(),pg_temp.today()-1,false),'applied','only two employed days');
do $$
declare
  target jsonb;
  id uuid:=pg_temp.contract(4);
  a date;
  reply jsonb;
  op text;
begin
  select (s->>'periodStart')::date into strict a
   from jsonb_array_elements(public.read_payroll_register(pg_temp.org(),date_trunc('month',(pg_temp.today()-1)::timestamp)::date)->'rows') s
   where (s->>'staffId')::uuid=pg_temp.staff(4);
  foreach op in array array['review','finalize','release'] loop
    target:=public.read_payroll_target(pg_temp.org(),pg_temp.staff(4),id,a,pg_temp.today());
    reply:=public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(4),id,a,pg_temp.today(),op,target->>'pin',
       (target#>>'{history,0,id}')::uuid,gen_random_uuid());
    if reply->>'status' is distinct from 'recorded' then
       raise exception 'former statement failed at % (%)',op,coalesce(target->>'reason',reply->>'reason'); end if;
  end loop;
end $$;
select set_config('test.former_version',(select s#>>'{former,employment}' from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s
 where (s->>'staffId')::uuid=pg_temp.staff(4)),true);
select pg_temp.actor(4);
select set_config('test.desk',public.payroll_former_desk(null,'list',null,null)->>0,true);
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'view',null,null)->>'correctionOpen','false',
  'payroll viewing does not itself authorize a dated correction');
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'correction',pg_temp.today()-1,gen_random_uuid()),null,
  'no direct filing before authorized window');
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'disclosure',null,gen_random_uuid())->>'receipt',
 public.payroll_former_desk(current_setting('test.desk')::uuid,'disclosure',null,gen_random_uuid())->>'receipt',
 'same day disclosure has one receipt');
select ok(public.payroll_former_desk(current_setting('test.desk')::uuid,'inquiry',null,gen_random_uuid())?'receipt',
  'correction guidance request without a filing window');
select pg_temp.actor(1);
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'view',null,null),null,'owner cannot act as former employee');
select is(public.save_payroll_former_window(pg_temp.org(),pg_temp.staff(4),current_setting('test.former_version')::bigint,
 null,pg_temp.today(),pg_temp.today()+3,gen_random_uuid())->>'status','recorded','explicit filing window on actual employment');
select pg_temp.actor(4);
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'view',null,null)->>'correctionOpen','true','explicit window opens');
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'correction',pg_temp.today(),gen_random_uuid()),null,
  'target outside employment is refused');
select ok(public.payroll_former_desk(current_setting('test.desk')::uuid,'correction',pg_temp.today()-1,gen_random_uuid())?'receipt',
  'valid dated contact accepted without payroll effect');
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,calculation}','multirate','former Web desk receives published split-rate statement');
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,worked}','3600','former desk scoped amount');
select pg_temp.actor(1);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'owner cannot open a former payee desk');
select is((select jsonb_array_length(s#>'{former,receipts}') from jsonb_array_elements(public.read_payroll_terms(pg_temp.org())->'staff') s
 where (s->>'staffId')::uuid=pg_temp.staff(4)),3,'received contacts visible to authorized office administrator');
-- The worker's last approved assignment alone is not evidence of
-- termination. Only an approved end to its employment permits pro-rating.
reset role;
create function pg_temp.em(i int) returns uuid immutable strict language sql as $$
  select ('36f00000-0000-4000-8000-00000000000'||i)::uuid
$$;
-- Work on a Wednesday in the prior month, always inside the 90-day window
-- and strictly before the 15th. The archived roster retains the original
-- account only. The separate, approved employment is the sole terminal date.
create function pg_temp.final_month() returns date language sql as $$
 select (date_trunc('month',pg_temp.today()::timestamp)-interval '1 month')::date
$$;
create function pg_temp.final_start() returns date language sql as $$
 select (pg_temp.final_month()-interval '1 month')::date+15
$$;
create function pg_temp.workday() returns date language sql as $$
 select pg_temp.final_month()+7+(10-extract(isodow from pg_temp.final_month())::int)%7
$$;
grant execute on function pg_temp.final_month(),pg_temp.final_start(),pg_temp.workday() to authenticated;
insert into public.staffs(id,organization_id,name,user_id,archived_at)
 values(pg_temp.staff(0),pg_temp.org(),'締日前の退職',pg_temp.who(6),now());
insert into private.attendance_v2_identity_employers values
  (pg_temp.em(1),now()-interval '8 days',now()-interval '7 days',pg_temp.who(1),gen_random_uuid());
insert into private.attendance_v2_identity_people values
  (pg_temp.em(2),now()-interval '8 days',now()-interval '7 days',pg_temp.who(1),gen_random_uuid());
insert into private.attendance_v2_identity_staff values
  (pg_temp.em(3),pg_temp.em(1),pg_temp.em(2),now()-interval '8 days',now()-interval '7 days',pg_temp.who(1),gen_random_uuid());
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
  legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
select kind,pg_temp.em(id),pg_temp.em(1),pg_temp.em(person),case when id=5 then pg_temp.org() end,
  case when id=5 then pg_temp.staff(0) end,case when id=5 then pg_temp.em(4) end,
  'approved',lo::date,hi::date,now()-interval '7 days',now()-interval '6 days',pg_temp.who(1),gen_random_uuid()
from (values ('employer',1,null::int,pg_temp.workday()-30,null::date),('staff',3,3,pg_temp.workday()-30,null::date),
  ('employment',4,3,pg_temp.workday(),pg_temp.workday()+2),('assignment',5,3,pg_temp.workday(),pg_temp.workday()+1)
) x(kind,id,person,lo,hi);
create function pg_temp.last_pay() returns jsonb language sql as $$
  select public.read_payroll_target(pg_temp.org(),pg_temp.staff(0),pg_temp.contract(0),pg_temp.final_start(),pg_temp.final_month()+15)
$$;
create function pg_temp.last_op(verb text) returns text language sql as $$
  select public.apply_payroll_operation(pg_temp.org(),pg_temp.staff(0),pg_temp.contract(0),pg_temp.final_start(),pg_temp.final_month()+15,
    verb,c->>'pin',(c#>>'{history,0,id}')::uuid,gen_random_uuid())->>'status' from pg_temp.last_pay() c
$$;
grant execute on function pg_temp.last_pay(),pg_temp.last_op(text) to authenticated;
set local role authenticated;
select is(public.save_payroll_terms(pg_temp.org(),pg_temp.staff(0),null,null,pg_temp.workday(),null,pg_temp.policy(),null,
  gen_random_uuid())->>'status','recorded','no artificial end date on pay terms');
select is(pg_temp.last_pay()->>'reason','employer','lost assignment during continuing employment is ambiguous');
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,effective_until,
  registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
select kind,entity_id,employer_id,staff_id,state,effective_from,pg_temp.workday()+1,now()-interval '2 days',now()-interval '1 day',
  approved_by,gen_random_uuid(),version from private.attendance_v2_identity_revisions where entity_id=pg_temp.em(4);
set local role authenticated;
select is(pg_temp.close_days(0,pg_temp.workday(),pg_temp.workday()+1,pg_temp.workday(),false),'applied','only the confirmed employment is sealed');
select is(pg_temp.last_pay()#>>'{detail,gross}','1600','unbounded terms with confirmed termination include only the last hour');
select is(pg_temp.last_op('review'),'recorded','confirmed final employment can be reviewed');
select is(pg_temp.last_op('finalize'),'recorded','confirmed final employment can be finalized');
select is(pg_temp.last_pay()->>'state','finalized','the final pay can be reread');

select is(pg_temp.last_pay()->>'canPublish','true','archived but an approved employment end and the signed payee are verified');
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'an unpublished final version is private');
select pg_temp.actor(1);
savepoint ambiguous;
reset role;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
 registered_at,approved_at,approved_by,approval_basis_id)
 values('account',pg_temp.em(6),pg_temp.em(1),pg_temp.em(3),pg_temp.who(7),'approved',
  pg_temp.workday(),now(),now(),pg_temp.who(1),gen_random_uuid());
set local role authenticated;
select is(pg_temp.last_pay()->>'canPublish','false','a mismatched account blocks the publication button');
select is(pg_temp.last_op('release'),'held','the release RPC also refuses a conflicting account');
reset role;
select is((select count(*) from private.attendance_v2_statement_events e join private.attendance_v2_statements d using(statement_id)
 where d.staff_id=pg_temp.staff(0) and e.stage='release'),0::bigint,'a withheld release creates no publication event');
rollback to ambiguous;
select is(pg_temp.last_op('release'),'recorded','publish to the verified former worker');
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'the former page retrieves final pay without a duplicate roster end or membership');
select is(public.read_payroll_statements(null,pg_temp.final_month(),true)#>>'{0,detail,worked}','3600',
 'the same published statement can be read again for its closing month');
select is(public.payroll_former_desk(null,'list',null,null),'[]'::jsonb,
 'a statement does not create an inquiry, correction grant, or legacy desk');
select pg_temp.actor(1);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'a manager receives no former employee amount');
reset role;
select ok(not has_function_privilege('authenticated',
 'private.payroll_statement_delivery(private.attendance_v2_statements)','EXECUTE'),'authorization proof is private');
savepoint emergency_without_grant;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.org(),'emergency-stop');
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'an emergency stop blocks the standard former window even without an old mandate');
rollback to emergency_without_grant;
savepoint reassigned;
update public.staffs set user_id=pg_temp.who(7) where id=pg_temp.staff(0);
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'the previous link is no longer current');
select pg_temp.actor(7);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'the next roster user cannot inherit a signed final statement');
rollback to reassigned;
savepoint quarantine;
insert into private.attendance_v2_identity_incidents(incident_id,employer_id,staff_id,impact_from,state,
  registered_at,approved_at,approved_by,approval_basis_id)
 values(gen_random_uuid(),pg_temp.em(1),pg_temp.em(3),pg_temp.today(),'blocked',now(),now(),pg_temp.who(1),gen_random_uuid());
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'identity quarantine blocks the affected contract');
rollback to quarantine;
savepoint other_person;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
  registered_at,approved_at,approved_by,approval_basis_id)
 values('account',pg_temp.em(6),pg_temp.em(1),pg_temp.em(3),pg_temp.who(7),'approved',
  pg_temp.workday(),now(),now(),pg_temp.who(1),gen_random_uuid());
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'a different approved identity cannot be ignored');
select pg_temp.actor(7);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'matching the contract alone cannot transfer the signed recipient');
rollback to other_person;
savepoint grant_lifetime;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
 registered_at,approved_at,approved_by,approval_basis_id)
 values('account',pg_temp.em(6),pg_temp.em(1),pg_temp.em(3),pg_temp.who(6),'approved',
  pg_temp.workday(),now(),now(),pg_temp.who(1),gen_random_uuid()) returning version as account_pin \gset
savepoint disputed_account;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
 registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'revoked',effective_from,now(),now(),approved_by,gen_random_uuid(),version
 from private.attendance_v2_identity_revisions where version=:'account_pin' returning version as revoked_pin \gset
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,effective_from,
 registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
 select kind,entity_id,employer_id,staff_id,actor_id,'approved',effective_from,now(),now(),approved_by,gen_random_uuid(),version
 from private.attendance_v2_identity_revisions where version=:'revoked_pin';
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'the standard window cannot resolve a disputed account history');
rollback to disputed_account;
insert into private.attendance_v2_identity_former_grants(
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id)
select pg_temp.em(8),pg_temp.org(),pg_temp.em(1),pg_temp.em(3),pg_temp.who(6),:'account_pin',version,
 effective_until,pg_temp.today()-effective_until,now(),now(),pg_temp.who(1),gen_random_uuid()
 from private.attendance_v2_identity_revisions where entity_id=pg_temp.em(4) and replaces_version is not null;
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'explicit viewer expiry is exclusive and cannot fall back to 90 days');
reset role;
insert into private.attendance_v2_identity_former_grants(
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,replaces_version,
 extension_until,extension_approved_at,extension_basis_id)
 select grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,now(),approved_by,gen_random_uuid(),version,
 pg_temp.today()+1,now(),gen_random_uuid()
 from private.attendance_v2_identity_former_grants where grant_id=pg_temp.em(8);
set local role authenticated;
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'an independently approved extension applies to this former payee');
reset role;
savepoint former_emergency;
insert into private.attendance_v2_office_controls(organization_id,mode) values(pg_temp.org(),'emergency-stop');
set local role authenticated;
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'an emergency stop suppresses disclosure under a prior grant');
rollback to former_emergency;
insert into private.attendance_v2_identity_former_grants(
 grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,viewer_days,business_revoked_at,granted_at,approved_by,approval_basis_id,replaces_version,revoked_at)
 select grant_id,organization_id,employer_id,staff_id,actor_id,account_version,ended_employment_version,
 first_former_date,90,business_revoked_at,now(),approved_by,gen_random_uuid(),version,now()
 from private.attendance_v2_identity_former_grants where grant_id=pg_temp.em(8) and replaces_version is not null;
set local role authenticated;
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,
 'revocation supersedes both the extension and the nominal window');
rollback to grant_lifetime;
savepoint rehire;
insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,effective_from,
  registered_at,approved_at,approved_by,approval_basis_id)
 values('employment',pg_temp.em(7),pg_temp.em(1),pg_temp.em(3),'approved',
  pg_temp.today(),now(),now(),pg_temp.who(1),gen_random_uuid());
set local role authenticated;
select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true),'[]'::jsonb,'rehire does not reopen the previous former route');
rollback to rehire;
set local role authenticated;
select pg_temp.actor(1);
select public.set_attendance_office(pg_temp.org(),current_setting('test.office')::bigint,false,false,true);
select is(pg_temp.change_rate('1234'),'held','stop prevents edits');
select is(pg_temp.detail()->>'reason','paused','paused register');
select is(jsonb_array_length(public.read_payroll_statements(pg_temp.org(),null,false)),3,'published history remains during stop');

select pg_temp.actor(6);
select is(public.read_payroll_statements(null,null,true)#>>'{0,detail,gross}','1600',
 'normal stop preserves the authorized final statement without an active roster');
select pg_temp.actor(4);
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'view',null,null)->>'readOnly','true',
  'stopped office retains read-only desk');
select is(public.payroll_former_desk(current_setting('test.desk')::uuid,'inquiry',null,gen_random_uuid()),null,
  'stop also applies to contact writes');
reset role;
select is((select count(*)::int from private.attendance_v2_statement_events where stage='issue' and membership_id is not null),4,'issuance count stable');
select ok((select bool_and(s.revision=1 and s.prior_id is null or s.revision>1 and s.prior_id is not null)
  from private.attendance_v2_statements s where s.staff_id=pg_temp.staff(1)),'immutable lineage');
select is((select count(*)::int from public.audit_events where organization_id=pg_temp.org() and action_type='payroll.finalize'),8,'atomic finalization audit');
select throws_ok($$update public.staffs set deleted_at=clock_timestamp() where id=pg_temp.staff(1)$$,
  'P0285','staff_history_requires_archive','a roster deletion cannot strand a closed period and its statements');
select lives_ok($$update public.staffs set archived_at=clock_timestamp() where id=pg_temp.staff(4)$$,
 'a former worker with history can still be archived');
select ok(not has_function_privilege('authenticated','private.preserve_staff_history()','EXECUTE'),
 'no direct access to the retention trigger');
insert into public.staffs(id,organization_id,name) values('36e00000-0000-4000-8000-000000000099',pg_temp.org(),'登録取り消し');
select lives_ok($$update public.staffs set deleted_at=clock_timestamp() where id='36e00000-0000-4000-8000-000000000099'$$,
 'a roster entry without history can still be removed');
select * from finish();
rollback;
