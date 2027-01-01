begin;
select no_plan();
-- Exact synthetic packet. Native provider is additionally gated by currently
-- authenticated payroll/calc authority, sealed month, protected material and
-- independent propose/confirm; this fixture does not fake those sources.
create function pg_temp.mid(n integer) returns text language sql immutable as $$ select 'a0000000-0000-4000-8000-'||lpad(n::text,12,'0') $$;
create function pg_temp.master() returns jsonb language sql as $$
 select jsonb_build_object('items',jsonb_agg(jsonb_build_object('itemId',pg_temp.mid(i),'kind',k,'label',l,'valuationUnit',u,'creditTreatment','none','stackingMode',case when k='base-pay' then 'not-applicable' else 'coexist' end) order by i),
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
select is(pg_temp.result()->'exactGross','{"numerator":"306150","denominator":"1"}'::jsonb,'X10 exact six components');
select is(pg_temp.result()->>'finalYen','306150','integer amount preserved with no rounding');
select is(pg_temp.result()->'formalPayroll','false'::jsonb,'never a payable result');
select is(jsonb_array_length(pg_temp.result()->'lines'),6,'six separate lines');
select is(pg_temp.result()->'lines'->2->>'sourceKind','calculated','visit calculated separately');
select is(pg_temp.result()->'lines'->2->'exactYen','{"numerator":"17000","denominator":"1"}'::jsonb,'visit amount');
select is(pg_temp.result()->'lines'->3->>'sourceKind','supplied','supplied overtime not invented from rate');
select is(pg_temp.result()->'lines'->3->'rateYen','null'::jsonb,'supplied has no calculated rate');
select is(pg_temp.result()->'lines'->2->'rules'->0->>'ruleRef',pg_temp.mid(402),'selected rate lineage');
select is(pg_temp.result()->'lines'->2->>'sourceRef',pg_temp.mid(203),'confirmed material lineage');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{facts}',(select jsonb_agg(x order by x->>'id' desc) from jsonb_array_elements(pg_temp.packet()->'facts') x))),pg_temp.result(),'input order invariant');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{rules}',pg_temp.packet()->'rules'||jsonb_build_array(pg_temp.rule(4,3,'visit','0',3,0))))->'lines'->2->'exactYen','{"numerator":"0","denominator":"1"}'::jsonb,'explicit worker zero overrides company');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{rules}',pg_temp.packet()->'rules'||jsonb_build_array(pg_temp.rule(4,3,'visit','201')))),null::jsonb,'equal rank unequal rates held');
select is(jsonb_array_length(pg_temp.result(jsonb_set(pg_temp.packet(),'{rules}',pg_temp.packet()->'rules'||jsonb_build_array(pg_temp.rule(4,3,'visit','200'))))->'lines'->2->'rules'),2,'equal rank equal explicit rates preserve both refs');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{rules}',pg_temp.packet()->'rules'||jsonb_build_array(pg_temp.rule(4,3,'visit','200',3,0,'{"qualification":"qualified"}')))),null::jsonb,'missing predicate held even with lower rate');
select is(pg_temp.result(jsonb_set(jsonb_set(pg_temp.packet(),'{rules}',pg_temp.packet()->'rules'||jsonb_build_array(pg_temp.rule(4,3,'visit','300',3,0,'{"qualification":"qualified"}'))),'{facts,2,conditions}','{"qualification":"qualified"}'))->'exactGross','{"numerator":"314650","denominator":"1"}'::jsonb,'explicit matching higher layer');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{facts}',(pg_temp.packet()->'facts')-3)),null::jsonb,'missing master fact not assumed zero');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{facts}',pg_temp.packet()->'facts'||jsonb_build_array(pg_temp.fact(1,'month',1,null)))),null::jsonb,'duplicate fact held');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{rules,0,effectiveUntil}','"2027-01-15"')),null::jsonb,'monthly conversion not guessed on mid-period change');
-- Expense changes classification only through the supplied approved master.
select is(pg_temp.result(pg_temp.packet(),jsonb_set(jsonb_set(pg_temp.master(),'{items,5,kind}','"expense"'),'{items,5,stackingMode}','"not-applicable"'))->'exactGross','{"numerator":"297750","denominator":"1"}'::jsonb,'expense excluded from gross');
select is(pg_temp.result(pg_temp.packet(),jsonb_set(jsonb_set(pg_temp.master(),'{items,5,kind}','"expense"'),'{items,5,stackingMode}','"not-applicable"'))->'exactExpenses','{"numerator":"8400","denominator":"1"}'::jsonb,'expense tracked separately');
select is(private.attendance_v2_multirate_exact(0),'{"numerator":"0","denominator":"1"}'::jsonb,'zero is exact');
select is(private.attendance_v2_multirate_exact(60000000000000000000000),'{"numerator":"50","denominator":"3"}'::jsonb,'fractional 30-second premium exact');
-- Real native SQL entry and scope guard (no synthesized authenticated owner).
select is(public.read_attendance_v2_multirate_candidate(null,null),'{"status":"denied"}'::jsonb,'unscoped candidate denied');
select is(public.read_attendance_v2_multirate_offer(null,null),'{"status":"denied"}'::jsonb,'unscoped evidence denied');
select throws_ok($retired$select public.confirm_attendance_v2_multirate_stage(null,null,null,null,null)$retired$,'42883',null,'retired RPC unavailable · unscoped write denied');
select ok(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join unnest(array['anon','authenticated','service_role','mcp_import']) role_name where n.nspname='private' and c.relname like 'attendance_v2_multirate_%' and c.relkind='r' and (not c.relrowsecurity or not c.relforcerowsecurity or has_table_privilege(role_name,c.oid,'select,insert,update,delete,truncate'))),'all custody tables FORCE RLS and no app direct grants');
select ok(not exists(select 1 from unnest(array['anon','service_role','mcp_import']) r cross join unnest(array['public.read_attendance_v2_multirate_candidate(uuid,uuid)','public.read_attendance_v2_multirate_offer(uuid,uuid)','public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text)']) f where case when f='public.confirm_attendance_v2_multirate_stage(uuid,uuid,uuid,text,text)'
     then to_regprocedure(f) is not null else has_function_privilege(r,f,'execute') end),'no alternate role access');
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) r where has_function_privilege(r,'private.admit_attendance_v2_multirate_offer(uuid,uuid,bigint,uuid,uuid,jsonb,text,uuid,uuid,uuid,uuid,bigint,bigint,timestamptz)','execute')),'intake not a runtime API');
create function pg_temp.hourmaster() returns jsonb language sql as $$ select jsonb_set(pg_temp.master(),'{items}',jsonb_build_array(jsonb_set(pg_temp.master()->'items'->0,'{valuationUnit}','"hour"'))) $$;
create function pg_temp.hourfact(n integer,lo bigint,hi bigint) returns jsonb language sql as $$ select jsonb_set(jsonb_set(jsonb_set(pg_temp.fact(1,'hour',(hi-lo)::integer,null,'{}',lo,hi),'{id}',to_jsonb(pg_temp.mid(n))),'{sourceRef}',to_jsonb(repeat('a',64))),'{sourceVersion}',to_jsonb(repeat('b',64))) $$;
create function pg_temp.lo() returns bigint language sql immutable as $$ select extract(epoch from '2027-01-01 09:00:00+09'::timestamptz)::bigint $$;
create function pg_temp.hourpacket() returns jsonb language sql as $$ select jsonb_set(jsonb_set(pg_temp.packet(),'{rules}',jsonb_build_array(pg_temp.rule(1,1,'hour','1601'))),'{facts}',jsonb_build_array(pg_temp.hourfact(901,pg_temp.lo(),pg_temp.lo()+30))) $$;
create function pg_temp.nativeframe() returns jsonb language sql as $$ select jsonb_build_object('rule',jsonb_build_object('regime','ordinary','dailyLimitSeconds',28800),'actualDays',jsonb_build_array(jsonb_build_object('workDate','2027-01-01','sourcePin',repeat('c',64),'workedSeconds',30,'duties',jsonb_build_array(jsonb_build_object('dutyId',repeat('a',64),'dutyVersion',repeat('b',64),'span',jsonb_build_object('startSecond',pg_temp.lo(),'endSecond',pg_temp.lo()+30),'evidence',jsonb_build_array(jsonb_build_object('kind','confirmed-attendance','startSecond',pg_temp.lo(),'endSecond',pg_temp.lo()+30))))))) $$;
select is(pg_temp.result(pg_temp.hourpacket(),pg_temp.hourmaster())->'exactGross','{"numerator":"1601","denominator":"120"}'::jsonb,'T11 actual 30 seconds exact');
select is(pg_temp.result(pg_temp.hourpacket(),jsonb_set(pg_temp.hourmaster(),'{rounding,amountMode}','"confirmed-final-yen-ceiling"'))->>'finalYen','14','confirmed final rounding once');
select is(pg_temp.result(pg_temp.hourpacket(),pg_temp.hourmaster())->'finalYen','null'::jsonb,'unknown rounding leaves fractional total held');
select is(private.attendance_v2_multirate_frame_lines(pg_temp.result(pg_temp.hourpacket(),pg_temp.hourmaster()),pg_temp.nativeframe(),'2027-01-01','2027-02-01')->0->>'quantityOrigin','native-interval-and-material','native 64hex duty/version matches exact interval');
select is(private.attendance_v2_multirate_frame_lines(pg_temp.result(pg_temp.hourpacket(),pg_temp.hourmaster()),jsonb_set(pg_temp.nativeframe(),'{actualDays,0,duties,0,dutyVersion}',to_jsonb(repeat('d',64))),'2027-01-01','2027-02-01'),null::jsonb,'stale duty version held despite interval containment');
select is(private.attendance_v2_multirate_frame_lines(pg_temp.result(pg_temp.hourpacket(),pg_temp.hourmaster()),jsonb_set(pg_temp.nativeframe(),'{actualDays,0,duties,0,evidence,0,kind}','"confirmed-break"'),'2027-01-01','2027-02-01'),null::jsonb,'break is excluded');
select is(pg_temp.result(jsonb_set(pg_temp.hourpacket(),'{facts}',jsonb_build_array(pg_temp.hourfact(901,pg_temp.lo(),pg_temp.lo()+15),pg_temp.hourfact(902,pg_temp.lo()+15,pg_temp.lo()+30))),pg_temp.hourmaster())->'exactGross','{"numerator":"1601","denominator":"120"}'::jsonb,'split same exact duty converges');
select is(pg_temp.result(jsonb_set(pg_temp.hourpacket(),'{facts}',jsonb_build_array(pg_temp.hourfact(901,pg_temp.lo(),pg_temp.lo()+20),pg_temp.hourfact(902,pg_temp.lo()+10,pg_temp.lo()+30))),pg_temp.hourmaster()),null::jsonb,'partially overlapping hourly evidence held');
select is(pg_temp.result(jsonb_set(pg_temp.packet(),'{facts}',pg_temp.packet()->'facts'||jsonb_build_array(jsonb_set(jsonb_set(pg_temp.fact(1,'month',1,null),'{id}',to_jsonb(pg_temp.mid(999))),'{sourceRef}',to_jsonb(pg_temp.mid(998)))))),null::jsonb,'different document cannot duplicate monthly base');
select is(private.attendance_v2_multirate_baseline_frame('[{"date":"2027-01-01","scheduleVersion":1,"scheduledSeconds":21600,"workedSeconds":28800,"contractExcessSeconds":7200}]',jsonb_set(jsonb_set(pg_temp.nativeframe(),'{actualDays,0,workedSeconds}','28800'),'{actualDays,0,duties,0,span,endSecond}',to_jsonb(pg_temp.lo()+28800)))->0->'dailyStatutoryExcessSeconds','0'::jsonb,'T27 six contractual hours vs eight actual, 120min contract and zero day statutory overtime');
select * from finish();
rollback;
