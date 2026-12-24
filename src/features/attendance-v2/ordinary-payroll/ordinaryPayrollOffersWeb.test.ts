import {describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {ordinaryPayrollOffersWeb} from './ordinaryPayrollOffersWeb';
const org='10000000-0000-4000-8000-000000000000',actor='20000000-0000-4000-8000-000000000000';
const offerId='30000000-0000-4000-8000-000000000000',caseId='40000000-0000-4000-8000-000000000000';
const month='2026-06-01',scope={organizationId:org,actorId:actor,sessionId:'real-session'};
const offer={offerId,workerLabel:'合成職員',periodStart:month,expiresAt:'2099-01-01T00:00:00+09:00'};
const listed={status:'ready',offers:[offer]};
function build() {
  const p={enabled:vi.fn(()=>true),workspace:vi.fn(async()=>scope),list:vi.fn(async():Promise<unknown>=>listed),
    start:vi.fn(async():Promise<unknown>=>({status:'started',caseId}))};
  const form=new FormData();form.set('intent','start-payroll-verification-offer');
  return {p,web:ordinaryPayrollOffersWeb(p),pin:{scope,card:offer},form};
}
describe('protected payroll offer Web',()=>{
  it('reads same exact native cards with no raw classification',async()=>{
    const {web,p}=build();expect(await web.read(month)).toEqual({periodStart:month,offers:[offer],workspace:scope});
    expect(p.list.mock.calls).toEqual([[org,month],[org,month]]);
  });
  it('starts only the exact current pinned offer once and hides caseId from operator',async()=>{
    const {web,p,pin,form}=build();expect(await web.start(pin,'initial',form)).toBe('started');
    expect(p.start.mock.calls).toEqual([[org,offerId]]);
    expect(await web.start(pin,'started',form)).toBe('started');expect(p.start).toHaveBeenCalledTimes(1);
  });
  it.each(['issued-adjustment','unissued-replacement'] as const)('pins protected correction kind %s without underived prior IDs',async(offerKind)=>{
    const {web,p,pin,form}=build();
    const card={...offer,offerKind};
    p.list.mockResolvedValue({status:'ready',offers:[card]});
    expect(await web.read(month)).toEqual({periodStart:month,offers:[card],workspace:scope});
    expect(await web.start({...pin,card},'initial',form)).toBe('started');
    expect(p.start.mock.calls).toEqual([[org,offerId]]);
  });
  it('cannot start if correction kind changes after display or if a previous case ID leaks',async()=>{
    const {web,p,pin,form}=build();
    p.list.mockResolvedValue({status:'ready',offers:[{...offer,offerKind:'unissued-replacement'}]});
    expect(await web.start({...pin,card:{...offer,offerKind:'issued-adjustment'}},'initial',form)).toBe('held');
    p.list.mockResolvedValue({status:'ready',offers:[{...offer,offerKind:'issued-adjustment',previousCaseId:caseId}]});
    expect(await web.read(month)).toBeNull();
    expect(p.start).not.toHaveBeenCalled();
  });
  it('holds when session/subject changes without start',async()=>{
    const {web,p,pin,form}=build();
    p.workspace.mockResolvedValueOnce({...scope,sessionId:'other'});
    expect(await web.start(pin,'initial',form)).toBe('held');expect(p.start).not.toHaveBeenCalled();
  });
  it('holds if protected list changes or expires',async()=>{
    const {web,p,pin,form}=build();
    p.list.mockResolvedValueOnce(listed).mockResolvedValueOnce({status:'denied'});
    expect(await web.start(pin,'initial',form)).toBe('held');expect(p.start).not.toHaveBeenCalled();
  });
  it('does not call start with wrong intent or when feature off',async()=>{
    const {web,p,pin,form}=build();
    form.set('intent','approve'); expect(await web.start(pin,'initial',form)).toBe('held');
    p.enabled.mockReturnValue(false);expect(await web.read(month)).toBeNull();expect(p.start).not.toHaveBeenCalled();
  });
  it('unknown outcome never becomes automatic retry',async()=>{
    const {web,p,pin,form}=build();p.start.mockResolvedValueOnce(null);
    expect(await web.start(pin,'initial',form)).toBe('unknown');
    expect(await web.start(pin,'unknown',form)).toBe('unknown');expect(p.start).toHaveBeenCalledTimes(1);
  });
  it('denies a workspace change during the last native result',async()=>{
    const {web,p}=build();
    p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:'switched-after-last-rpc'});
    expect(await web.read(month)).toBeNull();
    expect(p.list).toHaveBeenCalledTimes(2);
  });

});
