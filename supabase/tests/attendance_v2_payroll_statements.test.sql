begin;
create extension if not exists pgtap with schema extensions;
set search_path=public,extensions;
select no_plan();
-- Exact synthetic packet. Native provider is additionally gated by currently
-- authenticated payroll/calc authority, sealed month, protected material and
-- independent propose/confirm; this fixture does not fake those sources.
create function pg_temp.mid(n integer) returns text language sql immutable as $$ select 'a0000000-0000-4000-8000-'||lpad(n::text,12,'0') $$;
create function pg_temp.master() returns jsonb language sql as $$
 select jsonb_build_object('items',jsonb_agg(jsonb_build_object('itemId',pg_temp.mid(i),'kind',k,'basisTreatment',case when k='base-pay' then 'include' else 'exclude' end,'label',l,'valuationUnit',u,'creditTreatment','none','stackingMode',case when k='base-pay' then 'not-applicable' else 'coexist' end) order by i),
 'rounding',jsonb_build_object('amountMode','none','timeMode','none','stage','final-total')) from (values(1,'base-pay','基本給','month'),(2,'allowance','資格','fixed'),(3,'allowance','訪問','visit'),(4,'statutory-premium','時間外','fixed'),(5,'allowance','夜勤','shift'),(6,'allowance','通勤（賃金）','fixed')) x(i,k,l,u)
$$;
create function pg_temp.fact(i integer,unit text,quantity integer,amount text,conds jsonb default '{}',lo bigint default null,hi bigint default null) returns jsonb language sql as $$
 select jsonb_build_object('id',pg_temp.mid(i+100),'itemId',pg_temp.mid(i),'kind',case when quantity is null then 'supplied' else 'calculated' end,'quantity',quantity,'amountYen',amount,'unit',unit,'conditions',conds,'workDate','2027-01-01','sourceOrigin',case when unit='hour' then 'native-interval' else 'attested-material' end,'sourceRef',pg_temp.mid(i+200),'sourceVersion',pg_temp.mid(i+300),'fromSecond',lo,'untilSecond',hi)
$$;
create function pg_temp.rule(i integer,item integer,unit text,rate text,layer integer default 0,priority integer default 0,conds jsonb default '{}') returns jsonb language sql as $$
 select jsonb_build_object('id',pg_temp.mid(i+400),'itemId',pg_temp.mid(item),'unit',unit,'rateYen',rate,'layer',layer,'priority',priority,'conditions',conds,'version',pg_temp.mid(i+500),'effectiveFrom','2027-01-01','effectiveUntil','2027-02-01')
$$;
create function pg_temp.packet() returns jsonb language sql as $$
 select jsonb_build_object('version','multi-rate-v1','overlapMode','manager-review','contractSchedule','[]'::jsonb,
 'rules',jsonb_build_array(pg_temp.rule(1,1,'month','220000'),pg_temp.rule(2,3,'visit','200'),pg_temp.rule(3,5,'shift','8000')),
 'facts',jsonb_build_array(pg_temp.fact(1,'month',1,null),pg_temp.fact(2,'fixed',null,'10000'),pg_temp.fact(3,'visit',85,null),pg_temp.fact(4,'fixed',null,'18750'),pg_temp.fact(5,'shift',4,null),pg_temp.fact(6,'fixed',null,'8400')))
$$;
create function pg_temp.result(p jsonb default pg_temp.packet(),m jsonb default pg_temp.master()) returns jsonb language sql as $$ select private.attendance_v2_resolve_multirate(p,m,'2027-01-01','2027-02-01') $$;
create function pg_temp.policy() returns jsonb language sql as $$
 select jsonb_build_object('calculation','multirate','premium_basis_yen',1500,'premium_rates',array[1875,2250,2025,375],
  'premium_items',array[pg_temp.mid(4),null,null,null],'leave_policy','included-monthly')
$$;
create function pg_temp.lines(
 p jsonb default pg_temp.policy(), s jsonb default '{}', g jsonb default pg_temp.result(), m jsonb default pg_temp.master(), paid bigint default 0)
 returns jsonb language sql as $$
 select private.attendance_v2_statement_lines(jsonb_populate_record(null::private.attendance_v2_statement_terms,p),
  '{"dailySeconds":36000,"additionalWeeklySeconds":0,"over60Seconds":0,"holidaySeconds":0,"nightSeconds":0}'::jsonb||s,g,m,paid)
$$;
select is(jsonb_array_length(pg_temp.lines()),6,'X10 salary has six independent components');
select is((select sum((x->>'units')::numeric)/3600000000000000000000 from jsonb_array_elements(pg_temp.lines()) x),
 306150::numeric,'X10 approved basis and 10h exact overtime');
