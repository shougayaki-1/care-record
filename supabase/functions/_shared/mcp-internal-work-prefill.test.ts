import { deepStrictEqual as eq, ok } from 'node:assert';
import { prepareInternalWorkPrefill } from './mcp-internal-work-prefill.ts';
import { parseInternalWorkPrefill } from './internal-work-prefill.ts';
const organization_id='85700000-0000-4000-8000-000000000001',staff_id='85700000-0000-4000-8000-000000000002';
const input={organization_id,staff_id,title:'Synthetic meeting',work_type:'meeting' as const,
 start_at:'2027-01-31T23:30:00+09:00',end_at:'2027-02-01T01:00:00+09:00',work_hours:1.25,note:'Synthetic'};
Deno.test('candidate is explicit and no fields in Web URL; no write or inferred time',async()=>{
 let calls=0;const reply=await prepareInternalWorkPrefill(input,async()=>{calls++;return {data:[{id:organization_id,name:'Synthetic'}],error:null};},'https://fixture.invalid');
 eq(calls,1);eq(reply.state,'candidate_only');eq(reply.web_url,'https://fixture.invalid/app/internal-work?month=2027-01&mcpPrefill=1');
 if('copy_json' in reply){ok(reply.copy_json);eq(parseInternalWorkPrefill(JSON.parse(reply.copy_json)),{kind:'care-record-internal-work-v1',...input});}
 ok(!reply.web_url?.includes(staff_id));
});
Deno.test('reject invalid calendar, seconds, unknown hours and forged scope before any read',async()=>{
 let calls=0;const read=async()=>{calls++;return {data:[],error:null};};
 for(const v of [{...input,start_at:'2027-02-30T23:30:00+09:00'},
  {...input,start_at:'2027-01-31T23:30:12+09:00'},{...input,work_hours:0},{...input,organization_id:'forged'}])
  eq((await prepareInternalWorkPrefill(v,read)).state,'unavailable');
 eq(calls,0);
 eq((await prepareInternalWorkPrefill(input,read)).state,'unavailable');eq(calls,1);
});
