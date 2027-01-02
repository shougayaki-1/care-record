import { deepStrictEqual as eq,ok } from 'node:assert';
import {prepareWorkActionPrefill} from './mcp-work-action-prefill.ts';
import {parseWorkActionPrefill} from './work-action-prefill.ts';
const organization_id='85700000-0000-4000-8000-000000000001',staff_id='85700000-0000-4000-8000-000000000002';
const base={organization_id,staff_id,day:'2027-02-28'};
Deno.test('candidate only; exact time and previous selection with no sensitive URL',async()=>{
 const v={...base,action:'manual' as const,work_kind:'work' as const,start:32400,end:35100,reason:'Synthetic'};
 const read=async()=>({data:[{id:organization_id,name:'Synthetic'}],error:null});
 const r=await prepareWorkActionPrefill(v,read,'https://fixture.invalid');
 eq(r.state,'candidate_only');eq(r.web_url,'https://fixture.invalid/app/attendance-v2/me/work?day=2027-02-28&mcpPrefill=manual');
 if('copy_json' in r){ok(r.copy_json);eq(parseWorkActionPrefill(JSON.parse(r.copy_json)),{...v,kind:'care-record-work-action-v1',previous_id:null});}
 const invalid=await prepareWorkActionPrefill({...v,day:'2027-02-30'},async()=>{throw Error('no read');});
 eq(invalid.state,'unavailable');
});
Deno.test('leave requires explicit unit and exact hourly interval; no inferred lot or reason',async()=>{
 const v={...base,action:'leave' as const,unit:'hour' as const,start:36000,end:39600};
 const read=async()=>({data:[{id:organization_id,name:'Synthetic'}],error:null});
 const r=await prepareWorkActionPrefill(v,read);
 eq(r.state,'candidate_only');
 if('copy_json' in r){ok(r.copy_json);eq(parseWorkActionPrefill(JSON.parse(r.copy_json)),{...v,kind:'care-record-work-action-v1',previous_id:null,leave_id:null,reason:''});}
 eq((await prepareWorkActionPrefill({...v,end:36100},read)).state,'unavailable');
});
