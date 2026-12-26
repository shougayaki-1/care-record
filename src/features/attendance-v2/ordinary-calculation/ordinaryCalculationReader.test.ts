import { describe,expect,it,vi } from 'vitest';
vi.mock('server-only',()=>({}));
import { ordinaryCalculationReader } from './ordinaryCalculationReader';

const caseId='a0000000-0000-4000-8000-000000000001';
const workspace={organizationId:'a0000000-0000-4000-8000-000000000002',actorId:'a0000000-0000-4000-8000-000000000003',sessionId:'a0000000-0000-4000-8000-000000000004'};
const base={caseId,periodStart:'2026-06-01',periodEndExclusive:'2026-07-01',expiresAt:'9999-01-01T00:00:00Z'};
const held={status:'held',reason:'calendar',framePin:'a'.repeat(64),...base};
const listed={status:'ready',cases:[{...base,workerLabel:'合成担当'}]};
function ports(){
  return {permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>workspace),list:vi.fn(async()=>listed),read:vi.fn(async()=>held)};
}
describe('actual ordinary candidate reading gates',()=>{
  it('OFF does not read workspace or native',async()=>{
    const p=ports();p.permitted.mockReturnValue(false);const r=ordinaryCalculationReader(p);
    expect(await r.list()).toBeNull();expect(await r.read(caseId)).toBeNull();
    expect(p.readWorkspace).not.toHaveBeenCalled();expect(p.read).not.toHaveBeenCalled();
  });
  it('current held is a reason only, no underlying pins or numerical zero',async()=>{
    const p=ports(),r=ordinaryCalculationReader(p);
    expect(await r.read(caseId)).toEqual({status:'held',reason:'calendar',periodStart:base.periodStart,periodEndExclusive:base.periodEndExclusive});
    expect(p.read).toHaveBeenCalledTimes(2);
  });
  it('provides a server-only exact admission receipt without exposing native frame pins',async()=>{
    const p=ports(),r=ordinaryCalculationReader(p);
    expect(await r.readReceipt(caseId)).toMatchObject({
      view:{status:'held',reason:'calendar',periodStart:base.periodStart,periodEndExclusive:base.periodEndExclusive},
      workspace:expect.stringMatching(/^[0-9a-f]{64}$/),deadline:Date.parse(base.expiresAt),
    });
    expect(p.read).toHaveBeenCalledTimes(2);
    p.read.mockResolvedValueOnce({...held,caseId:workspace.actorId});
    expect(await r.readReceipt(caseId)).toBeNull();
  });
  it('drops changed authoritative pin or final workspace',async()=>{
    const p=ports();p.read.mockResolvedValueOnce(held).mockResolvedValueOnce({...held,framePin:'b'.repeat(64)});
    expect(await ordinaryCalculationReader(p).read(caseId)).toBeNull();
    const q=ports();q.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({...workspace,sessionId:caseId});
    expect(await ordinaryCalculationReader(q).read(caseId)).toBeNull();
  });
  it('only authorized current cards, ignores no additional identities or dates',async()=>{
    const p=ports();const got=await ordinaryCalculationReader(p).list();
    expect(got?.cases).toEqual([{caseId,workerLabel:'合成担当',periodStart:base.periodStart,periodEndExclusive:base.periodEndExclusive}]);
    const q=ports();q.list.mockResolvedValueOnce(listed).mockResolvedValueOnce({status:'ready',cases:[{...listed.cases[0],workerLabel:'別部署'}]});
    expect(await ordinaryCalculationReader(q).list()).toBeNull();
  });
  it('refuses expiration, malformed/unknown keys and wrong case',async()=>{
    const p=ports();p.read.mockResolvedValueOnce({...held,expiresAt:'2000-01-01T00:00:00Z'});
    expect(await ordinaryCalculationReader(p).read(caseId)).toBeNull();
    const q=ports();q.read.mockResolvedValueOnce({...held,caseId:workspace.actorId});
    expect(await ordinaryCalculationReader(q).read(caseId)).toBeNull();
  });
});