select is(pg_temp.lines()#>'{2,quantity}','85'::jsonb,'approved visit quantity');
select is(pg_temp.lines()#>'{3,supplied}','true'::jsonb,'supplied premium identified');
select ok(not exists(select from jsonb_array_elements(pg_temp.lines()) x
  where x ?| array['factId','itemId','rules','sourceRef','sourceVersion','workerId']),'no private references in employee rows');
select is(pg_temp.lines(paid=>28800),pg_temp.lines(),'paid leave covered by monthly salary does not duplicate pay');
select is(pg_temp.lines(paid=>null),null::jsonb,'missing leave effect holds this statement');
select is(pg_temp.lines(p=>pg_temp.policy()||'{"leave_policy":"hold"}',paid=>3600),null::jsonb,'unresolved paid leave policy');
select is(pg_temp.lines(p=>pg_temp.policy()-'premium_basis_yen'),null::jsonb,'monthly premium conversion must be confirmed');
select is(pg_temp.lines(p=>pg_temp.policy()||'{"premium_basis_yen":1501}'),null::jsonb,'confirmed rate below required rate held');
select is(pg_temp.lines(s=>'{"dailySeconds":35999}'),null::jsonb,'one second mismatch with supplied overtime');
select is(pg_temp.lines(s=>'{"over60Seconds":3600}'),null::jsonb,'uncovered over-60 premium held');
select is(pg_temp.lines(s=>'{"nightSeconds":3600}'),null::jsonb,'a night shift allowance does not automatically satisfy a night premium');
select is(pg_temp.lines(g=>jsonb_set(pg_temp.result(),'{finalYen}','306151')),null::jsonb,'mismatched terminal gross held');
select is(pg_temp.lines(m=>jsonb_set(pg_temp.master(),'{items,0,basisTreatment}','"exclude"')),null::jsonb,'unconfirmed base held');
select is(pg_temp.lines(g=>jsonb_set(pg_temp.result(),'{formalPayroll}','true')),null::jsonb,'never promote an unrelated formal amount');
create function pg_temp.hourly(paid_seconds bigint,item_number int default 2) returns jsonb language sql as $$
 select private.attendance_v2_statement_hourly(jsonb_populate_record(null::private.attendance_v2_statement_terms,
   jsonb_build_object('calculation','ordinary','leave_policy','item','paid_leave_item',pg_temp.mid(item_number),'paid_leave_hourly_yen',1500)),
  jsonb_build_object('basis',jsonb_build_object('master',pg_temp.master()),'packet',jsonb_build_object('values',jsonb_build_array(
   jsonb_build_object('itemId',pg_temp.mid(2)),jsonb_build_object('itemId',pg_temp.mid(6))))),
  '{"hourlyYen":"1500","allowances":[{"label":"同名","amountYen":"1500"},{"label":"同名","amountYen":"2300"}],"expenses":[{"label":"旅費","amountYen":"1200"}]}',
  '{"workedSeconds":3600,"baseUnits":"54000000000","selected":[true,true],"dailySeconds":0,"over60Seconds":0,"additionalWeeklySeconds":0,"holidaySeconds":0,"nightSeconds":0}',paid_seconds)
$$;
select is(pg_temp.hourly(3600)#>>'{0,units}',(1500*3600000000000000000000)::text,'hourly exact amount');
select is(pg_temp.hourly(3600)#>>'{3,kind}','expense','expense kept separate');
select is(pg_temp.hourly(3600,6),null::jsonb,'item identity and not label selects paid leave');
select is(pg_temp.hourly(1800),null::jsonb,'partial absence cannot receive twice the approved benefit');
select is(public.list_attendance_v2_statement_offers(null,false),null::jsonb,'only the current setup operator can view settings');
select throws_ok($retired$select public.apply_attendance_v2_statement_offer(null,null,repeat('a',64),repeat('a',43))$retired$,'42883',null,'retired RPC unavailable · unauthorized setup refused');
select is(public.read_attendance_v2_statement(null,null),null::jsonb,'no unscoped manager read');
select is(public.probe_attendance_v2_statement(null,null),false,'no unscoped navigation');
select is(public.read_attendance_v2_own_statement(null,null,null),null::jsonb,'no unscoped employee read');
select ok(to_regprocedure('public.apply_attendance_v2_statement(uuid,uuid,text,text,uuid,text)') is null,
 'only current payroll operations can issue or release the retained statements');
select ok(not exists(select from pg_class c cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where c.relnamespace='private'::regnamespace and c.relname in
 ('attendance_v2_statements','attendance_v2_statement_terms','attendance_v2_statement_offers','attendance_v2_statement_events')
 and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege(r,c.oid,'select,insert,update,delete,truncate'))),
 'private forced RLS and no direct runtime access');
select ok(not exists(select from pg_proc p cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where p.pronamespace='private'::regnamespace and p.proname like 'attendance_v2_statement_%' and has_function_privilege(r,p.oid,'execute')),
 'runtime roles cannot assume custody');
select is((select count(*) from pg_trigger t where t.tgname='check_statement_overlap'),5::bigint,'shared exclusion across payment sources and verification methods');
-- The certified calendar totals can each be rounded to 1. A payroll
-- period containing just two fractional days rounds the combined amount
-- once. Positive line selection remains tied to its own calendar.
create function pg_temp.split_basis() returns jsonb language sql stable as $$
 select jsonb_agg(jsonb_build_object('gross',jsonb_build_object(
   'overlapMode','manager-review','roundingMode','confirmed-final-yen-ceiling','finalYen','1',
   'lines',jsonb_build_array(jsonb_build_object('factId',pg_temp.mid(i),'itemId',pg_temp.mid(10),'selected',true,
      'sourceRef','duty-'||i::text,'date',d,'unit','hour','quantity',3600,'sourceKind','calculated',
      'sourceOrigin','native-interval','kind','base-pay','exactYen',jsonb_build_object('numerator','1','denominator','3')))))
   order by i) from (values(1,'2027-01-31'),(2,'2027-02-01')) x(i,d)
$$;
create function pg_temp.combined(b jsonb) returns jsonb language sql stable as $$
 select private.attendance_v2_statement_interval_gross(b,
  '[{"periodStart":"2027-01-01","periodEndExclusive":"2027-02-01","actualDays":[{"workDate":"2027-01-31","workedSeconds":3600}]},
    {"periodStart":"2027-02-01","periodEndExclusive":"2027-03-01","actualDays":[{"workDate":"2027-02-01","workedSeconds":3600}]}]',
    '2027-01-31','2027-02-02')
$$;
select is(pg_temp.combined(pg_temp.split_basis())->>'finalYen','1','round once at payroll boundary');
select is(pg_temp.combined(pg_temp.split_basis())->'exactGross','{"numerator":"2","denominator":"3"}'::jsonb,'retain exact fractions');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{0,gross,lines,0,quantity}','3599')),null::jsonb,'an unpriced second must hold');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{1,gross,lines,0,factId}',to_jsonb(pg_temp.mid(1)))),null::jsonb,'same signed fact twice');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{1,gross,roundingMode}','"none"')),null::jsonb,'incompatible rounding basis');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{1,gross,lines,0,sourceOrigin}','"attested-material"')),null::jsonb,'unconfirmed interval');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{1,gross,lines,0,unit}','"month"')),null::jsonb,'no implicit monthly proration');
select is(pg_temp.combined(jsonb_set(pg_temp.split_basis(),'{0,gross,lines,0,sourceKind}','"supplied"')),null::jsonb,'undated or supplied component held');
select ok(not exists(select from pg_proc p cross join unnest(array['anon','authenticated','service_role','mcp_import']) r
 where p.pronamespace='private'::regnamespace and p.proname='attendance_v2_multirate_interval_snapshot' and has_function_privilege(r,p.oid,'execute')),
 'the paired interval calculator cannot be called by a browser');
