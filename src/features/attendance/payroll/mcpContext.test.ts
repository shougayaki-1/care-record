import {describe,expect,it} from 'vitest';
import {payrollConsentHref,payrollCoordinate,payrollTargetReturn} from './mcpContext';
import {payrollLocation} from './location';
const period={staffId:'40000000-0000-4000-8000-000000000001',contractId:'40000000-0000-4000-8000-000000000002',
  periodStart:'2026-12-16',periodEnd:'2027-01-16'};
const statement='40000000-0000-4000-8000-000000000003';
describe('payroll AI handoff is navigation only',()=>{
  it('retains the selected contract, exclusive end and exact existing statement through consent and return',()=>{
    const consent=new URL(payrollConsentHref(period,statement),'https://fixture.invalid');
    expect(consent.searchParams.get('payrollStatement')).toBe(statement);
    const back=new URL(payrollTargetReturn(period,statement),'https://fixture.invalid');
    expect(payrollLocation(back.searchParams)).toEqual({month:'2027-01',staff:period.staffId,filter:'2026-12-16_2027-01-16',
      page:0,status:'all',row:Object.values(period).join('/'),statement});
    expect(Object.keys(payrollCoordinate('fixture',period))).toEqual(['organization_id','staff_id','contract_id','period_start','period_end']);
  });
});
