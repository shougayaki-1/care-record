import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='npm:zod@^4.3.6')return {shortCircuit:true,url:import.meta.resolve('zod')};
 return next(specifier,context);
}});
const {guidePayrollWorkflow,payrollWorkflowSelector}=await import('../../supabase/functions/_shared/mcp-payroll-workflow.ts');
hook.deregister();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const args={organization_id:id(1),closing_month:'2027-01',staff_id:id(2),contract_id:id(3),period_start:'2027-01-01',period_end:'2027-02-01',statement_id:id(4),operation:'release'};
let calls=0;
const read=async()=>{calls++;return {data:[{id:id(1),name:'合成'}],error:null}};
test('existing Web register row and statement context, no formal action or payroll data',async()=>{
 const result=await guidePayrollWorkflow(args,read,'https://fixture.invalid');
 assert.equal(calls,1);assert.equal(result.state,'web_only');assert.equal(result.formal_write_supported,false);assert.equal(result.payroll_data_read,false);
 assert.match(result.message,/結果は取得していません/);
 const u=new URL(result.web_url);assert.equal(u.origin,'https://fixture.invalid');assert.equal(u.pathname,'/app/attendance-v2/payroll');
 assert.equal(u.searchParams.get('payrollRow'),[id(2),id(3),'2027-01-01','2027-02-01'].join('/'));
 assert.equal(u.searchParams.get('payrollPeriod'),'2027-01-01_2027-02-01');assert.equal(u.searchParams.get('payrollStatement'),id(4));
 assert.equal(u.searchParams.get('payrollMonth'),'2027-01');
 const conditions=await guidePayrollWorkflow({...args,operation:'conditions'},read,'https://fixture.invalid');
 const settings=new URL(conditions.web_url);assert.equal(settings.pathname,'/app/attendance-v2/settings/payroll');assert.equal(settings.searchParams.get('contract'),id(3));assert.equal(settings.searchParams.get('staff'),id(2));
});
test('invalid selection cannot fall back to another period; no unknown fields or financial data',async()=>{
 for(const invalid of [{...args,closing_month:'2027-02'},{...args,period_end:'2027-02-02'},{...args,contract_id:undefined},{...args,amount:1000},{...args,period_start:'2027-01-32'}]){
   const before=calls;assert.equal(payrollWorkflowSelector.safeParse(invalid).success,false);
   assert.equal((await guidePayrollWorkflow(invalid,read,'https://fixture.invalid')).state,'unavailable');assert.equal(calls,before);
 }
 assert.equal((await guidePayrollWorkflow(args,async()=>({data:[{id:id(5),name:'other'}],error:null}),'https://fixture.invalid')).web_url,null);
 assert.equal((await guidePayrollWorkflow(args,read,'http://fixture.invalid')).web_url,null);
 assert.equal((await guidePayrollWorkflow(args,read,'https://fixture.invalid/other')).web_url,null);
});
