import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import { createTheme } from '@mui/material/styles';
import AttendanceV2SettingComparisonPage from './page';

const mocked = vi.hoisted(() => ({
  read: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));
vi.mock('next/navigation', () => ({ notFound:mocked.notFound }));
vi.mock('./readSettingComparisonPage',()=>({ readSettingComparisonPage:mocked.read }));

describe('/app/attendance-v2/settings read-only route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocked.notFound.mockImplementation(() => { throw new Error('synthetic not found'); });
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does not initiate new page reads when OFF', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({ date:'2026-12-22' }) }))
      .rejects.toThrow('synthetic not found');
    expect(mocked.read).not.toHaveBeenCalled();
  });
  it('does not render when the authorized read is unavailable',async ()=>{
    mocked.read.mockResolvedValue({ kind:'hidden' });
    await expect(AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({}) }))
      .rejects.toThrow('synthetic not found');
  });
  it('renders an accessible GET date selection, an explicit comparison warning and source effective dates', async () => {
    const date='2026-12-22';
    mocked.read.mockResolvedValue({
      kind:'ready',date,rows:[{ key:'contractMinutes',axisLabel:'雇用契約',value:'0',
        source:[{ layer:'法人共通',from:'2026-01-01',until:'2027-01-01' }] }],
    });
    const page = await AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({ date }) });
    const html = renderToStaticMarkup(<ThemeProvider theme={createTheme()}>{page}</ThemeProvider>);
    expect(mocked.read).toHaveBeenCalledExactlyOnceWith(date);
    expect(html).toContain('method="get"');
    expect(html).toContain('name="date"');
    expect(html).toContain('正式計算、給与には反映しません');
    expect(html).toContain('比較値：0');
    expect(html).toContain('法人共通');
    expect(html).toContain('2027-01-01 の前日まで');
    expect(html).not.toContain('保存する');
  });
});
