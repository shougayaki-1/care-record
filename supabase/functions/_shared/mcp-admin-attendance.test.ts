import { deepStrictEqual as eq, ok } from 'node:assert';
import { adminAttendanceSelector, readAdminAttendance } from './mcp-admin-attendance.ts';
const organization_id='85800000-0000-4000-8000-000000000001',staff_id='85800000-0000-4000-8000-000000000002';
const base={organization_id,staff_id,start:'2027-01-02',end:'2027-01-03'};
const actual={day:base.start,status:'ready',reason:null,workedSeconds:0,plannedSeconds:0,paidLeaveSeconds:0,pendingCount:0};
Deno.test('exact selected staff and period, no broad selection or hidden values',async()=>{
 const input={...base,section:'actuals' as const};
 const output={staff:staff_id,start:base.start,end:base.end,section:input.section,data:[actual]};
 let calls=0;
 const r=await readAdminAttendance(input,async(args)=>{calls++;eq(args,{p_org:organization_id,p_staff:staff_id,p_start:base.start,p_end:base.end,p_section:'actuals'});return {data:output,error:null};},'https://fixture.invalid');
 eq(r.state,'available');ok(r.web_url?.includes('workMode=actuals'));ok(r.message.includes('原本承認待ちは含みません'));eq(calls,1);
 for(const data of [{...output,staff:organization_id},{...output,data:[]},{...output,data:[{...actual,status:'held'}]},
   {...output,data:[{...actual,providerName:'synthetic'}]}]){
  eq((await readAdminAttendance(input,async()=>({data,error:null}))).state,'unavailable');
 }
 eq(adminAttendanceSelector.safeParse({...input,all_staff:true}).success,false);
 eq((await readAdminAttendance({...input,end:'2027-04-01'},async()=>{throw Error('unexpected');})).state,'unavailable');
});
Deno.test('period close and recalc are reads, no financial fields or new confirmations',async()=>{
 const close={...base,section:'closing' as const}, result={status:'held',reason:'pending',checkDate:base.start,workedSeconds:null,officeOnly:true,history:[],hasMoreHistory:false};
 const r=await readAdminAttendance(close,async()=>({error:null,data:{staff:staff_id,start:base.start,end:base.end,section:'closing',data:result}}),'https://fixture.invalid');
 eq(r.state,'available');ok(r.web_url?.includes('workMode=closing'));
 const ready=await readAdminAttendance(close,async()=>({error:null,data:{staff:staff_id,start:base.start,end:base.end,section:'closing',data:{...result,status:'ready',workedSeconds:3600,reason:null,checkDate:null}}}));
 ok(ready.message.includes('まだ現在有効な締め履歴はありません'));
 const sealed=await readAdminAttendance(close,async()=>({error:null,data:{staff:staff_id,start:base.start,end:base.end,section:'closing',data:{...result,status:'ready',workedSeconds:3600,reason:null,checkDate:null,history:[{id:organization_id,version:1,at:'2027-01-03T00:00:00Z',current:true,workedSeconds:3600}]}}}));
 ok(sealed.message.includes('追加の締めは不要'));
 const recalc={...base,section:'recalculation' as const};
 const progress={state:'queued',checkedAt:null,reason:null,workedSeconds:null};
 eq((await readAdminAttendance(recalc,async()=>({error:null,data:{staff:staff_id,start:base.start,end:base.end,section:'recalculation',data:{...progress,grossYen:12}}}))).state,'unavailable');
 const queued=await readAdminAttendance(recalc,async()=>({error:null,data:{staff:staff_id,start:base.start,end:base.end,section:'recalculation',data:progress}}));eq(queued.state,'available');ok(queued.message.includes('再送せず'));
});
