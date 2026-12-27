import {describe,expect,it,vi} from 'vitest';
import {allocationClaimWeb,exactAllocationOperand,type AllocationClaimPorts} from './allocationClaimWeb';

const id='a0000000-0000-4000-8000-000000000001';
const workspace={organizationId:'a0000000-0000-4000-8000-000000000002',actorId:'a0000000-0000-4000-8000-000000000003',sessionId:'a0000000-0000-4000-8000-000000000004'};
const actionId='a0000000-0000-4000-8000-000000000005';
const expiration='9999-01-01T00:00:00Z';
const base={caseId:id,stage:'submit',workerLabel:'合成職員',workDate:'2026-06-20',periodFrom:'2026-06-01',periodUntil:'2026-07-01',
 itemLabel:'合成距離',kind:'expense',unit:'distance',replacesPrior:false,expiresAt:expiration};
const view={...base,status:'ready',operand:null,actionId,canReauthenticateWithPassword:true};
function ports(){
 return {permitted:vi.fn(()=>true),workspace:vi.fn<()=>Promise<unknown>>().mockResolvedValue(workspace),
   list:vi.fn<AllocationClaimPorts['list']>().mockResolvedValue({status:'ready',tasks:[base],nextCursor:null}),
   read:vi.fn<AllocationClaimPorts['read']>().mockResolvedValue(view),
   proof:vi.fn<AllocationClaimPorts['proof']>().mockResolvedValue({token:'a'.repeat(43)}),
   act:vi.fn<AllocationClaimPorts['act']>().mockResolvedValue({status:'submitted'})} satisfies AllocationClaimPorts;
}
function form(operand:string){
 const value=new FormData();value.append('password','synthetic-password');value.append('operand',operand);value.append('sourceReceipt',id);return value;
}
function confirmForm(value:string){
 const form=new FormData();form.set('password','synthetic-password');form.set('decision',value);form.set('sourceReceipt',value==='returned'?'':id);return form;
}
describe('allocation operational source forms (injected synthetic native responses)',()=>{
 it('retains explicit zero and original decimal precision without inference',()=>{
   for(const v of ['0','1','0.000001','10.2000','999999.999999'])expect(exactAllocationOperand('distance',v)).toBe(true);
   for(const v of ['0','500','0.000001','100000000.000000'])expect(exactAllocationOperand('actual-cost',v)).toBe(true);
   for(const v of ['0','1'])expect(exactAllocationOperand('visit',v)).toBe(true);
   for(const v of ['',null,0,' 0','00','-1','1e3','1.0000000','1000000','10\n','1\u200b'])expect(exactAllocationOperand('distance',v)).toBe(false);
   for(const v of ['2','0.0','-1',''])expect(exactAllocationOperand('visit',v)).toBe(false);
   for(const v of ['100000000.000001','100000001','100000001.1','500.0000001'])expect(exactAllocationOperand('actual-cost',v)).toBe(false);
 });
 it('does not query the session, case, or list when feature is OFF',async()=>{
   const p=ports();p.permitted.mockReturnValue(false);const web=allocationClaimWeb(p);
   expect(await web.readInbox()).toBeNull();expect(await web.load(id)).toBeNull();
   expect(p.workspace).not.toHaveBeenCalled();expect(p.list).not.toHaveBeenCalled();expect(p.read).not.toHaveBeenCalled();
 });
 it('requires exact shape, current workspace/expiry and repeated list/detail read',async()=>{
  const p=ports();const web=allocationClaimWeb(p);
  const inbox=await web.readInbox();expect(inbox?.tasks).toEqual([base]);expect(p.list).toHaveBeenCalledTimes(2);
  const found=await web.load(id);expect(found?.view).toMatchObject({stage:'submit',operand:null,canAct:true});
  expect(found?.view).not.toHaveProperty('actionId');expect(found?.view).not.toHaveProperty('expiresAt');expect(p.read).toHaveBeenCalledTimes(2);
  for(const invalid of [{...view,rawSourceId:id},{...view,expiresAt:'2000-01-01T00:00:00Z'},{...view,kind:'allowance',unit:'actual-cost'},{...view,operand:'0'}]){
   const q=ports();q.read.mockResolvedValue(invalid);expect(await allocationClaimWeb(q).load(id)).toBeNull();
  }
  const q=ports();q.workspace.mockResolvedValueOnce(workspace).mockResolvedValue({...workspace,sessionId:id});
  expect(await allocationClaimWeb(q).load(id)).toBeNull();
 });
 it('submits only the actual measured operand on the authorized immutable case with one bound reauthentication',async()=>{
  const p=ports();const web=allocationClaimWeb(p);const pin=(await web.load(id))!.pin!;
  expect(await web.submit(pin,form('10.2000'))).toEqual({status:'submitted'});
  expect(p.proof).toHaveBeenCalledExactlyOnceWith('synthetic-password',{organizationId:workspace.organizationId,decisionId:id,reviewId:actionId});
  expect(p.act).toHaveBeenCalledExactlyOnceWith({organizationId:workspace.organizationId,caseId:id,stage:'submit',actionId,operand:'10.2000',decision:null,token:'a'.repeat(43)});
  const invalid=form('10.1234567');expect(await web.submit(pin,invalid)).toEqual({status:'held'});
  expect(p.act).toHaveBeenCalledTimes(1);
 });
 it('requires the exact protected custody receipt before submitting or confirming; return remains possible',async()=>{
  const p=ports(),web=allocationClaimWeb(p),pin=(await web.load(id))!.pin!;
  for(const alteration of ['','other-case',id.toUpperCase()]){
   const f=form('1');f.set('sourceReceipt',alteration);expect(await web.submit(pin,f)).toEqual({status:'held'});
  }
  const missing=form('1');missing.delete('sourceReceipt');expect(await web.submit(pin,missing)).toEqual({status:'held'});
  const duplicate=form('1');duplicate.append('sourceReceipt',id);expect(await web.submit(pin,duplicate)).toEqual({status:'held'});
  expect(p.proof).not.toHaveBeenCalled();expect(p.act).not.toHaveBeenCalled();
  p.read.mockResolvedValue({...view,stage:'confirm',operand:'0'});
  const confirm=(await web.load(id))!.pin!;const incorrect=confirmForm('confirmed');incorrect.set('sourceReceipt','');
  expect(await web.submit(confirm,incorrect)).toEqual({status:'held'});expect(p.proof).not.toHaveBeenCalled();
  p.act.mockResolvedValue({status:'returned'});
  expect(await web.submit(confirm,confirmForm('returned'))).toEqual({status:'returned'});
  expect(p.act).toHaveBeenCalledTimes(1);
 });
 it('independent confirmation acts on the already submitted operand; it cannot substitute a value',async()=>{
  const p=ports();p.read.mockResolvedValue({...view,stage:'confirm',operand:'0.0010'});
  p.act.mockResolvedValue({status:'confirmed'});
  const web=allocationClaimWeb(p),pin=(await web.load(id))!.pin!;
  const f=confirmForm('confirmed');f.append('operand','100');
  expect(await web.submit(pin,f)).toEqual({status:'held'});expect(p.act).not.toHaveBeenCalled();
  expect(await web.submit(pin,confirmForm('confirmed'))).toEqual({status:'confirmed'});
  expect(p.act).toHaveBeenCalledExactlyOnceWith({organizationId:workspace.organizationId,caseId:id,stage:'confirm',actionId,operand:null,decision:'confirmed',token:'a'.repeat(43)});
 });
 it('withholds changed source/operand/stage/actor before dispatch and never replays an unknown response',async()=>{
  const p=ports();const web=allocationClaimWeb(p);const pin=(await web.load(id))!.pin!;
  p.proof.mockImplementationOnce(async()=>{p.read.mockResolvedValueOnce({...view,itemLabel:'別の項目'});return {token:'a'.repeat(43)};});
  expect(await web.submit(pin,form('0'))).toEqual({status:'held'});expect(p.act).not.toHaveBeenCalled();
  p.act.mockRejectedValueOnce(Error('synthetic uncertain result'));
  expect(await web.submit(pin,form('0'))).toEqual({status:'unknown'});expect(p.act).toHaveBeenCalledTimes(1);
 });
 it('a selected or returned receipt is read-only; no action or source ID is projected',async()=>{
  for(const stage of ['confirmed','returned','pending'] as const){
   const p=ports();p.read.mockResolvedValue({...view,stage,operand:'0',actionId:null,canReauthenticateWithPassword:false});
   const found=await allocationClaimWeb(p).load(id);
   expect(found).toMatchObject({view:{stage,operand:'0',canAct:false},pin:null});
  }
 });
 it('passes only a canonical continuation and fails closed on stale or unadmitted pages',async()=>{
  const p=ports(),web=allocationClaimWeb(p);
  expect(await web.readInbox('not-a-uuid')).toBeNull();expect(p.list).not.toHaveBeenCalled();
  const cursor='a0000000-0000-4000-8000-000000000009';
  await web.readInbox(cursor);
  expect(p.list).toHaveBeenCalledWith(workspace.organizationId,cursor);
  p.list.mockResolvedValueOnce({status:'ready',tasks:[base],nextCursor:null}).mockResolvedValueOnce({status:'denied'});
  expect(await web.readInbox()).toBeNull();
 });
});

