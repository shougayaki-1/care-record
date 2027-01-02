import { deepStrictEqual as equal } from 'node:assert';
import { businessAlertReviewInput, reviewBusinessAlertPreference } from './mcp-business-alert-review.ts';

const organization_id = '31500000-0000-4000-8000-000000000001';
const stopped = {enabled:false,frequency:'daily' as const,pending_reports:false,unassigned_shifts:false};
const desired = {enabled:true,frequency:'weekly' as const,pending_reports:true,unassigned_shifts:false};
Deno.test('own preference compare only, no delivery or persistence', async () => {
  let calls = 0;
  const result = await reviewBusinessAlertPreference({organization_id,desired},'https://example.invalid',async id=>{
    calls++; equal(id,organization_id); return {data:stopped,error:null};
  });
  equal(calls,1);
  equal(result.state,'draft_only');
  if(result.state !== 'draft_only') throw new Error('not ready');
  equal(result.current,stopped);
  equal(result.saved,false);
  equal(result.dispatched,false);
  equal(result.delivery_state,'unverified');
  equal(result.changes,[{field:'enabled',before:false,after:true},{field:'frequency',before:'daily',after:'weekly'},{field:'pending_reports',before:false,after:true}]);
});
Deno.test('unknown or error is not stopped, no arbitrary recipient or active-empty request',async()=>{
  const request = {organization_id,desired};
  for(const data of [null,{...stopped,recipient:'unexpected'}, {...stopped,enabled:'false'}]){
    equal((await reviewBusinessAlertPreference(request,null,async()=>({data,error:null}))).state,'held');
  }
  const failed = await reviewBusinessAlertPreference(request,null,async()=>{throw Error('private detail')});
  equal(failed.state,'held');
  equal(JSON.stringify(failed).includes('private detail'),false);
  let called=false;
  equal((await reviewBusinessAlertPreference({...request,desired:{...stopped,enabled:true}},null,async()=>{called=true;return {data:stopped,error:null}})).state,'held');
  equal(called,false);
  equal(businessAlertReviewInput.safeParse({...request,user_id:organization_id}).success,false);
});
Deno.test('stop draft preserves actual prior state, unchanged is not delivered',async()=>{
  const result=await reviewBusinessAlertPreference({organization_id,desired:stopped},null,async()=>({data:desired,error:null}));
  equal(result.state,'draft_only');
  if(result.state !== 'draft_only') throw Error('not ready');
  equal(result.desired.enabled,false);
  equal(result.dispatched,false);
  const same=await reviewBusinessAlertPreference({organization_id,desired:stopped},null,async()=>({data:stopped,error:null}));
  if(same.state !== 'draft_only') throw Error('not ready');
  equal(same.changes,[]);
});
