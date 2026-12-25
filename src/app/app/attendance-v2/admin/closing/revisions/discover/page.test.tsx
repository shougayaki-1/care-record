import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({
  discover:vi.fn(), entry:vi.fn(), notFound:vi.fn(()=>{throw new Error('synthetic not found');}),
}));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('./monthDiscoveryWeb',()=>({
  discoveryPath:'/app/attendance-v2/admin/closing/revisions/discover',readMonthDiscovery:m.discover,
}));
vi.mock('./monthDiscoveryPorts',()=>({monthDiscoveryPorts:{}}));
vi.mock('../../monthRevisionEntryWeb',()=>({readMonthRevisionEntry:m.entry}));
vi.mock('../../monthRevisionEntryPorts',()=>({monthRevisionEntryPorts:{}}));
const after = '31000000-0000-4000-8000-000000000001';
const next = '31000000-0000-4000-8000-000000000002';
const page=(cursor?:string)=>Page({searchParams:Promise.resolve({after:cursor})});
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.discover.mockResolvedValue(null);
  m.entry.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());
describe('actual month discovery route',()=>{
  it('direct OFF and denied entry do not disclose links or invoke later reads',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(page()).rejects.toThrow('synthetic not found');
    expect(m.discover).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    await expect(page()).rejects.toThrow('synthetic not found');
    await expect(page(after)).rejects.toThrow('synthetic not found');
  });
  it('renders only returned older month links and next navigation',async()=>{
    m.discover.mockResolvedValue({months:['2026-06','2026-04'],nextCaseId:next});
    const html=renderToStaticMarkup(await page(after));
    expect(html).toContain('href="/app/attendance-v2/admin/closing/revisions?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/admin/closing/revisions?month=2026-04"');
    expect(html).not.toContain('month=2026-05');
    expect(html).toContain('discover?after='+next);
    expect(html).toContain('最初のページへ');
  });
  it('keeps the next link even when the current authorized page has no actionable month',async()=>{
    m.discover.mockResolvedValue({months:[],nextCaseId:next});
    const html=renderToStaticMarkup(await page());
    expect(html).toContain('このページには確認できた担当月がありません');
    expect(html).toContain('discover?after='+next);
  });
  it('stale cursor has only safe restart after a fresh independent admission',async()=>{
    m.entry.mockResolvedValue('2026-06');
    const html=renderToStaticMarkup(await page(after));
    expect(html).toContain('担当月を確認できません');
    expect(html).toContain('最初のページへ');
    expect(html).not.toContain('discover?after=');
  });
});
