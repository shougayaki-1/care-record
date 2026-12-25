import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({prepare:vi.fn(),write:vi.fn(),notFound:vi.fn(()=>{throw new Error('synthetic not found');})}));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('../../../../manualRevisionServer',()=>({prepareManualCorrection:m.prepare,writeManualCorrection:m.write}));
vi.mock('../../../../ManualCorrectionPanel',()=>({ManualCorrectionPanel:()=>null}));
beforeEach(()=>{
  vi.resetAllMocks();
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.prepare.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());
const day='2026-06-30';
describe('own revision return navigation',()=>{
  it('denies an unavailable exact source',async()=>{
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
  });
  it('retains exact readback and returns to independently authorized correction entry, not initial submission',async()=>{
    m.prepare.mockResolvedValue({view:{workDate:day},pin:{}});
    const element=await Page({params:Promise.resolve({workDate:day})});
    expect(element.props.href).toBe('/app/attendance-v2/me/manual/'+day+'/revision');
    expect(element.props.back).toBe('/app/attendance-v2/me/corrections?workDate='+day);
    expect(element.props.backLabel).toBe('訂正の日付選択へ戻る');
    expect(m.prepare).toHaveBeenCalledExactlyOnceWith({workDate:day});
    expect(m.write).not.toHaveBeenCalled();
  });
});
