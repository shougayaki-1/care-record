import {describe,it,expect,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {ordinaryPayrollTrialWeb,type TrialPin} from './ordinaryPayrollTrialWeb';
const org='10000000-0000-4000-8000-000000000000',actor='20000000-0000-4000-8000-000000000000',c='30000000-0000-4000-8000-000000000000';
const scope={organizationId:org,actorId:actor,sessionId:'same'};
const ctx={status:'ready' as const,caseId:c,periodStart:'2026-06-01',attendanceCloseVersion:31,rateRevision:42,
 current:{confirmedWorkedSeconds:36000,hourlyYen:1600,grossYen:16000},verificationOnly:true as const};
const pin:TrialPin={workspace:scope,context:ctx};
const result={...ctx,status:'compared',candidateHourlyYen:1700,candidateGrossYen:17000,grossDifferenceYen:1000};
function build(){
 const p={enabled:vi.fn(()=>true),workspace:vi.fn(async()=>scope),read:vi.fn(async():Promise<unknown>=>ctx),compare:vi.fn(async():Promise<unknown>=>result)};
 const form=new FormData();form.set('candidateHourlyYen','1700');return {web:ordinaryPayrollTrialWeb(p),p,form};
}
describe('nonpersisted exact one-case ordinary payroll trial',()=>{
 it('native dual-role context returns only exact visible current fields',async()=>{
  const {web,p}=build();expect(await web.read(c)).toEqual(pin);expect(p.read.mock.calls).toEqual([[org,c],[org,c]]);
 });
 it('actual 10h * +100 input yields 1000 delta, without write ports',async()=>{
  const {web,p,form}=build();const actualPin=await web.read(c);if(!actualPin)throw Error('fixture denied');
  expect(await web.compare(actualPin,form)).toEqual({status:'compared',candidateHourlyYen:1700,candidateGrossYen:17000,grossDifferenceYen:1000});
  expect(p.compare.mock.calls).toEqual([[{organizationId:org,caseId:c,closeVersion:31,rateVersion:42,candidateHourlyYen:1700}]]);
 });
 it('requires native dual permission before compare',async()=>{
  const {web,p,form}=build();p.read.mockResolvedValueOnce({status:'denied'});
  expect(await web.compare(pin,form)).toEqual({status:'held'});expect(p.compare).not.toHaveBeenCalled();
 });
 it('does not disclose result when last native roundtrip loses selected session',async()=>{
  const {web,p}=build();p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:'other'});
  expect(await web.read(c)).toBeNull();
 });
 it('denies newer/stale mode/rate/close and hidden fields',async()=>{
  const {web,p,form}=build();p.read.mockResolvedValueOnce({...ctx,rateRevision:43});
  expect(await web.compare(pin,form)).toEqual({status:'held'});expect(p.compare).not.toHaveBeenCalled();
  p.compare.mockResolvedValueOnce({...result,hiddenTenantTotal:123});
  expect(await web.compare(pin,form)).toEqual({status:'held'});expect(p.compare).toHaveBeenCalledTimes(1);
 });
 it('denies inconsistent arithmetic or unauthorized changed case',async()=>{
  const {web,p,form}=build();
  p.compare.mockResolvedValueOnce({...result,candidateGrossYen:17001});
  expect(await web.compare(pin,form)).toEqual({status:'held'});
  p.compare.mockResolvedValueOnce({...result,caseId:'40000000-0000-4000-8000-000000000000'});
  expect(await web.compare(pin,form)).toEqual({status:'held'});expect(p.compare).toHaveBeenCalledTimes(2);
 });
 it('denies invalid alternative rate, no auto default',async()=>{
  const {web,p,form}=build();form.set('candidateHourlyYen','1e3');
  expect(await web.compare(pin,form)).toEqual({status:'held'});expect(p.compare).not.toHaveBeenCalled();
 });
 it('native refused/rounding unknown stays held and flag off performs no native read',async()=>{
  const {web,p,form}=build();p.compare.mockResolvedValueOnce({status:'held'});expect(await web.compare(pin,form)).toEqual({status:'held'});
  p.read.mockClear();p.enabled.mockReturnValue(false);expect(await web.read(c)).toBeNull();expect(p.read).not.toHaveBeenCalled();
 });
});
