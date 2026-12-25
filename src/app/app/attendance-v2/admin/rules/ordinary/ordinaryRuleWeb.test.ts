import {describe,expect,it,vi} from 'vitest';
import {ordinaryRuleWeb,parseOrdinaryRuleCursor,readOrdinaryRuleEntry,type OrdinaryRulePorts} from './ordinaryRuleWeb';
const id=(n:number)=>`a0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const w={organizationId:id(1),actorId:id(2),sessionId:id(3)};
const summary={regime:'ordinary',weekStartsOn:0,dailyLimitSeconds:28800,weeklyLimitSeconds:144000,
 nightWindow:{startSecond:79200,endSecond:18000},monthlyOvertimePeriod:{startDay:1},
 crossWeekAllocation:'unresolved',payrollBoundaryAllocation:'unresolved'};
const t={id:id(4),stage:'propose',workerLabel:'合成職員',officeLabel:'Synthetic office',from:'2027-01-01',until:'2027-02-01',
 expiresAt:'2099-01-01T00:00:00Z',canReauthenticateWithPassword:true,summary};
const d={...t,reviewId:id(5)};
function create(){
 let on=true;
 const ports={
  permitted:()=>on,workspace:vi.fn(async()=>w as unknown),
  list:vi.fn(async()=>({status:'ready',tasks:[t],next:null}) as unknown),
  read:vi.fn(async()=>d as unknown),proof:vi.fn(async()=>({token:'a'.repeat(43)})),
  submit:vi.fn(async()=>({status:'proposed'}) as unknown),
 } satisfies OrdinaryRulePorts;
 return {ports,web:ordinaryRuleWeb(ports),off:()=>{on=false;}};
}
function pw(){const f=new FormData();f.append('password','synthetic-only');return f;}
describe('Q36 protected ordinary rule Web boundary',()=>{
 it('OFF does not read workspace/RPC even when URL is supplied',async()=>{
  const x=create();x.off();expect(await x.web.list()).toBeNull();expect(await x.web.load(id(4))).toBeNull();
  expect(x.ports.workspace).not.toHaveBeenCalled();expect(x.ports.list).not.toHaveBeenCalled();expect(x.ports.read).not.toHaveBeenCalled();
 });
 it('strict cursor, repeated actual current scoped list, opaque next',async()=>{
  const x=create();expect(parseOrdinaryRuleCursor(undefined)).toBeNull();expect(parseOrdinaryRuleCursor([id(2)])).toBeUndefined();
  expect(await x.web.list('not-a-uuid')).toBeNull();expect(x.ports.list).not.toHaveBeenCalled();
  const tasks=Array.from({length:20},(_,i)=>({...t,id:id(i+10)}));
  x.ports.list.mockResolvedValue({status:'ready',tasks,next:tasks[19].id});
  expect((await x.web.list())?.next).toBe(tasks[19].id);
  expect(x.ports.list).toHaveBeenCalledTimes(2);
  expect(x.ports.list).toHaveBeenCalledWith(w.organizationId,null);
  // A cursor is never a member of its own continuation (even if a backend regresses).
  expect(await x.web.list(tasks[0].id)).toBeNull();
 });
 it('rejects expired, duplicate, altered or unexpected list evidence',async()=>{
  const x=create();
  for(const items of [[{...t,expiresAt:'1999-01-01T00:00:00Z'}],[t,t],[{...t,sourceId:id(8)}],[{...t,workerLabel:'x\u202ey'}]]){
    x.ports.list.mockResolvedValue({status:'ready',tasks:items,next:null});
    expect(await x.web.list()).toBeNull();
  }
 });
 it('rejects same scope loss and changes after sibling root reads',async()=>{
  const x=create();
  expect(await readOrdinaryRuleEntry(x.ports,async()=>{x.ports.list.mockResolvedValue({status:'denied'});})).toBeNull();
  expect(x.ports.list).toHaveBeenCalledTimes(2);
  const y=create();expect(await readOrdinaryRuleEntry(y.ports,async()=>{y.ports.workspace.mockResolvedValue({...w,sessionId:id(8)});})).toBeNull();
  expect(y.ports.list).toHaveBeenCalledTimes(1);
 });
 it('root exposes only live stage availability and same scope hash',async()=>{
  const x=create();
  const r=await readOrdinaryRuleEntry(x.ports);
  expect(r).toEqual({workspace:expect.any(String),proposalUntil:Date.parse(t.expiresAt),confirmationUntil:null});
  expect(Object.keys(r??{})).toEqual(['workspace','proposalUntil','confirmationUntil']);
 });
 it('detail is exact, hides review id and disallows unapproved numerical regime',async()=>{
  const x=create();expect(await x.web.load(id(6))).toBeNull();
  expect((await x.web.load(id(4)))?.view).toEqual(t);
  for(const changed of [{...summary,weeklyLimitSeconds:0},{...summary,regime:'variable'},{...summary,crossWeekAllocation:'verified'},
   {...summary,monthlyOvertimePeriod:{startDay:31}},{...summary,extra:'value'}]){
    x.ports.read.mockResolvedValue({...d,summary:changed});expect(await x.web.load(id(4))).toBeNull();
  }
  x.ports.read.mockResolvedValue({...d,summary:{...summary,weeklyLimitSeconds:158400}});
  expect((await x.web.load(id(4)))?.view.summary.weeklyLimitSeconds).toBe(158400);
 });
 it('real proposal uses protected server reference rather than form values',async()=>{
  const x=create();const loaded=await x.web.load(id(4));if(!loaded)throw Error('fixture');
  const f=pw();f.append('stage','confirm');f.append('caseId',id(8));
  expect(await x.web.submit(loaded.pin,f)).toEqual({status:'proposed'});
  expect(x.ports.proof).toHaveBeenCalledWith('synthetic-only',{organizationId:w.organizationId,decisionId:id(4),reviewId:id(5)});
  expect(x.ports.submit).toHaveBeenCalledWith({organizationId:w.organizationId,caseId:id(4),reviewId:id(5),stage:'propose',token:'a'.repeat(43)});
  expect(x.ports.submit).toHaveBeenCalledTimes(1);
 });
 it('current scope/evidence change after password proof cannot cause dispatch',async()=>{
  const x=create();const loaded=await x.web.load(id(4));if(!loaded)throw Error('fixture');
  x.ports.proof.mockImplementationOnce(async()=>{x.ports.read.mockResolvedValue({...d,summary:{...summary,weekStartsOn:1}});return {token:'a'.repeat(43)};});
  expect(await x.web.submit(loaded.pin,pw())).toEqual({status:'held'});expect(x.ports.submit).not.toHaveBeenCalled();
 });
 it('independent confirmation path, unknown one-shot, rejects mismatched success',async()=>{
  const x=create();x.ports.read.mockResolvedValue({...d,stage:'confirm'});
  const loaded=await x.web.load(id(4));if(!loaded)throw Error('fixture');
  x.ports.submit.mockResolvedValue({status:'confirmed'});
  expect(await x.web.submit(loaded.pin,pw())).toEqual({status:'confirmed'});
  expect(x.ports.submit).toHaveBeenCalledWith(expect.objectContaining({stage:'confirm'}));
  x.ports.submit.mockRejectedValueOnce(Error('timeout'));
  expect(await x.web.submit(loaded.pin,pw())).toEqual({status:'unknown'});
  expect(x.ports.submit).toHaveBeenCalledTimes(2);
  x.ports.submit.mockResolvedValue({status:'proposed'});
  expect(await x.web.submit(loaded.pin,pw())).toEqual({status:'unknown'});
 });
 it('non-password role is read-only and late OFF after dispatch is unknown',async()=>{
  const x=create();x.ports.read.mockResolvedValue({...d,canReauthenticateWithPassword:false});
  const loaded=await x.web.load(id(4));if(!loaded)throw Error('fixture');
  expect(await x.web.submit(loaded.pin,pw())).toEqual({status:'held'});
  expect(x.ports.proof).not.toHaveBeenCalled();
  const y=create();const fresh=await y.web.load(id(4));if(!fresh)throw Error('fixture');
  y.ports.submit.mockImplementationOnce(async()=>{y.off();return {status:'proposed'};});
  expect(await y.web.submit(fresh.pin,pw())).toEqual({status:'unknown'});
 });
});
