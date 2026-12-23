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
    await expect(AttendanceV2SettingComparisonPage({
      get searchParams():Promise<{ date?:string|string[] }> { throw new Error('OFF accessed route input'); },
    })).rejects.toThrow('synthetic not found');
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
      kind:'ready',date,rows:[{ key:'勤務予定のルール',axisLabel:'勤務先',value:'0',
        source:[{ layer:'法人共通',from:'2026-01-01',until:'2027-01-01' }] },
      { key:'比較設定',axisLabel:'雇用契約',held:'この設定値は表示対象外です。' }],
    });
    const page = await AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({ date }) });
    const html = renderToStaticMarkup(<ThemeProvider theme={createTheme()}>{page}</ThemeProvider>);
    expect(mocked.read).toHaveBeenCalledExactlyOnceWith(date);
    expect(html).toContain('method="get"');
    expect(html).toContain('name="date"');
    expect(html).toContain('正式計算、給与には反映しません');
    expect(html).toContain('比較値：0');
    expect(html).toContain('法人共通');
    expect(html).toContain('<time dateTime="2027-01-01">2027-01-01</time> の前日まで');
    expect(html).toContain('aria-label="適用日を移動"');
    expect(html).toContain('href="/app/attendance-v2/settings?date=2026-12-21"');
    expect(html).toContain('href="/app/attendance-v2/settings?date=2026-12-23"');
    expect(html).toContain('href="/app/attendance-v2/settings"');
    expect(html).toMatch(/値を表示：.*1.*件／比較値なし：.*0.*件／保留：.*1/);
    expect(html).not.toContain('比較値がない項目は、担当者に適用日と比較用の設定を確認してください。');
    expect(html).toContain('この設定値は表示対象外です。');
    expect(html).not.toContain('保存する');
  });
  it('separates verified missing comparison values from uncertainty and explicit zero or disabled values', async () => {
    const date = '2026-12-22';
    mocked.read.mockResolvedValue({ kind:'ready',date,rows:[
      { key:'勤務予定のルール',axisLabel:'勤務先',value:'0' },
      { key:'勤怠の表示',axisLabel:'勤務先',value:'無効' },
      { key:'入力元',axisLabel:'勤務先',held:'この日に適用される比較値はありません。',noApplicableValue:true },
      { key:'比較設定',axisLabel:'使用者・職員',held:'この照会では比較に使える版を確認できません。' },
    ] });
    const page = await AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({ date }) });
    const html = renderToStaticMarkup(<ThemeProvider theme={createTheme()}>{page}</ThemeProvider>);
    expect(html).toMatch(/値を表示：.*2.*件／比較値なし：.*1.*件／保留：.*1/);
    expect(html).toContain('比較値がない項目は、担当者に適用日と比較用の設定を確認してください。');
    expect(html).toContain('この照会では正式な設定の有無は判断できません。');
    expect(html).toContain('比較値：0');
    expect(html).toContain('比較値：無効');
    expect(html).not.toContain('保存する');
  });
  it.each([
    ['0001-01-01','0001-01-02','0000-12-31','前日'],
    ['2028-02-29','2028-03-01','2028-02-30',null],
    ['9999-12-31','9999-12-30','10000-01-01','翌日'],
  ])('navigates calendar dates without crossing the accepted bounds: %s',async (date,valid,invalid,missingLabel)=>{
    mocked.read.mockResolvedValue({ kind:'held',date });
    const page = await AttendanceV2SettingComparisonPage({ searchParams:Promise.resolve({ date }) });
    const html = renderToStaticMarkup(<ThemeProvider theme={createTheme()}>{page}</ThemeProvider>);
    expect(html).toContain(`href="/app/attendance-v2/settings?date=${valid}"`);
    expect(html).not.toContain(invalid);
    if (missingLabel) expect(html).not.toContain(`>${missingLabel}</a>`);
  });
});
