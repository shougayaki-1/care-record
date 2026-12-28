begin;
select plan(23);
create temp table visit_value_frame_fixture as
with days as (
 select jsonb_agg(jsonb_build_object('day',date '2026-06-01'+i,
  'state',case when i=0 then 'work' else 'confirmed-nonwork' end,
  'confirmedWorkedSeconds',case when i=0 then 3600 else 0 end)
  ||case when i<2 then jsonb_build_object('sourceKind','visit-duty','sourcePin',repeat(case when i=0 then 'a' else 'b' end,64))
   else '{}'::jsonb end order by i) close_days,
  jsonb_agg(jsonb_build_object('workDate',date '2026-06-01'+i,
   'sourceKind',case when i=0 then 'visit-duty' when i=1 then 'visit-duty-nonwork' else 'confirmed-nonwork' end,
   'explicitNonwork',i<>0,'workedSeconds',case when i=0 then 3600 else 0 end,
   'sourcePin',repeat(case when i=0 then 'a' when i=1 then 'b' else 'c' end,64)) order by i) actuals
 from generate_series(0,29) i
), closed_seal as (
 select jsonb_build_object('periodStart','2026-06-01','periodEndExclusive','2026-07-01','resultVersion',90,'confirmedWorkedSeconds',3600,'days',close_days) closed,
 actuals from days
)
select closed,private.attendance_v2_month_close_hash(closed) pin,
 jsonb_build_object('periodStart','2026-06-01','periodEndExclusive','2026-07-01','sealVersion',90,'sealedWorkedSeconds',3600,
  'actualDays',actuals||jsonb_build_array(jsonb_build_object('workDate','2026-07-01','sourceKind','manual','explicitNonwork',false,'workedSeconds',3600))) frame
from closed_seal;
select ok(private.attendance_v2_payroll_evidence_matches_time_frame(closed,frame,'visit-included',pin),'same mixed seal and exact time pins pass')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,frame,'legacy-manual',null),'same attendance but wrong legacy money family held')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,frame,'visit-included',repeat('9',64)),'mismatched independent seal hash held')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,jsonb_set(frame,'{sealVersion}','91'),'visit-included',pin),
 'a different current seal version cannot supply money')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,jsonb_set(frame,'{actualDays,0,sourcePin}',to_jsonb(repeat('f',64))),'visit-included',pin),
 'changed visit approval pin held')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,jsonb_set(frame,'{actualDays,1,sourceKind}','"confirmed-nonwork"'),'visit-included',pin),
 'cannot substitute legacy zero for explicit visit no-work')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,jsonb_set(frame,'{actualDays,0,workedSeconds}','0'),'visit-included',pin),
 'worked seconds cannot be silently zeroed')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,jsonb_set(frame,'{actualDays,0,explicitNonwork}','true'),'visit-included',pin),
 'work versus nonwork held')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,frame #- '{actualDays,1}','visit-included',pin),
 'missing in-month day held even with adjacent day')
from visit_value_frame_fixture;
select ok(not private.attendance_v2_payroll_evidence_matches_time_frame(closed,
 jsonb_set(frame,'{actualDays}',(frame->'actualDays')||jsonb_build_array(frame->'actualDays'->0)),'visit-included',pin),'duplicate day held')
from visit_value_frame_fixture;
select ok(private.attendance_v2_payroll_evidence_matches_time_frame(
  closed #- '{days,0,sourceKind}' #- '{days,1,sourceKind}',
  jsonb_set(jsonb_set(frame,'{actualDays,0,sourceKind}','"manual"'),'{actualDays,1,sourceKind}','"confirmed-nonwork"'),
  'legacy-manual',null),'legacy confirmed source stays compatible')
from visit_value_frame_fixture;
select ok(not exists(select 1 from unnest(array['anon','authenticated','service_role','mcp_import']) q(r)
 where pg_catalog.has_function_privilege(q.r,'private.attendance_v2_payroll_evidence_matches_time_frame(jsonb,jsonb,text,text)','execute')),
 'frame matching does not grant a public ability to obtain wage evidence');


