import {describe,expect,it,vi} from 'vitest';
import {payrollItemMasterWeb,type PayrollItemMasterPorts} from './payrollItemMasterWeb';

const org='a0000000-0000-4000-8000-000000000001',actor='a0000000-0000-4000-8000-000000000002',
 session='a0000000-0000-4000-8000-000000000003',caseId='a0000000-0000-4000-8000-000000000004',actionId='a0000000-0000-4000-8000-000000000005';
const workspace={organizationId:org,actorId:actor,sessionId:session};
const card={caseId,stage:'propose',workerLabel:'合成職員',from:'2027-02-01',until:'2027-03-01',replacesPrior:false,expiresAt:'2099-01-01T00:00:00Z'};
const item={label:'合成基本給',kind:'base-pay',valuationUnit:'hour',basisTreatment:'include',creditTreatment:'none',stackingMode:'not-applicable',stackingOrder:null,stackingGroupOrdinal:null};
const ready={status:'ready',...card,items:[item],roundingMode:'none',actionId,canReauthenticateWithPassword:true};
function create(){
 let active=true;
 const ports={
  permitted:()=>active,readWorkspace:vi.fn(async()=>workspace as unknown),
  list:vi.fn(async()=>({status:'ready',tasks:[card]}) as unknown),
  read:vi.fn(async()=>ready as unknown),proof:vi.fn(async()=>({token:'a'.repeat(43)})),
  submit:vi.fn(async()=>({status:'proposed'}) as unknown),
 } satisfies PayrollItemMasterPorts;
 return {ports,web:payrollItemMasterWeb(ports),off:()=>{active=false;}};
}
function pw(){const f=new FormData();f.append('password','synthetic-only');return f;}
describe('#301 source case read/prepare/confirmation boundaries',()=>{
 it('OFF returns no reads',async()=>{
  const x=create();x.off();expect(await x.web.list()).toBeNull();expect(await x.web.load(caseId)).toBeNull();
  expect(x.ports.readWorkspace).not.toHaveBeenCalled();expect(x.ports.read).not.toHaveBeenCalled();
 });
 it('actual cards need two exact reads and final matching workspace',async()=>{
  const x=create();const value=await x.web.list();expect(value?.tasks).toEqual([card]);expect(x.ports.list).toHaveBeenCalledTimes(2);
  expect(x.ports.list).toHaveBeenCalledWith(org);
 });
 it('last list authority switch rejects all cards',async()=>{
  const x=create();x.ports.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
   .mockResolvedValueOnce({...workspace,sessionId:caseId});
  expect(await x.web.list()).toBeNull();
 });
 it('expired, duplicate, unexpected data or unknown source cannot render',async()=>{
  const x=create();
  for(const tasks of [[{...card,expiresAt:'2020-01-01T00:00:00Z'}],[card,card],[{...card,externalAmount:1000}],[{...card,roundingMode:'floor'}]]){
   x.ports.list.mockResolvedValue({status:'ready',tasks});expect(await x.web.list()).toBeNull();
  }
 });
 it('accepts normal Latin labels and rejects control, bidi and unpaired surrogate',async()=>{
  const x=create();
  x.ports.list.mockResolvedValue({status:'ready',tasks:[{...card,workerLabel:'Pacific Staff'}]});
  expect((await x.web.list())?.tasks[0].workerLabel).toBe('Pacific Staff');
  for(const label of ['合成'+String.fromCharCode(1)+'職員','合成'+String.fromCharCode(0x202e)+'職員','合成'+String.fromCharCode(0xd800)+'職員',' 合成職員']){
   x.ports.list.mockResolvedValue({status:'ready',tasks:[{...card,workerLabel:label}]});expect(await x.web.list()).toBeNull();
  }
 });
 it('only exact requested case, no action proof or source details in visible view',async()=>{
  const x=create();expect(await x.web.load(actionId)).toBeNull();
  const result=await x.web.load(caseId);expect(result?.view).toEqual({...card,items:[item],roundingMode:'none',canConfirm:true});
  expect(result?.view).not.toHaveProperty('actionId');
 });
 it('incompatible legal item metadata and unverified rounding cannot render',async()=>{
  const x=create();
  x.ports.read.mockResolvedValue({...ready,roundingMode:'floor'});expect(await x.web.load(caseId)).toBeNull();
  x.ports.read.mockResolvedValue({...ready,items:[{...item,kind:'expense'}]});expect(await x.web.load(caseId)).toBeNull();
  x.ports.read.mockResolvedValue({...ready,items:[{...item,kind:'allowance',stackingMode:'priority',stackingGroupOrdinal:1}]});
  expect(await x.web.load(caseId)).toBeNull();
  x.ports.read.mockResolvedValue({...ready,roundingMode:'documented-final-held'});expect((await x.web.load(caseId))?.view.roundingMode).toBe('documented-final-held');
 });
 it('actual one-shot proposal uses fixed scoped case and action, not form-supplied identities',async()=>{
  const x=create();const v=await x.web.load(caseId);if(!v)throw Error('fixture');
  const f=pw();f.append('caseId',actionId);f.append('stage','confirm');
  expect(await x.web.submit(v.pin,f)).toEqual({status:'proposed'});
  expect(x.ports.proof).toHaveBeenCalledWith('synthetic-only',{organizationId:org,decisionId:caseId,reviewId:actionId});
  expect(x.ports.submit).toHaveBeenCalledWith({organizationId:org,caseId,stage:'propose',actionId,token:'a'.repeat(43)});
  expect(x.ports.submit).toHaveBeenCalledTimes(1);
 });
 it('requires the same explicit terminal mode throughout independent confirmation',async()=>{
  const x=create();
  const proposed={...ready,stage:'confirm',roundingMode:'confirmed-final-yen-ceiling'};
  x.ports.read.mockResolvedValue(proposed);
  const v=await x.web.load(caseId);if(!v)throw Error('fixture');
  expect(v.view.roundingMode).toBe('confirmed-final-yen-ceiling');
  x.ports.proof.mockImplementationOnce(async()=>{
   x.ports.read.mockResolvedValue({...proposed,roundingMode:'documented-final-held'});
   return {token:'a'.repeat(43)};
  });
  expect(await x.web.submit(v.pin,pw())).toEqual({status:'held'});
  expect(x.ports.submit).not.toHaveBeenCalled();
  x.ports.read.mockResolvedValue({...proposed,roundingPin:'a'.repeat(64)});
  expect(await x.web.load(caseId)).toBeNull();
 });
 it('master inventory changes during reauthentication: no native dispatch',async()=>{
  const x=create();const v=await x.web.load(caseId);if(!v)throw Error('fixture');
  x.ports.proof.mockImplementationOnce(async()=>{x.ports.read.mockResolvedValue({...ready,items:[{...item,label:'別項目'}]});return {token:'a'.repeat(43)};});
  expect(await x.web.submit(v.pin,pw())).toEqual({status:'held'});expect(x.ports.submit).not.toHaveBeenCalled();
 });
 it('unknown transport outcome is not automatically retried',async()=>{
  const x=create();const v=await x.web.load(caseId);if(!v)throw Error('fixture');
  x.ports.submit.mockRejectedValueOnce(Error('ambiguous'));
  expect(await x.web.submit(v.pin,pw())).toEqual({status:'unknown'});expect(x.ports.submit).toHaveBeenCalledTimes(1);
 });
 it('selected result is read-only even if a caller forms a password',async()=>{
  const x=create();x.ports.read.mockResolvedValue({...ready,stage:'selected',expiresAt:null,actionId:null,canReauthenticateWithPassword:false});
  const v=await x.web.load(caseId);if(!v)throw Error('fixture');
  expect(v.view.canConfirm).toBe(false);expect(await x.web.submit(v.pin,pw())).toEqual({status:'held'});
  expect(x.ports.proof).not.toHaveBeenCalled();
 });
});