-- Two monthly paid leave items cover 1h + 2h. Only 90 minutes belong
-- to the selected interval. The independent check uses identity, not name.
create function pg_temp.leave_item(seconds bigint, item integer default 2, second_yen int default 3000,
 allow_credit boolean default false) returns jsonb language sql stable as $$
 with monthly as (
  select jsonb_build_object('basis',jsonb_build_object('master',pg_temp.master()),
    'packet',jsonb_build_object('values',jsonb_build_array(jsonb_build_object('itemId',pg_temp.mid(item))))) evidence,
   jsonb_build_object('allowances',jsonb_build_array(jsonb_build_object('label','有給','amountYen',yen::text,
     'stackingMode','coexist','stackingGroup',null,'creditCategory',case when allow_credit then 'over60' end)),
     'expenses','[]'::jsonb) money, n
  from (values(1,1500),(2,second_yen)) x(n,yen)
 )
 select private.attendance_v2_interval_leave_item(jsonb_populate_record(null::private.attendance_v2_statement_terms,
   jsonb_build_object('calculation','ordinary','leave_policy','item','paid_leave_item',pg_temp.mid(2),'paid_leave_hourly_yen',1500)),
   jsonb_agg(evidence order by n),jsonb_agg(money order by n),array[3600,7200]::bigint[],seconds)
 from monthly
$$;
select is(pg_temp.leave_item(5400)->>'yen','2250','actual interval leave is paid once');
select is(pg_temp.leave_item(0)->>'yen','0','leave outside the interval earns nothing here');
select is(pg_temp.leave_item(10801),null::jsonb,'the interval cannot claim more than both months');
select is(pg_temp.leave_item(5400,6),null::jsonb,'a different allowance cannot be apportioned as paid leave');
select is(pg_temp.leave_item(5400,2,2999),null::jsonb,'second monthly amount must match the approved rate');
select is(pg_temp.leave_item(5400,2,3000,true),null::jsonb,'a premium credit cannot be allocated twice');
select is(pg_temp.leave_item(1),null::jsonb,'no rounding of a fractional item');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_interval_leave_item(private.attendance_v2_statement_terms,jsonb,jsonb,bigint[],bigint)','EXECUTE')),
 'no runtime role can calculate a leave item directly');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 where has_function_privilege(r,'private.attendance_v2_statement_value_chain(private.attendance_v2_statement_terms,private.attendance_v2_payroll_source_offers,jsonb,uuid,uuid,timestamptz)','EXECUTE')),
 'only the statement calculation may follow protected material confirmations');
select * from finish();
rollback;