-- Public candidate's observation-order regression. In this rolled-back
-- synthetic test transaction only, supply controlled native responses to
-- the real 422 RPC. This is not an authentication/business-acceptance test;
-- real provider, grant and seal fixture tests run separately. Simulate a V1
-- edit during the *second* monetary resolution without changing the seal.
create temp table visit_value_boundary_fixture as
select jsonb_build_object(
 'caseId','a0000000-0000-4000-8000-000000000001','bindingVersion',1,'payrollVersion',1,
 'employerId','a0000000-0000-4000-8000-000000000002','officeId','a0000000-0000-4000-8000-000000000003',
 'staffId','a0000000-0000-4000-8000-000000000004','contractId','a0000000-0000-4000-8000-000000000005',
 'periodStart','2026-06-01','periodEndExclusive','2026-07-01','sealVersion',90,
 'expiresAt',transaction_timestamp()+interval '10 minutes') ctx,
 jsonb_build_object('status','ready','expiresAt',transaction_timestamp()+interval '10 minutes',
 'frame',jsonb_set(frame,'{actualDays,30}',jsonb_build_object('workDate','2026-07-01',
 'sourceKind','visit-duty','sourcePin',repeat('d',64),'explicitNonwork',false,'workedSeconds',3600))
 ||jsonb_build_object('caseId','a0000000-0000-4000-8000-000000000001','rule',jsonb_build_object('ruleVersion',9),
 'framePin',repeat('a',64))) time_evidence,
 jsonb_build_object('sourceKind','internal','selectionId','a0000000-0000-4000-8000-000000000006') src,
 jsonb_build_object('masterVersion','a0000000-0000-4000-8000-000000000007',
 -- Supply the complete, confirmed no-rounding policy. A partial policy
 -- must stop before any of the concurrent frame checks below.
 'rounding',jsonb_build_object('timeMode','none','stage','final-total','amountMode','none',
   'amountRuleRef',null,'amountBasisId',null),'items','[]'::jsonb) master,
 closed,pin from visit_value_frame_fixture;

select is(private.attendance_v2_ordinary_rounding_projection(
 '{"rounding":{"amountMode":"none"}}'::jsonb,'internal'), null::jsonb,
 'a partial master cannot silently opt out of rounding checks');

