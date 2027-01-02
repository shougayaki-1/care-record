import { myOverviewReadSelector, readMyOverviewSection } from './mcp-my-overview-read.ts';
import { deepStrictEqual as assertEquals } from 'node:assert';
const organization_id = '85600000-0000-4000-8000-000000000002';
const input = { organization_id, start:'2027-01-02',end:'2027-01-03',section:'attendance' as const };
const good = { section: 'attendance', start: input.start, end: input.end, hasMore:false,
  rows:[{day:input.start,status:'ready',workedSeconds:0,plannedSeconds:0,paidLeaveSeconds:0,pendingCount:0,leaveStatuses:[],revisedEventStatuses:[]}] };
Deno.test('exact personal read only, no arbitrary staff, dates or zero inference',async()=>{
  let calls=0;
  const rpc=async(args:unknown)=>{calls++;assertEquals(args,{p_org:organization_id,p_start:input.start,p_end:input.end,p_section:'attendance'});return {data:good,error:null};};
  assertEquals(await readMyOverviewSection(input,rpc),{state:'available',...good});
  assertEquals(calls,1);
  assertEquals(myOverviewReadSelector.safeParse({...input,staff_id:organization_id}).success,false);
  assertEquals(await readMyOverviewSection({...input,end:'2027-03-01'},rpc),{state:'unavailable',section:'attendance'});
  assertEquals(calls,1);
  for(const data of [{...good,rows:[]},{...good,rows:[{...good.rows[0],day:'2027-01-03'}]},
    {...good,rows:[{...good.rows[0],status:'held'}]},{...good,rows:[{...good.rows[0],grossYen:42}]},null]){
    assertEquals(await readMyOverviewSection(input,async()=>({data,error:null})),{state:'unavailable',section:'attendance'});
  }
});
Deno.test('statements metadata only, no amount or inferred pay',async()=>{
  const req={...input,section:'statements' as const}, row={id:organization_id,period_start:'2026-12-01',period_end:'2027-01-03',revision:1,released_at:'2027-01-03T00:00:00Z'};
  const data={section:'statements',start:input.start,end:input.end,hasMore:false,rows:[row]};
  assertEquals(await readMyOverviewSection(req,async()=>({data,error:null})),{state:'available',...data});
  assertEquals(await readMyOverviewSection(req,async()=>({data:{...data,rows:[{...row,grossYen:99}]},error:null})),{state:'unavailable',section:'statements'});
  assertEquals(await readMyOverviewSection(req,async()=>({data:null,error:{message:'secret'}})),{state:'unavailable',section:'statements'});
});