describe('authorized claim inbox return',()=>{
 const after='90000000-0000-4000-8000-000000000001';
 it('requires a stable page containing the case between the two detail reads',async()=>{
  const p=ports();
  const result=await allocationClaimWeb(p).load(id,after);
  expect(result?.returnAfter).toBe(after);
  expect(p.list.mock.calls).toEqual([[workspace.organizationId,after],[workspace.organizationId,after]]);
  expect(p.read.mock.invocationCallOrder[0]).toBeLessThan(p.list.mock.invocationCallOrder[0]);
  expect(p.list.mock.invocationCallOrder[1]).toBeLessThan(p.read.mock.invocationCallOrder[1]);
  expect(result?.pin).not.toHaveProperty('returnAfter');
  expect(p.act).not.toHaveBeenCalled();
 });
 it('never forwards an arbitrary URL, repeated cursor or nonpreceding case',async()=>{
  const p=ports();
  for(const cursor of ['https://other.invalid', [after,after],id,actionId]){
   const result=await allocationClaimWeb(p).load(id,cursor);
   expect(result?.view.caseId).toBe(id);
   expect(result?.returnAfter).toBeUndefined();
  }
  expect(p.list).not.toHaveBeenCalled();
 });
 it('falls back to the first page for denied, unrelated, expired or changing cursors',async()=>{
  for(const data of [{status:'denied'},null,...[{caseId:actionId},{expiresAt:'2000-01-01T00:00:00Z'},{workerLabel:'別の表示'}]
    .map(change=>({status:'ready',tasks:[{...base,...change}],nextCursor:null}))]){
   const p=ports();
   p.list.mockResolvedValueOnce({status:'ready',tasks:[base],nextCursor:null}).mockResolvedValueOnce(data);
   const result=await allocationClaimWeb(p).load(id,after);
   expect(result?.view.caseId).toBe(id);
   expect(result?.returnAfter).toBeUndefined();
  }
 });
 it('fails closed on principal changes even when the optional page is denied',async()=>{
  for(const key of ['sessionId','actorId','organizationId']){
   const p=ports();
   p.list.mockImplementationOnce(async()=>{
    p.workspace.mockResolvedValueOnce({...workspace,[key]:actionId});
    return {status:'denied'};
   });
   expect(await allocationClaimWeb(p).load(id,after)).toBeNull();
   expect(p.list).toHaveBeenCalledExactlyOnceWith(workspace.organizationId,after);
   expect(p.read).toHaveBeenCalledOnce();
  }
 });
 it('does not disclose stale detail after the optional page lookup',async()=>{
  const p=ports();
  p.read.mockResolvedValueOnce(view).mockResolvedValueOnce({...view,workerLabel:'変更後'});
  expect(await allocationClaimWeb(p).load(id,after)).toBeNull();
 });
});

it('does not attach a stable list with a different stage for the same case',async()=>{
 const p=ports();
 p.list.mockResolvedValue({status:'ready',tasks:[{...base,stage:'confirmed'}],nextCursor:null});
 const loaded=await allocationClaimWeb(p).load(id,'90000000-0000-4000-8000-000000000001');
 expect(loaded?.view.stage).toBe('submit');
 expect(loaded?.returnAfter).toBeUndefined();
});

it('does not probe the inbox for a different workspace after a decision',async()=>{
 const p=ports();
 const web=allocationClaimWeb(p);
 const original=await web.load(id);
 expect(original?.pin).toBeTruthy();
 p.workspace.mockResolvedValue({...workspace,sessionId:'b0000000-0000-4000-8000-000000000009'});
 expect(await web.readInbox(null,undefined,original!.pin!.workspace)).toBeNull();
 expect(p.list).not.toHaveBeenCalled();
});
