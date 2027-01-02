import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='npm:zod@^4.3.6')return {shortCircuit:true,url:import.meta.resolve('zod')};
 return next(specifier,context);
}});
const {preparePayrollOperation,readPayrollOperationReceipt,payrollOperationReceiptSelector}=await import('../../supabase/functions/_shared/mcp-payroll-operation.ts');
hook.deregister();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const args={organization_id:id(1),staff_id:id(2),contract_id:id(3),period_start:'2027-01-01',period_end:'2027-02-01'};
const row={...args,state:'finalized',reason:null,statement_id:id(4),csv_issued:false};delete row.organization_id;
test('preparation matches each canonical stage and never invokes a write',async()=>{
 for(const [operation,state,reason,csv] of [
 ['materials','held','materials',null],['review','candidate',null,null],['finalize','reviewed',null,null],
 ['release','finalized',null,false],['rate_comparison','reviewed',null,null],['csv_issue','published',null,false],['csv_retrieve','published',null,true]]){
  const calls=[];
  const result=await preparePayrollOperation({...args,operation},async p=>{calls.push(p);return {data:{...row,state,reason,statement_id:['published','finalized'].includes(state)?id(4):null,csv_issued:csv},error:null}},'https://fixture.invalid');
  assert.equal(calls.length,1);assert.equal(result.state,'web_confirmation_required');assert.equal(result.formal_write_supported,false);
 }
 assert.equal((await preparePayrollOperation({...args,operation:'finalize'},async()=>({data:row,error:null}),'https://fixture.invalid')).state,'held');
 assert.equal((await preparePayrollOperation({...args,operation:'csv_retrieve'},async()=>({data:row,error:null}),'https://fixture.invalid')).state,'held');
});
test('receipt explicitly binds actor-authorized request, exact target, action and no money',async()=>{
 const input={...args,operation:'csv_retrieve',request_id:id(5)};
 const receipt={state:'recorded',staff_id:id(2),contract_id:id(3),period_start:args.period_start,period_end:args.period_end,request_id:id(5),operation:'csv_retrieve',record_id:id(6),statement_id:id(4)};
 let sent;
 const result=await readPayrollOperationReceipt(input,async p=>{sent=p;return {data:receipt,error:null}});
 assert.equal(result.state,'recorded');assert.equal(sent.p_request,id(5));assert.equal(sent.p_operation,'csv_retrieve');assert.match(result.message,/端末へのCSV保存を保証するものではありません/);
 for(const data of [null,{...receipt,request_id:id(6)},{...receipt,operation:'csv_issue'},{...receipt,statement_id:null},{...receipt,staff_id:id(9)},{...receipt,grossYen:100}]){
  assert.equal((await readPayrollOperationReceipt(input,async()=>({data,error:null}))).state,'unavailable');
 }
 assert.equal(payrollOperationReceiptSelector.safeParse({...input,approve:true}).success,false);
 assert.equal(payrollOperationReceiptSelector.safeParse({...input,operation:'rate_comparison'}).success,false);
});
