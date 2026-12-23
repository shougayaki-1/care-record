import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import AttendanceV2EntryPage from './page';

const fake=vi.hoisted(()=>({
  entry:vi.fn(),notFound:vi.fn(()=>{ throw new Error('synthetic notFound'); }),
}));
vi.mock('./readAuthorizedEntry',()=>({ readAuthorizedAttendanceV2Entry:fake.entry }));
vi.mock('next/navigation',()=>({ notFound:fake.notFound }));

async function renderEntry() {
  const element=await AttendanceV2EntryPage();
  return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
}

describe('V2 navigation entry render',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    fake.notFound.mockImplementation(()=>{ throw new Error('synthetic notFound'); });
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  });
  afterEach(()=>vi.unstubAllEnvs());

  it('returns not found without reads when OFF, and hides missing grants',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
    expect(fake.entry).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    fake.entry.mockResolvedValue({ kind:'hidden' });
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('discards a navigation receipt when disabled while awaiting it',async()=>{
    fake.entry.mockImplementation(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { kind:'available',selfCurrent:true,selfComparison:true,settings:'unavailable' };
    });
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('only links the authorized actual self route; never invents a comparison, export, or payroll link',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:true,selfComparison:true,settings:'unavailable' });
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/me"');
    expect(html).not.toContain('/app/attendance-v2/current-schedule');
    expect(html).toContain('href="/app/attendance-v2/me/freshness"');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness?');
    expect(html).toContain('勤務予定や申請の状況を確認する画面です。確認済みの実働は表示していません。');
    expect(html).not.toContain('href="/app/attendance-v2/settings"');
    expect(html).toContain('比較結果の表示はまだ利用できません。');
    expect(html).not.toContain('href="/app/attendance-v2/compare');
    expect(html).not.toContain('href="/app/attendance-v2/payroll');
    expect(html).not.toContain('href="/app/attendance-v2/export');
  });
  it('grant to see a comparison explanation never links the current schedule',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:false,selfComparison:true,settings:'unavailable' });
    const html=await renderEntry();
    expect(html).toContain('比較結果の表示はまだ利用できません。');
    expect(html).not.toContain('href="/app/attendance-v2/current-schedule');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness');
  });
  it('links the read-only settings route on explicit grant only',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:false,selfComparison:false,settings:'available' });
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/settings"');
    expect(html).not.toContain('href="/app/attendance-v2/me"');
    expect(html).not.toContain('href="/app/attendance-v2/current-schedule');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness');
    expect(html).not.toContain('本人向けの勤怠比較');
  });
});
