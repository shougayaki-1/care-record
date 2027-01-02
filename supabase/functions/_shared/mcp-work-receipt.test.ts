import { deepStrictEqual as eq } from 'node:assert';
import { readWorkReceipt,workReceiptSelector } from './mcp-work-receipt.ts';
const organization_id='85700000-0000-4000-8000-000000000001',staff_id='85700000-0000-4000-8000-000000000002',
 request_id='85700000-0000-4000-8000-000000000003',resource_id='85700000-0000-4000-8000-000000000004';
const v={organization_id,staff_id,request_id,scope:'own' as const,operation:'event' as const,day:'2027-01-02'};
const out={staff_id,request_id,scope:v.scope,operation:v.operation,day:v.day,resource_id,event_kind:'work',
 receipt_state:'pending',current_state:'confirmed',current_resource_id:'85700000-0000-4000-8000-000000000005',current:false};
Deno.test('receipt verifies actual actor-scoped result coordinates and does not conflate pending/current',async()=>{
 const r=await readWorkReceipt(v,async(args)=>{eq(args,{p_org:organization_id,p_staff:staff_id,p_request:request_id,p_scope:'own',p_operation:'event',p_day:v.day,p_record:null,p_start:null,p_end:null});return {data:out,error:null};});
 eq(r.state,'receipt_found');
 for(const data of [null,{...out,request_id:resource_id},{...out,staff_id:resource_id},{...out,note:'secret'},{...out,current:true}]){
  eq((await readWorkReceipt(v,async()=>({data,error:null}))).state,'unavailable');
 }
 eq(workReceiptSelector.safeParse({...v,all:true}).success,false);
});
