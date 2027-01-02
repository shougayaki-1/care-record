import { registerHooks } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
const org='00000000-0000-4000-8000-000000000001',client='00000000-0000-4000-8000-000000000002',record='00000000-0000-4000-8000-000000000003';
const form=[{id:'note',label:'Synthetic',type:'text',required:true},{id:'count',label:'Count',type:'number',required:false}];
test('ordinary prefill reads authorized actual form and exact record, makes no write',async t=>{
  const hooks=registerHooks({resolve(specifier,context,next){if(specifier==='npm:zod@^4.3.6')return{shortCircuit:true,url:import.meta.resolve('zod')};return next(specifier,context);}});
  t.after(()=>hooks.deregister());
  t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden');});
  const {prepareRecordPrefill,recordPrefillInput}=await import('../../supabase/functions/_shared/mcp-record-prefill-tool.ts');
  const calls=[];
  for(const status of ['new','draft','pending','remanded']){
    const body=recordPrefillInput.parse({organization_id:org,client_id:client,record_id:status==='new'?null:record,expected_version:status==='new'?0:2,answers:{note:'synthetic',count:0}});
    const rpc=async(name,args)=>{
      calls.push([name,args]);
      if(name==='get_mcp_record_form')return{data:{client_id:client,schema:form},error:null};
      assert.equal(name,'get_mcp_record');
      return{data:{id:record,client_id:client,status,current_version:2},error:null};
    };
    const {structuredContent:out}=await prepareRecordPrefill(body,'https://fixture.invalid',rpc);
    assert.equal(out.status,'candidate_only');
    assert.equal(out.candidate.status,status);
    assert.equal(out.candidate.answers.count,0);
    assert.match(out.web_url,/mcpPrefill=1$/);
    assert.equal(out.candidate.client_id,client);
  }
  assert.equal(calls.length,7);
  const wrong=recordPrefillInput.parse({organization_id:org,client_id:client,record_id:record,expected_version:1,answers:{note:'synthetic'}});
  await assert.rejects(prepareRecordPrefill(wrong,'https://fixture.invalid',async name=>({data:name==='get_mcp_record_form'?{client_id:client,schema:form}:{id:record,client_id:client,status:'draft',current_version:2},error:null})),/対象・現在の版/);
  await assert.rejects(prepareRecordPrefill(wrong,'https://fixture.invalid',async()=>({data:null,error:{message:'private'}})),/対象・現在の版/);
  const shift='00000000-0000-4000-8000-000000000004',segment='00000000-0000-4000-8000-000000000005';
  const shiftBody=recordPrefillInput.parse({organization_id:org,client_id:client,target_shift_id:shift,target_segment_id:segment,answers:{},meta:{travel_time_hours:0}});
  function shiftRpc(overrides={}) {return async(name,args)=>{
    if(name==='get_mcp_record_form')return{data:{client_id:client,schema:form},error:null};
    assert.equal(name,'get_mcp_shift');assert.deepEqual(args,{p_organization_id:org,p_shift_id:shift});
    return{data:{id:shift,organization_id:org,client_id:client,status:'published',segments:[{id:segment}],...overrides},error:null};
  };}
  const shifted=await prepareRecordPrefill(shiftBody,'https://fixture.invalid',shiftRpc());
  assert.equal(shifted.structuredContent.candidate.meta.travel_time_hours,0);
  const link=new URL(shifted.structuredContent.web_url);
  assert.equal(link.searchParams.get('shiftId'),shift);
  assert.equal(link.searchParams.get('segmentId'),segment);
  for(const overrides of [{organization_id:record},{client_id:record},{segments:[{id:record}]},{status:'cancelled'}]){
    await assert.rejects(prepareRecordPrefill(shiftBody,'https://fixture.invalid',shiftRpc(overrides)),/対象・現在の版/);
  }
});
