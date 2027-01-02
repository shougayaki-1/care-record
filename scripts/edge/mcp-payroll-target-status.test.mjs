import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='npm:zod@^4.3.6')return {shortCircuit:true,url:import.meta.resolve('zod')};
 return next(specifier,context);
}});
const {readPayrollTargetStatus,payrollTargetStatusSelector}=await import('../../supabase/functions/_shared/mcp-payroll-target-status.ts');
hook.deregister();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const args={organization_id:id(1),staff_id:id(2),contract_id:id(3),period_start:'2027-01-01',period_end:'2027-02-01'};
const row={...args,state:'finalized',reason:null,statement_id:id(4),csv_issued:false,can_publish:true,has_issued_history:false};
delete row.organization_id;
test('status receipt: exact target, no amount, separate publication and CSV',async()=>{
 const calls=[];const read=async p=>{calls.push(p);return {data:row,error:null}};
 const out=await readPayrollTargetStatus(args,read,'https://fixture.invalid');
 assert.deepEqual(calls,[{p_org:id(1),p_staff:id(2),p_contract:id(3),p_start:'2027-01-01',p_end:'2027-02-01'}]);
 assert.equal(out.state,'finalized');assert.equal(out.csv_issued,false);assert.equal(out.can_publish,true);assert.equal(out.has_issued_history,false);assert.equal(out.formal_write_supported,false);
 assert.ok(!Object.hasOwn(out,'grossYen'));assert.match(out.message,/給与金額・内訳・支給状況は取得していません/);
 assert.equal(new URL(out.web_url).searchParams.get('payrollStatement'),id(4));
 assert.equal(new URL(out.consent_url).searchParams.get('payrollContract'),id(3));
 const held=await readPayrollTargetStatus(args,async()=>({data:{...row,state:'held',reason:'unsealed',statement_id:null,csv_issued:null,can_publish:false,has_issued_history:true},error:null}));
 assert.equal(held.state,'held');assert.equal(held.reason,'unsealed');assert.equal(held.has_issued_history,true);
});
test('denied, wrong scope/period/receipt, unexpected data, invalid origin',async()=>{
 for(const data of [null,{...row,staff_id:id(6)},{...row,period_end:'2027-01-02'},{...row,state:'reviewed'},{...row,grossYen:100},{...row,recipient_id:id(7)},{...row,statement_id:null},{...row,state:'published'},{...row,csv_issued:true}]){
  const out=await readPayrollTargetStatus(args,async()=>({data,error:null}),'https://fixture.invalid');
  assert.equal(out.state,'unavailable');assert.equal(out.web_url,null);assert.match(out.message,/断定できません/);
 }
 const denied=await readPayrollTargetStatus(args,async()=>({data:null,error:'unavailable'}),'https://fixture.invalid');
 assert.equal(denied.state,'unavailable');assert.equal(new URL(denied.consent_url).pathname,'/app/attendance-v2/me/connector');
 const safe=await readPayrollTargetStatus(args,async()=>({data:row,error:null}),'https://fixture.invalid/path');
 assert.equal(safe.web_url,null);assert.equal(safe.consent_url,null);
 let called=false;
 const invalid={...args,period_end:'2027-04-01'};
 assert.equal((await readPayrollTargetStatus(invalid,async()=>{called=true;return {data:row,error:null}})).state,'unavailable');assert.equal(called,false);
 assert.equal(payrollTargetStatusSelector.safeParse({...args,grossYen:0}).success,false);
});
