import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({entry:vi.fn(),actuals:vi.fn(),prepare:vi.fn(),write:vi.fn(),notFound:vi.fn(()=>{throw new Error('synthetic not found');})}));
vi.mock('../../ownDayReturn',()=>({readOwnManualDayReturn:m.entry,readOwnActualsDayReturn:m.actuals}));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('../../../../manualRevisionServer',()=>({prepareManualCorrection:m.prepare,writeManualCorrection:m.write}));
vi.mock('../../../../ManualCorrectionPanel',()=>({ManualCorrectionPanel:()=>null}));
beforeEach(()=>{
  vi.resetAllMocks();
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.entry.mockResolvedValue({state:'unavailable'});
  m.actuals.mockResolvedValue({state:'unavailable'});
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
    expect(element.props.returnHref).toBeUndefined();
    expect(element.props.actualsHref).toBeUndefined();
    expect(m.write).not.toHaveBeenCalled();
  });
  const source = {view:{workDate:day},pin:{workspace:'session',snapshot:'revision'}};
  it('uses only an independent self-view admission for a selected approved or pending day', async()=>{
    const href='/app/attendance-v2/me/actuals?month=2026-06&date='+day+'#verified-actuals-selected-title';
    m.prepare.mockResolvedValue(source);
    m.actuals.mockResolvedValue({state:'available',href});
    const element=await Page({params:Promise.resolve({workDate:day})});
    expect(m.actuals).toHaveBeenCalledWith(day,'session');
    expect(element.props.actualsHref).toBe(href);
    expect(element.props.returnHref).toBeUndefined();
    m.actuals.mockResolvedValue({state:'scope-changed'});
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
  });
  it('offers the independently admitted day alongside the date picker', async()=>{
    const href='/app/attendance-v2/me?month=2026-06&sourceDate='+day;
    m.prepare.mockResolvedValue(source);
    m.entry.mockResolvedValue({state:'available',href});
    const element=await Page({params:Promise.resolve({workDate:day})});
    expect(m.entry).toHaveBeenCalledWith(day,'session');
    expect(element.props.returnHref).toBe(href);
    expect(element.props.back).toContain('/me/corrections?workDate='+day);
  });
  it.each(['workspace','snapshot'])('rejects changed %s after navigation admission',async key=>{
    m.prepare.mockResolvedValueOnce(source).mockResolvedValueOnce({...source,pin:{...source.pin,[key]:'changed'}});
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
  });
  it('stops on a session switch during the lookup',async()=>{
    m.prepare.mockResolvedValue(source);
    m.entry.mockResolvedValue({state:'scope-changed'});
    await expect(Page({params:Promise.resolve({workDate:day})})).rejects.toThrow('synthetic not found');
  });
});
