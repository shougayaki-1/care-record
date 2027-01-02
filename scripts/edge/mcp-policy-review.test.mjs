import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
const hook=registerHooks({resolve(specifier,context,next){
 if(specifier==='npm:zod@^4.3.6')return {shortCircuit:true,url:import.meta.resolve('zod')};
 return next(specifier,context);
}});
const {reviewSuppliedPolicy,policyReviewSelector}=await import('../../supabase/functions/_shared/mcp-policy-review.ts');
hook.deregister();
const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const target=(id,next)=>{
 const scope={workspaceId:org,level:'worker',scopeId:id};
 return {current:{scope,settingsVersion:'v1',effectiveOn:'2027-02-01',coverage:'complete',
  fields:[{key:'baseYen',type:{kind:'number',canonicalUnit:'JPY'},current:{kind:'set',value:1000}},
  {key:'flag',type:{kind:'boolean'},current:{kind:'set',value:false}}]},
 proposal:{scope,expectedSettingsVersion:'v1',effectiveOn:'2027-02-01',documentId:'doc1',documentVersion:'v2',
 entries:[{key:'baseYen',clause:'p2.art4',kind:'reviewed',candidate:next}]}};
};
test('multiple explicit independent targets, typed difference and no amounts or formal save',()=>{
 const a=target('worker-a',1100),b=target('worker-b',1200);
 const input={organization_id:org,area:'payroll',targets:[a,b]};
 const before=JSON.stringify(input),out=reviewSuppliedPolicy(input,'https://fixture.invalid');
 assert.equal(JSON.stringify(input),before);assert.equal(out.state,'comparison_only');assert.equal(out.formal_write_supported,false);assert.equal(out.source,'explicit_input_only');
 assert.deepEqual(out.results.map(r=>r.result.rows.find(x=>x.key==='baseYen').difference.candidate),[1100,1200]);
 assert.equal(out.results[0].result.rows.find(x=>x.key==='flag').difference.kind,'not-proposed');
 assert.equal(out.web_url,'https://fixture.invalid/app/attendance-v2/settings/payroll');
 assert.match(out.message,/金額試算は未実施/);
});
test('stale, incomplete and conflicts held; no scope or input substitution',()=>{
 const a=target('worker-a',1100);
 const input={organization_id:org,area:'work',targets:[a]};
 const stale={...a,proposal:{...a.proposal,expectedSettingsVersion:'v9'}};
 assert.equal(reviewSuppliedPolicy({...input,targets:[stale]}).results[0].result.reason,'stale-settings');
 const conflicting={...a,proposal:{...a.proposal,entries:[...a.proposal.entries,{key:'baseYen',clause:'p4',kind:'reviewed',candidate:1200}]}};
 const out=reviewSuppliedPolicy({...input,targets:[conflicting]});
 assert.equal(out.results[0].result.kind,'needs-clarification');assert.ok(out.results[0].result.issues.some(x=>x.reason==='conflicting-proposals'));
 assert.equal(reviewSuppliedPolicy({...input,organization_id:other}).state,'unavailable');
 assert.equal(reviewSuppliedPolicy({...input,targets:[a,a]}).state,'unavailable');
 assert.equal(policyReviewSelector.safeParse({...input,apply:true}).success,false);
 assert.equal(reviewSuppliedPolicy(input,'https://fixture.invalid/x').web_url,null);
});
test('only a sole reviewed exact integer hourly candidate becomes an import artifact',()=>{
 const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const a=target(uuid(9),1100);
 a.current.settingsVersion=uuid(8);a.proposal.expectedSettingsVersion=uuid(8);a.payroll_term={contract_id:uuid(7),unit:'hour'};
 const input={organization_id:org,area:'payroll',targets:[a]};
 const result=reviewSuppliedPolicy(input).results[0];
 assert.equal(result.hourly_prefill.expected_term_id,uuid(8));
 assert.equal(result.hourly_prefill.current_base_yen,'1000');
 assert.equal(result.hourly_prefill.candidate_base_yen,'1100');
 assert.deepEqual(JSON.parse(result.prefill_json),result.hourly_prefill);
 const mixed={...a,proposal:{...a.proposal,entries:[...a.proposal.entries,{key:'flag',kind:'reviewed',candidate:true,clause:'p2'}]}};
 assert.equal(reviewSuppliedPolicy({...input,targets:[mixed]}).results[0].hourly_prefill,undefined);
 const fractional=structuredClone(a);fractional.proposal.entries[0].candidate=1100.25;
 assert.equal(reviewSuppliedPolicy({...input,targets:[fractional]}).results[0].hourly_prefill,undefined);
});

test('candidate-only artifact leaves the actual hourly value in Web and the difference unverified',()=>{
 const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const a=target(uuid(9),1100);
 a.current.settingsVersion=uuid(8);a.proposal.expectedSettingsVersion=uuid(8);
 a.payroll_term={contract_id:uuid(7),unit:'hour'};
 a.current.coverage='unknown';a.current.fields=a.current.fields.slice(0,1);
 a.current.fields[0].current={kind:'unknown'};
 const input={organization_id:org,area:'payroll',targets:[a]};
 const result=reviewSuppliedPolicy(input,'https://fixture.invalid').results[0];
 assert.equal(new URL(result.prefill_url).searchParams.get('payrollTerm'),uuid(8));
 assert.equal(result.result.reason,'snapshot-incomplete');
 assert.equal(result.hourly_prefill.kind,'hourly_rate_candidate_v2');
 assert.equal(result.hourly_prefill.current_base_yen,null);
 assert.equal(result.hourly_prefill.candidate_base_yen,'1100');
 assert.equal(result.hourly_prefill.expected_term_id,uuid(8));
 const stale=structuredClone(a);stale.proposal.expectedSettingsVersion=uuid(10);
 assert.equal(reviewSuppliedPolicy({...input,targets:[stale]}).results[0].hourly_prefill,undefined);
});
