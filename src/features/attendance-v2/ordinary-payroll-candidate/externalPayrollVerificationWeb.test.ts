import {describe,it,expect,vi,beforeEach} from 'vitest';
vi.mock('server-only',()=>({}));
import {externalPayrollVerificationHandler} from './externalPayrollVerificationWeb';
import {pinWorkspace} from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import type {CandidateReceipt} from './ordinaryPayrollCandidateReader';
const actorId='10000000-0000-4000-8000-000000000001',organizationId='10000000-0000-4000-8000-000000000002';
const sessionId='10000000-0000-4000-8000-000000000003',caseId='10000000-0000-4000-8000-000000000004';
const resultId='10000000-0000-4000-8000-000000000005',reviewId='10000000-0000-4000-8000-000000000006';
const requestId='10000000-0000-4000-8000-000000000007';
const token='x'.repeat(43),pin='a'.repeat(64);
const now=()=>new Date(Date.now()+60000).toISOString();
const gross={numeratorYen:'17800',denominator:'1'};
const zero={numeratorYen:'0',denominator:'1'};
const comparison=()=>({
  caseId,workspace:pinWorkspace({actorId,organizationId,sessionId}),deadline:Date.now()+120000,sealVersion:13,
  view:{
    status:'internal-comparison',sourceKind:'external-confirmed',sourceFamily:'legacy-manual',formalPayroll:false,
    reviewState:'internal-comparison-only',periodStart:'2027-01-01',periodEndExclusive:'2027-02-01',
    hourlyYen:'1600',workedSeconds:36000,base:gross,statutory:[],overtimeNightSeconds:0,holidayNightSeconds:0,
    discretionary:[],expenses:[],totalStatutoryRequired:zero,totalShortfall:zero,totalProposedStatutory:zero,
    selectedAllowanceTotal:zero,proposedGross:gross,expenseTotal:zero,
  },
} satisfies CandidateReceipt);
function fixture(){
  let enabled=true;
  const c={status:'ready',sourceKind:'external-confirmed',resultId,caseId,stage:'review',progress:'pending',deadline:now(),
    canReauthenticateWithPassword:true,proofActionId:resultId,reviewId,workedSeconds:36000,grossYen:17800,pin};
  const ports={permitted:()=>enabled,workspace:vi.fn(async()=>({actorId,organizationId,sessionId})),
    comparison:vi.fn(async():Promise<CandidateReceipt|null>=>comparison()),
    read:vi.fn(async():Promise<unknown>=>c),proof:vi.fn(async()=>({token})),apply:vi.fn(async():Promise<unknown>=>({status:'reviewed'}))};
  return {c,ports,handler:externalPayrollVerificationHandler(ports),disable:()=>{enabled=false;}};
}
function password(){const f=new FormData();f.set('password','synthetic');return f;}
describe('external result Web authorization gate',()=>{
  beforeEach(()=>vi.clearAllMocks());
  it('does not contact native read or mint proof while OFF',async()=>{
    const f=fixture();f.disable();
    expect(await f.handler.read(caseId)).toBeNull();expect(f.ports.read).not.toHaveBeenCalled();
    expect(await f.handler.readAssignment(caseId)).toBeNull();expect(f.ports.comparison).not.toHaveBeenCalled();
  });
  it('reads just the independently assigned stage before opening the actual comparison',async()=>{
    const f=fixture();
    const item=await f.handler.readAssignment(caseId);
    expect(item).toEqual({stage:'review',progress:'pending',kind:'external',pin:expect.any(Object)});
    expect(f.ports.read).toHaveBeenCalledTimes(2);
    expect(f.ports.comparison).not.toHaveBeenCalled();
    const detail=await f.handler.read(caseId);
    expect(detail?.view.sealVersion).toBe(13);
    expect(f.ports.read.mock.invocationCallOrder[2]).toBeLessThan(f.ports.comparison.mock.invocationCallOrder[0]);
    expect(f.ports.read.mock.invocationCallOrder[3]).toBeGreaterThan(f.ports.comparison.mock.invocationCallOrder[0]);
    expect(f.ports.proof).not.toHaveBeenCalled();
    expect(f.ports.apply).not.toHaveBeenCalled();
  });
  it('holds missing, stale, fractional or conflicting comparison evidence before any action',async()=>{
    const c=comparison();
    for(const changed of [
      null,{...c,caseId:requestId},{...c,deadline:Date.now()-1},{...c,workspace:'different-session'},
      {...c,sealVersion:null},{...c,view:{...c.view,workedSeconds:35999}},
      {...c,view:{...c.view,proposedGross:{...gross,numeratorYen:'17799'}}},
      {...c,view:{...c.view,proposedGross:{numeratorYen:'35601',denominator:'2'}}},
      {...c,view:{...c.view,reviewState:'shortfall-held' as const}},
    ]){
      const f=fixture();f.ports.comparison.mockResolvedValue(changed);
      expect(await f.handler.read(caseId)).toBeNull();
      expect(f.ports.proof).not.toHaveBeenCalled();
      expect(f.ports.apply).not.toHaveBeenCalled();
    }
  });
  it('rejects equal amounts after a dependency or assignment changed during the Web read',async()=>{
    const f=fixture();
    f.ports.comparison.mockImplementationOnce(async()=>{f.c.pin='b'.repeat(64);return comparison();});
    expect(await f.handler.read(caseId)).toBeNull();
    f.c.progress='waiting';
    expect(await f.handler.readAssignment(caseId)).toBeNull();
    expect(f.ports.apply).not.toHaveBeenCalled();
  });
  it('delivers only an exact same-seal nonpayment document after the final observation',async()=>{
    const document={documentKind:'external-confirmed-nonpayment-v1',recordId:reviewId,sealVersion:13,
      workedSeconds:36000,grossYen:17800,sourceKind:'external-confirmed',formalPayroll:false};
    for(const changed of [document,{...document,sealVersion:12},{...document,grossYen:17801},
      {...document,workedSeconds:36001},{...document,formalPayroll:true},{...document,sourceKind:'internal'}]){
      const f=fixture();
      f.ports.read.mockResolvedValue({...f.c,stage:'retrieve',canReauthenticateWithPassword:false,
        workedSeconds:null,grossYen:null,proofActionId:null,reviewId:null});
      const detail=await f.handler.read(caseId);
      expect(detail?.view).toMatchObject({grossYen:null,workedSeconds:null});
      const reply={status:'retrieved',document:changed};
      f.ports.apply.mockResolvedValue(reply);
      expect(await f.handler.dispatch(detail!.pin,requestId,new FormData()))
        .toEqual(changed===document?reply:{status:'unknown'});
      expect(f.ports.apply).toHaveBeenCalledTimes(1);
      expect(f.ports.proof).not.toHaveBeenCalled();
    }
  });
  it('binds independent approved decision and exact stage before password proof',async()=>{
    const f=fixture();const read=await f.handler.read(caseId);expect(read?.view).toMatchObject({grossYen:17800,workedSeconds:36000});
    expect(await f.handler.dispatch(read!.pin,requestId,password())).toEqual({status:'reviewed'});
    expect(f.ports.proof).toHaveBeenCalledWith('synthetic',{organizationId,decisionId:resultId,reviewId});
    expect(f.ports.apply).toHaveBeenCalledWith({organizationId,resultId,stage:'review',pin,requestId,token});
  });
  it('rejects different decision id, extra form scope or source kind',async()=>{
    const f=fixture();const read=await f.handler.read(caseId);
    f.c.proofActionId=caseId;expect(await f.handler.dispatch(read!.pin,requestId,password())).toEqual({status:'held'});
    f.c.proofActionId=resultId;const form=password();form.set('grossYen','0');
    expect(await f.handler.dispatch(read!.pin,requestId,form)).toEqual({status:'held'});
    f.c.sourceKind='internal';expect(await f.handler.read(caseId)).toBeNull();expect(f.ports.proof).not.toHaveBeenCalled();
  });
  it('stops if result scope changes while reauth succeeds',async()=>{
    const f=fixture();const read=await f.handler.read(caseId);
    f.ports.proof.mockImplementationOnce(async()=>{f.c.grossYen=0;return {token};});
    expect(await f.handler.dispatch(read!.pin,requestId,password())).toEqual({status:'held'});
    expect(f.ports.apply).not.toHaveBeenCalled();
  });
  it('unknown sent response is not retried and no stale receipt leaks',async()=>{
    const f=fixture();const read=await f.handler.read(caseId);
    f.ports.apply.mockImplementationOnce(async()=>{f.disable();return {status:'reviewed'};});
    expect(await f.handler.dispatch(read!.pin,requestId,password())).toEqual({status:'unknown'});
    expect(f.ports.apply).toHaveBeenCalledTimes(1);
  });
});
