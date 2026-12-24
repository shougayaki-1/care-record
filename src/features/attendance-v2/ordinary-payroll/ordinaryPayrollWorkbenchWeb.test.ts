import {describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {ordinaryPayrollWorkbenchWeb,previousPayrollMonth} from './ordinaryPayrollWorkbenchWeb';

const workspace={organizationId:'10000000-0000-4000-8000-000000000000',actorId:'20000000-0000-4000-8000-000000000000',sessionId:'signed-session'};
const periodStart='2026-06-01';
const task={caseId:'30000000-0000-4000-8000-000000000000',workerLabel:'合成職員',periodStart,stage:'review' as const,expiresAt:'2099-01-01T00:00:00+09:00'};
const offer={offerId:'40000000-0000-4000-8000-000000000000',workerLabel:'合成職員',periodStart,expiresAt:'2099-01-01T00:00:00+09:00',offerKind:'issued-adjustment' as const};
const page={periodStart,workspace,tasks:[task]},offerPage={periodStart,workspace,offers:[offer]};
const date=new Date('2026-06-30T15:00:00Z');
function build(){
  const p={enabled:vi.fn(()=>true),workspace:vi.fn(async()=>workspace),
    tasks:vi.fn(async():Promise<typeof page|null>=>null),offers:vi.fn(async():Promise<typeof offerPage|null>=>null)};
  return {p,web:ordinaryPayrollWorkbenchWeb(p)};
}
describe('ordinary payroll root admission uses existing workbench',()=>{
  it('uses last complete month in JST at the month boundary',()=>{
    expect(previousPayrollMonth(new Date('2026-06-30T14:59:59Z'))).toBe('2026-05-01');
    expect(previousPayrollMonth(date)).toBe(periodStart);
  });
  it('returns only same-workspace month when an actual authorized task exists',async()=>{
    const {p,web}=build();p.tasks.mockResolvedValue(page);
    expect(await web.readEntry(date)).toEqual({workspace,month:'2026-06'});
    expect(p.tasks).toHaveBeenCalledWith(periodStart);expect(p.offers).toHaveBeenCalledWith(periodStart);
  });
  it('admits protected offers without a payroll detail role and no broader payload',async()=>{
    const {p,web}=build();p.offers.mockResolvedValue(offerPage);
    expect(await web.readEntry(date)).toEqual({workspace,month:'2026-06'});
  });
  it('no native admissible case or offer (including no formal setup) is not admission',async()=>{
    const {p,web}=build();
    expect(await web.readEntry(date)).toBeNull();
    p.tasks.mockResolvedValue({...page,tasks:[]});
    expect(await web.readEntry(date)).toBeNull();
  });
  it('rejects a result from another workspace even if the other list is valid',async()=>{
    const {p,web}=build();p.tasks.mockResolvedValue(page);
    p.offers.mockResolvedValue({...offerPage,workspace:{...workspace,sessionId:'other'}});
    expect(await web.readEntry(date)).toBeNull();
  });
  it('rejects changed final session/flag and expired or mismatched month receipts',async()=>{
    const {p,web}=build();p.tasks.mockResolvedValue(page);
    p.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({...workspace,sessionId:'new'});
    expect(await web.readEntry(date)).toBeNull();
    p.tasks.mockResolvedValue({...page,tasks:[{...task,expiresAt:'2000-01-01T00:00:00+09:00'}]});
    expect(await web.readEntry(date)).toBeNull();
    p.tasks.mockResolvedValue({...page,periodStart:'2026-05-01'});
    expect(await web.readEntry(date)).toBeNull();
    p.enabled.mockReturnValue(false);p.tasks.mockClear();p.offers.mockClear();
    expect(await web.readEntry(date)).toBeNull();
    expect(p.tasks).not.toHaveBeenCalled();expect(p.offers).not.toHaveBeenCalled();
  });
});
