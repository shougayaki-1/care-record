import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({ entry:vi.fn(), prepare:vi.fn(), notFound:vi.fn(()=>{throw new Error('synthetic not found');}) }));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('../../manualRevisionServer',()=>({readOwnCorrectionEntry:m.entry,prepareManualCorrection:m.prepare}));
const route=(workDate?:string)=>Page({searchParams:Promise.resolve({workDate})});

beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.entry.mockResolvedValue(true);
  m.prepare.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());

describe('independent correction date entry',()=>{
  it('requires the real separate admission even without an initial-entry link',async()=>{
    m.entry.mockResolvedValue(false);
    await expect(route('2026-06-30')).rejects.toThrow('synthetic not found');
    expect(m.prepare).not.toHaveBeenCalled();
  });
  it('offers a fixed authorized day only after the correction receipt',async()=>{
    const denied=renderToStaticMarkup(await route('2026-06-30'));
    expect(denied).not.toContain('href="/app/attendance-v2/me/manual/2026-06-30/revision"');
    m.prepare.mockResolvedValue({view:{workDate:'2026-06-30'}});
    const ready=renderToStaticMarkup(await route('2026-06-30'));
    expect(ready).toContain('href="/app/attendance-v2/me/manual/2026-06-30/revision"');
    expect(m.prepare).toHaveBeenLastCalledWith({workDate:'2026-06-30'});
    m.prepare.mockClear();
    await route('2026-06-31');
    expect(m.prepare).not.toHaveBeenCalled();
  });
  it('does not disclose a link when admission changes after the date read',async()=>{
    m.entry.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    m.prepare.mockResolvedValue({view:{workDate:'2026-06-30'}});
    await expect(route('2026-06-30')).rejects.toThrow('synthetic not found');
  });
});
