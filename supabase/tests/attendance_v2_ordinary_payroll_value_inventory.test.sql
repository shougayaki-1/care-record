begin;
select plan(10);

-- Synthetic complete source inventory. This does not attach a worker,
-- resident, organization, native grant, real wage, or real payroll result.
create temp table verified_payroll_value_packet_test as
with ids as (
 select array(
  select ('a0000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid
  from generate_series(1,28) i) v
), items as (
 select jsonb_build_array(
  jsonb_build_object('itemId',v[1],'economicKey',v[2],'basisRef',v[3],'basisTreatment','include','creditRef',null,'creditTreatment','none',
    'kind','base-pay','label','合成時給','rateRuleRef',v[4],'sourceRef',v[5],'stackingGroup',null,'stackingMode','not-applicable','stackingOrder',null,'valuationUnit','hour'),
  jsonb_build_object('itemId',v[6],'economicKey',v[7],'basisRef',v[8],'basisTreatment','exclude','creditRef',null,'creditTreatment','none',
    'kind','statutory-premium','label','合成の時間外','rateRuleRef',v[9],'sourceRef',v[10],'stackingGroup',null,'stackingMode','coexist','stackingOrder',null,'valuationUnit','hour'),
  jsonb_build_object('itemId',v[11],'economicKey',v[12],'basisRef',v[13],'basisTreatment','exclude','creditRef',v[14],'creditTreatment','eligible-with-basis',
    'kind','allowance','label','合成の手当','rateRuleRef',v[15],'sourceRef',v[16],'stackingGroup',null,'stackingMode','coexist','stackingOrder',null,'valuationUnit','fixed')
 ) master,v from ids
)
select master,v[4] rate_source,
 jsonb_build_object('amountBasisId',null,'amountMode','none','amountRuleRef',null,'stage','final-total','timeMode','none') rounding,
 jsonb_build_object('version','single-hourly-candidate-v1','nonworkBasisId',v[17],'nonworkPay','none-confirmed',
  'legalRates',jsonb_build_array(
   jsonb_build_object('category','ordinary-overtime','requiredBps',2500,'legalBasisId',v[18],'proposedItemId',v[6],'noProposedBasisId',null),
   jsonb_build_object('category','over60','requiredBps',5000,'legalBasisId',v[19],'proposedItemId',null,'noProposedBasisId',v[20]),
   jsonb_build_object('category','holiday','requiredBps',3500,'legalBasisId',v[21],'proposedItemId',null,'noProposedBasisId',v[22]),
   jsonb_build_object('category','night','requiredBps',2500,'legalBasisId',v[23],'proposedItemId',null,'noProposedBasisId',v[24])
  ),'values',jsonb_build_array(
   jsonb_build_object('amountYen',null,'creditBasisRef',null,'creditCategory',null,'eligibilityBasisId',v[25],'itemId',v[1],
    'method','contract-hourly','proposedBps',null,'rateRuleRef',v[4],'sourceRef',v[5]),
   jsonb_build_object('amountYen',null,'creditBasisRef',null,'creditCategory',null,'eligibilityBasisId',v[26],'itemId',v[6],
    'method','category-rate','proposedBps',0,'rateRuleRef',v[9],'sourceRef',v[10]),
   jsonb_build_object('amountYen',0,'creditBasisRef',v[14],'creditCategory','ordinary-overtime','eligibilityBasisId',v[27],'itemId',v[11],
    'method','monthly-fixed','proposedBps',null,'rateRuleRef',v[15],'sourceRef',v[16])
  )) packet
from items;

select ok(private.validate_attendance_v2_payroll_item_master(master,rounding),'the synthetic item/ref inventory obeys the real master contract')
from verified_payroll_value_packet_test;
select ok(private.validate_attendance_v2_payroll_ordinary_value(packet,master,rate_source),
 'complete authoritative shape preserves an explicit zero amount/rate and separately attested absent rate')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{legalRates,1,noProposedBasisId}','null'),master,rate_source),false,'an absent proposed rate needs independent no-item evidence')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{legalRates,1,requiredBps}','0'),master,rate_source),false,'cannot set a minimum legal premium to zero')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{values,1,proposedBps}','null'),master,rate_source),false,'missing proposed statutory rate is not explicit zero')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{values,2,creditBasisRef}',packet->'nonworkBasisId'),master,rate_source),false,'credit requires the exact independent reference')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{values,2,itemId}',packet->'values'->0->'itemId'),master,rate_source),false,'same payment item cannot be inserted twice')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{values,2,amountYen}','null'),master,rate_source),false,'no missing allowance treated as zero')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 packet,master,'a0000000-0000-4000-8000-000000000028'),false,'a different period-specific rate source must not replace the attested one')
from verified_payroll_value_packet_test;
select is(private.validate_attendance_v2_payroll_ordinary_value(
 jsonb_set(packet,'{nonworkPay}','"paid-or-unknown"'),master,rate_source),false,'potential nonwork pay is outside the single-hourly supported range')
from verified_payroll_value_packet_test;

select * from finish();
rollback;
