import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({prepare:vi.fn(),write:vi.fn(),dayReturn:vi.fn(),notFound:vi.fn(()=>{throw new Error('synthetic not found');})}));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('../../../../manualRevisionServer',()=>({prepareManualCorrection:m.prepare,writeManualCorrection:m.write}));
vi.mock('../../../../ManualCorrectionPanel',()=>({ManualCorrectionPanel:()=>null}));
vi.mock('../../ownDayReturn',()=>({readOwnManualDayReturn:m.dayReturn}));
beforeEach(()=>{
  vi.resetAllMocks();
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.prepare.mockResolvedValue(null);
  m.dayReturn.mockResolvedValue({state:'unavailable'});
});
afterEach(()=>vi.unstubAllEnvs());
const day='2026-06-30';
describe('own revision return navigation',()=>{
  it('denies an unavailable exact source',async()=>{
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
  });
  it('retains exact readback and returns to independently authorized correction entry, not initial submission',async()=>{
    m.prepare.mockResolvedValue({view:{workDate:day},pin:{workspace:'a'.repeat(64)}});
    const element=await Page({params:Promise.resolve({workDate:day})});
    expect(element.props.href).toBe('/app/attendance-v2/me/manual/'+day+'/revision');
    expect(element.props.back).toBe('/app/attendance-v2/me/corrections?workDate='+day);
    expect(element.props.backLabel).toBe('訂正の日付選択へ戻る');
    expect(m.prepare).toHaveBeenCalledExactlyOnceWith({workDate:day});
    expect(m.write).not.toHaveBeenCalled();
  });
  it('allows a same-day/month return only after independent admission, preserving readback and source pin',async()=>{
    m.prepare.mockResolvedValue({view:{workDate:day},pin:{workspace:'a'.repeat(64)}});
    const href='/app/attendance-v2/me?month=2026-06&sourceDate='+day;
    m.dayReturn.mockResolvedValue({state:'available',href});
    const element=await Page({params:Promise.resolve({workDate:day})});
    expect(m.dayReturn).toHaveBeenCalledWith(day,'a'.repeat(64));
    expect(element.props.back).toBe(href);
    expect(element.props.backLabel).toBe('同じ日のマイ勤怠へ戻る');
    expect(element.props.href).toBe('/app/attendance-v2/me/manual/'+day+'/revision');
    m.dayReturn.mockResolvedValue({state:'scope-changed'});
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
    expect(m.write).not.toHaveBeenCalled();
  });
});
