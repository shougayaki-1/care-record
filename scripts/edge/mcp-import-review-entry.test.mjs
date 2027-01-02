import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, outcomeQueue, rpcCalls } from './fixtures/mcp-form-sdk.mjs';

const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const organization = id(1), candidate = id(2), time = '2027-01-02T00:00:00Z';
const pending = {status:'pending_review',candidate_id:candidate,created_at:time,source_file_name:'synthetic.pdf',review_available:true};
const detail = {...pending,payload:{meta:{date:'2027-01-02'},values:{note:'合成'},warnings:[],confidence:'high'}};
const unavailable = {status:'unavailable',candidate_id:candidate};
test('candidate review entry binds requested identity and reuses only the limited read RPC',async t=>{
  const sdk=new URL('./fixtures/mcp-form-sdk.mjs',import.meta.url).href;
  const map=new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts',new URL('./fixtures/deno-types.mjs',import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0',sdk],['npm:@supabase/server@^1.6.0',sdk],
    ['npm:zod@^4.3.6',import.meta.resolve('zod')],
  ]);
  const hook=registerHooks({resolve(specifier,context,next){if(map.has(specifier))return{shortCircuit:true,url:map.get(specifier)};assert.doesNotMatch(specifier,/^(npm:|jsr:|https?:)/);return next(specifier,context)}});
  t.after(()=>hook.deregister());
  t.mock.method(globalThis,'fetch',()=>{throw new Error('synthetic_network_forbidden')});
  t.mock.method(console,'info',()=>{});
  let handle;
  const old=Object.getOwnPropertyDescriptor(globalThis,'Deno');
  Object.defineProperty(globalThis,'Deno',{configurable:true,value:{env:{get:()=> 'https://fixture.invalid'},serve:h=>{handle=h}}});
  t.after(()=>old?Object.defineProperty(globalThis,'Deno',old):delete globalThis.Deno);
  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters,['user','oauth']);
  const invoke=(args,data,error=null)=>{
    assert.equal(outcomeQueue.length,0);outcomeQueue.push({data,error});
    return handle(new Request('https://fixture.invalid/mcp',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'review_import_candidates',arguments:{organization_id:organization,...args}}})}));
  };
  const review=async(args,data)=>(await(await invoke(args,data)).json()).result.structuredContent;
  const list=await review({},{status:'pending_list',items:[pending],has_more:false,limit:20,offset:0});
  assert.equal(list.items.length,1);assert.equal('payload' in list.items[0],false);
  assert.equal((await review({candidate_id:candidate},detail)).review_url,'https://fixture.invalid/app/ai-candidates?candidate_id='+candidate);
  assert.equal((await review({candidate_id:candidate},{...detail,review_available:false})).review_url,null);
  assert.equal((await review({candidate_id:candidate},unavailable)).status,'unavailable');
  assert.equal((await review({candidate_id:candidate},{status:'record_created',candidate_id:candidate,report_id:id(3),report_status:'approved',reviewed_at:time})).report_status,'approved');
  await assert.rejects(invoke({candidate_id:candidate},{...detail,candidate_id:id(4)}));
  await assert.rejects(invoke({},{status:'pending_list',items:[pending,pending],has_more:false,limit:20,offset:0}));
  await assert.rejects(invoke({},null,{message:'synthetic denial'}));
  assert.ok(rpcCalls.every(([name,args])=>name==='review_mcp_import_candidates'&&args.p_organization_id===organization));
  assert.equal(rpcCalls.length,8);
});
