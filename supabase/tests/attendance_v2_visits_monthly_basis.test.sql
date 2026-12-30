-- Q39. The local authenticated path additionally checks both native ledgers.
begin;
select plan(18);
select ok(not has_function_privilege('anon','public.read_attendance_v2_multirate_visit_basis(uuid,uuid)','execute'),'no anonymous monthly read');
select ok(not has_function_privilege('service_role','public.read_attendance_v2_multirate_visit_basis(uuid,uuid)','execute'),'no service role path');
select ok(not has_function_privilege('authenticated','private.attendance_v2_visit_month_snapshot(uuid,uuid,jsonb)','execute'),'no injected result');
select is(public.read_attendance_v2_multirate_visit_basis(gen_random_uuid(),gen_random_uuid()),'{"status":"held"}'::jsonb,'no oracle or zero on denial');

create function pg_temp.visit_total(g jsonb, i jsonb, d jsonb, c jsonb)
returns jsonb language sql stable as $$select private.attendance_v2_visit_month_totals(g,i,d,c)$$;
create temporary table visit_test as
with entries(id,kind,unit,treatment,amount) as (values
 ('base','base-pay','month','include',10000::numeric),('visit','allowance','visit','include',100.25),
 ('bonus','allowance','fixed','exclude',30),('expense','expense','fixed','not-applicable',50)
), items as (
 select jsonb_agg(jsonb_build_object('itemId',id,'kind',kind,'valuationUnit',unit,'basisTreatment',treatment,
   'creditTreatment','none','stackingMode','coexist') order by id) i from entries
), days as (
 select jsonb_build_array(jsonb_build_object('day','01','sourceKind','visit-duty','sourcePin','P','state','work'),
    '{"day":"02","state":"confirmed-nonwork"}'::jsonb,jsonb_build_object('day','03','sourceKind','visit-duty','sourcePin','Q','state','work')) d
), claims as (
 select jsonb_agg(jsonb_build_object('ref',day,'date',day,'actualPin',pin,'report','R'||day,'revision','V'||day,
   'occurrence','O'||day,'rate','100.2500','refs',jsonb_build_array(jsonb_build_object('reportId','R'||day,'approvalBearingRevisionId','V'||day))) order by day) c
 from (values ('01','P'),('03','Q')) t(day,pin)
), gross as (
 select jsonb_build_object('lines',jsonb_agg(jsonb_build_object('kind',kind,'unit',unit,'selected',true,
   'itemId',private.attendance_v2_month_close_hash(to_jsonb(id)),'sourceOrigin','native-visit-claim',
   'quantityOrigin','confirmed-native-visit-claim','sourceKind','calculated','quantity',1,'rateYen',amount::text,
   'date',v->'date','closedDayPin',v->'actualPin','sourceRef',v->'ref','sourceVersion',private.attendance_v2_month_close_hash(v->'revision'),
   'exactYen',private.attendance_v2_multirate_exact(amount*3600000000000000000000)) order by id,v->>'date'),
   'exactGross','{"numerator":"20461","denominator":"2"}'::jsonb,
   'exactExpenses','{"numerator":"50","denominator":"1"}'::jsonb) g
 from entries cross join claims left join lateral jsonb_array_elements(c) v on id='visit'
) select g,i,d,c from gross,items,days,claims;
select is(pg_temp.visit_total(g,i,d,c)->'included','{"numerator":"20401","denominator":"2"}'::jsonb,'add only 200.50 to the 10000 base') from visit_test;
select is(pg_temp.visit_total(g,i,d,c)#>>'{excluded,numerator}','30','coexist without including') from visit_test;
select is(pg_temp.visit_total(g,i,d,c)#>>'{expenses,numerator}','50','expense stays separate') from visit_test;
select is(pg_temp.visit_total(g,i,d,c)#>>'{visits}','2','two confirmed economic visits') from visit_test;
select is(pg_temp.visit_total(g,i,d,c),pg_temp.visit_total(g,i,d,jsonb_build_array(c->1,c->0)),'same operands reversed') from visit_test;
select ok(pg_temp.visit_total(g,i,d,c-1) is null,'missing worked date') from visit_test;
select ok(pg_temp.visit_total(g,i,d,jsonb_set(c,'{1,occurrence}',c#>'{0,occurrence}')) is null,'duplicate occurrence') from visit_test;
select ok(pg_temp.visit_total(g,i,d,jsonb_set(c,'{1,refs}',(c#>'{1,refs}')||(c#>'{0,refs}'))) is null,'second report not counted') from visit_test;
select ok(pg_temp.visit_total(g,i,d,jsonb_set(c,'{1,rate}','"100"')) is null,'changed rate') from visit_test;
select ok(pg_temp.visit_total(g,i,d,jsonb_set(c,'{0,revision}','"replacement"')) is null,'new report revision') from visit_test;
select ok(pg_temp.visit_total(g,i,jsonb_set(d,'{0,sourcePin}','"other"'),c) is null,'changed close day') from visit_test;
select ok(pg_temp.visit_total(jsonb_set(g,'{lines,3,quantity}','2'),i,d,c) is null,'no aggregate count') from visit_test;
select ok(pg_temp.visit_total(jsonb_set(g,'{exactGross,numerator}','"20460"'),i,d,c) is null,'no early rounding') from visit_test;
select ok(pg_temp.visit_total(g,jsonb_set(i,'{3,basisTreatment}','"exclude"'),d,c) is null,'confirmed inclusion required') from visit_test;
select * from finish();
rollback;
