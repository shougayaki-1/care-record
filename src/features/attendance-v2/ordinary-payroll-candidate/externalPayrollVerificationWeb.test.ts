import {describe,it,expect,vi,beforeEach} from 'vitest';
vi.mock('server-only',()=>({}));
import {externalPayrollVerificationHandler} from './externalPayrollVerificationWeb';
const actorId='10000000-0000-4000-8000-000000000001',organizationId='10000000-0000-4000-8000-000000000002';
const sessionId='10000000-0000-4000-8000-000000000003',caseId='10000000-0000-4000-8000-000000000004';
const resultId='10000000-0000-4000-8000-000000000005',reviewId='10000000-0000-4000-8000-000000000006';
const requestId='10000000-0000-4000-8000-000000000007';
const token='x'.repeat(43),pin='a'.repeat(64);
const now=()=>new Date(Date.now()+60000).toISOString();
function fixture(){
  let enabled=true;
  const c={status:'ready',sourceKind:'external-confirmed',resultId,caseId,stage:'review',progress:'pending',deadline:now(),
    canReauthenticateWithPassword:true,proofActionId:resultId,reviewId,workedSeconds:36000,grossYen:17800,pin};
  const ports={permitted:()=>enabled,workspace:vi.fn(async()=>({actorId,organizationId,sessionId})),
    read:vi.fn(async():Promise<unknown>=>c),proof:vi.fn(async()=>({token})),apply:vi.fn(async():Promise<unknown>=>({status:'reviewed'}))};
  return {c,ports,handler:externalPayrollVerificationHandler(ports),disable:()=>{enabled=false;}};
}
function password(){const f=new FormData();f.set('password','synthetic');return f;}
describe('external result Web authorization gate',()=>{
  beforeEach(()=>vi.clearAllMocks());
  it('does not contact native read or mint proof while OFF',async()=>{
    const f=fixture();f.disable();
    expect(await f.handler.read(caseId)).toBeNull();expect(f.ports.read).not.toHaveBeenCalled();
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