create or replace function private.attendance_v2_ordinary_payroll_candidate_context(p_org uuid,p_case uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select case when pg_catalog.current_setting('test.visit_payroll_variant',true)='revoked'
   and pg_catalog.current_setting('test.visit_payroll_frame_reread',true)='1' then null::jsonb else ctx end
 from pg_temp.visit_value_boundary_fixture
$$;
create or replace function private.attendance_v2_ordinary_calculation_frame(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare e jsonb; variant text;
begin
 select time_evidence into strict e from pg_temp.visit_value_boundary_fixture;
 if pg_catalog.current_setting('test.visit_payroll_money_resolved',true) is distinct from '1' then return e;end if;
 perform pg_catalog.set_config('test.visit_payroll_frame_reread','1',true);
 variant:=pg_catalog.current_setting('test.visit_payroll_variant',true);
 if variant='adjacent-source' then
  -- The whole in-month seal and total worked seconds remain identical.
  -- Only a visit pin in the adjacent week and its frame digest changed.
  return jsonb_set(jsonb_set(e,'{frame,actualDays,30,sourcePin}',to_jsonb(repeat('e',64))),
   '{frame,framePin}',to_jsonb(repeat('b',64)));
 elsif variant='held' then return '{"status":"held","reason":"actual"}'::jsonb;
 elsif variant='missing' then return null;
 elsif variant='time-authority' then return jsonb_set(e,'{expiresAt}',to_jsonb(transaction_timestamp()+interval '5 minutes'));
 end if;
 return e;
end $$;
create or replace function private.resolve_attendance_v2_payroll_contract_source(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_selection uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select src from pg_temp.visit_value_boundary_fixture
$$;
create or replace function private.resolve_attendance_v2_payroll_item_master(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_master uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select master from pg_temp.visit_value_boundary_fixture
$$;
create or replace function private.resolve_attendance_v2_payroll_ordinary_value(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_value uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare value_evidence jsonb;
begin
 -- Advancing the evidence source after the first resolution models a
 -- concurrent update becoming visible under read committed. The monetary
 -- seal and its confirmed basis have not changed and still resolve exactly.
 if p_expected_value is not null then
  perform pg_catalog.set_config('test.visit_payroll_money_resolved','1',true);
  -- Controlled observation-order fixture: only the durable dependency
  -- receipt changes, not the mocked numeric/source projections. Real
  -- source trigger coverage is in attendance_v2_dependency_receipts.
  if pg_catalog.current_setting('test.visit_payroll_variant',true)='dependency-only' then
   perform private.attendance_v2_capture_dependency_change('payroll-rate','fixture-visit-value-dependency',
    p_org,p_employer,p_office,p_worker,p_from,p_until,'payroll');
  end if;
 end if;
 select jsonb_build_object('valueVersion','a0000000-0000-4000-8000-000000000008',
 'closeCaseId',ctx->'caseId','closeResultVersion',ctx->'sealVersion','ruleVersion',9,
 'sourceSelectionId',src->'selectionId','masterSelectionId',master->'masterVersion',
 'basis',jsonb_build_object('source',src,'master',master,'closed',closed,'hourlyYen','1600'),
 'sourceFamily','visit-included','visitSealPin',pin,
 'packet',jsonb_build_object('legalRates',jsonb_build_array(
 jsonb_build_object('category','ordinary-overtime','requiredBps',2500,'proposedItemId',null),
 jsonb_build_object('category','over60','requiredBps',5000,'proposedItemId',null),
 jsonb_build_object('category','holiday','requiredBps',3500,'proposedItemId',null),
 jsonb_build_object('category','night','requiredBps',2500,'proposedItemId',null)),'values','[]'::jsonb))
 into strict value_evidence from pg_temp.visit_value_boundary_fixture;
 return value_evidence;
end $$;
create function pg_temp.run_visit_payroll_freshness(p_variant text) returns jsonb
language plpgsql volatile as $$
begin
 perform pg_catalog.set_config('test.visit_payroll_variant',p_variant,true);
 perform pg_catalog.set_config('test.visit_payroll_money_resolved','0',true);
 perform pg_catalog.set_config('test.visit_payroll_frame_reread','0',true);
 return public.read_attendance_v2_ordinary_payroll_candidate_case(
  'a0000000-0000-4000-8000-000000000009'::uuid,'a0000000-0000-4000-8000-000000000001'::uuid);
end $$;
-- The test overrides the providers, not the newly installed dependency
-- gate. No existing organization/mode was previously needed by this
-- observation-order fixture. A missing real mode must still fail closed.
select is(pg_temp.run_visit_payroll_freshness('same')->>'reason','versions',
 'mocked native context without persisted mode does not bypass dependency gate');
select is(current_setting('test.visit_payroll_money_resolved',true),'0',
 'missing mode prevents the mocked monetary resolution');
insert into public.organizations(id,name)
 values('a0000000-0000-4000-8000-000000000009','Synthetic visit payroll observation');
insert into private.attendance_v2_office_controls(organization_id,mode,state_version)
 values('a0000000-0000-4000-8000-000000000009','formal',1);
select is(pg_temp.run_visit_payroll_freshness('same')->>'status','ready','exact current frame still gives the existing read-only candidate');
select is(current_setting('test.visit_payroll_frame_reread',true),'1','the complete observation happened after final monetary resolution');
select is(pg_temp.run_visit_payroll_freshness('adjacent-source'),'{"status":"denied"}'::jsonb,
 'adjacent visit approval may change while money is resolved: no stale money, frame or case disclosure');
select is(pg_temp.run_visit_payroll_freshness('held'),'{"status":"denied"}'::jsonb,'new held time frame must not return previously calculated money');
select is(pg_temp.run_visit_payroll_freshness('missing'),'{"status":"denied"}'::jsonb,'missing second frame has no ready fallback');
select is(pg_temp.run_visit_payroll_freshness('time-authority'),'{"status":"denied"}'::jsonb,'a different time authorization expiry invalidates the complete response');
select is(pg_temp.run_visit_payroll_freshness('revoked'),'{"status":"denied"}'::jsonb,'independent monetary authority is checked again after the final time observation');

select ok((with observed as (select pg_temp.run_visit_payroll_freshness('dependency-only') as reply)
 select reply->>'status'='held' and reply->>'reason'='versions' and not (reply ?| array['money','frame'])
 from observed),'receipt-only concurrent payroll change with unchanged mocked values cannot return stale money or frame');

select * from finish();
rollback;
