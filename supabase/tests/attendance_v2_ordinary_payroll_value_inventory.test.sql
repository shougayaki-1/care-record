begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(15);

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

-- #650/#660. Compare the complete archived projection with #422's
-- resolved fields, without selecting or approving a live master.
create temp table archived_rounding_test as
with ids as (
 select gen_random_uuid() source_id,gen_random_uuid() policy_id,gen_random_uuid() independent_id,
   gen_random_uuid() master_id,gen_random_uuid() selection_id,gen_random_uuid() contract_id
), details as (
 select v.*,i.*,jsonb_build_object(
   'masterVersion',i.master_id,'contractId',i.contract_id,'sourceId',i.source_id,'sourceFingerprint',repeat('a',64),
   'policyBasisId',i.policy_id,'independentBasisId',i.independent_id,'effectiveFrom','2026-12-01','effectiveUntil','2027-01-01',
   'formalResultReady',false,'items',v.master,'rounding',v.rounding||jsonb_build_object('amountMode','confirmed-final-yen-ceiling',
   'amountRuleRef',i.policy_id,'amountBasisId',i.independent_id)) resolved
 from verified_payroll_value_packet_test v cross join ids i
)
select rounding,private.attendance_v2_ordinary_rounding_projection(resolved,'internal') projection,
 jsonb_build_object('sourceSelectionId',selection_id,'masterSelectionId',master_id,'rateVersion',1,
  'sourceFamily','legacy-manual','packet',packet,'basis',jsonb_build_object('master',resolved,
  'source',jsonb_build_object('sourceKind','internal','selectionId',selection_id),
  'rateVersion',1,'rateSourceId',rate_source,'hourlyYen',1600)) evidence
from details;
select ok(projection->>'roundingMode'='confirmed-final-yen-ceiling' and projection->>'roundingPin'~'^[a-f0-9]{64}$'
 and private.attendance_v2_verification_archived_money(evidence)=projection||
  '{"sourceKind":"internal","sourceFamily":"legacy-manual","hourlyYen":"1600",
    "statutory":[{"category":"ordinary-overtime","requiredBps":2500,"proposedBps":0},
     {"category":"over60","requiredBps":5000,"proposedBps":0},{"category":"holiday","requiredBps":3500,"proposedBps":0},
     {"category":"night","requiredBps":2500,"proposedBps":0}],
    "allowances":[{"label":"合成の手当","amountYen":"0","creditCategory":"ordinary-overtime",
      "stackingMode":"coexist","stackingGroup":null}],"expenses":[]}'::jsonb,
 'archived #421 inputs project exactly the same confirmed rule and source values as the current calculation')
from archived_rounding_test;
select is(private.attendance_v2_verification_archived_money(jsonb_set(evidence,'{basis,master,rounding}',rounding)),
 (private.attendance_v2_verification_archived_money(evidence)-'roundingPin')||'{"roundingMode":"none"}'::jsonb,
 'archived none mode does not gain a proof or change the monetary inputs') from archived_rounding_test;
select is(private.attendance_v2_verification_archived_money(
 jsonb_set(evidence,'{basis,master,rounding,amountMode}','"documented-final-held"')),null::jsonb,
 'a recorded but unimplemented historical policy has no rounding effect') from archived_rounding_test;
select is(private.attendance_v2_verification_archived_money(
 jsonb_set(evidence,'{basis,master,policyBasisId}',to_jsonb(gen_random_uuid()))),null::jsonb,
 'a policy reference must still identify the frozen master evidence') from archived_rounding_test;
select is(private.attendance_v2_verification_archived_money(
 jsonb_set(evidence,'{basis,source,sourceKind}','"external-confirmed"')),null::jsonb,
 'an external selection can never produce a rounded internal snapshot') from archived_rounding_test;

select * from finish();
rollback;
