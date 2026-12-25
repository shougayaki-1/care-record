import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import ScheduleWorkbenchPage from './page';

const m = vi.hoisted(() => ({
  permitted: vi.fn(() => true),
  read: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound'); } }));
vi.mock('./scheduleWorkbenchPorts', () => ({ scheduleWorkbenchPorts: { permitted: m.permitted } }));
vi.mock('./scheduleWorkbench', () => ({
  SCHEDULE_WORKBENCH: '/app/attendance-v2/admin/schedules', readScheduleWorkbench: m.read, sendScheduleAction: vi.fn(), sendScheduleAbsenceAction: vi.fn(),
}));

describe('schedule web entry', () => {
  it('never opens under runtime OFF or without exact authorization', async () => {
    m.permitted.mockReturnValueOnce(false);
    await expect(ScheduleWorkbenchPage({})).rejects.toThrow('notFound');
    expect(m.read).not.toHaveBeenCalled();
    m.read.mockResolvedValueOnce(null);
    await expect(ScheduleWorkbenchPage({})).rejects.toThrow('notFound');
  });

  it('renders actionable work instead of only a placeholder, marks separate state and preserves V1 navigation', async () => {
    m.read.mockResolvedValueOnce({ day: '2026-06-24', entries: [{
      card: {
        action: 'confirm', workerLabel: '合成職員', officeLabel: '合成事業所',
        current: { kind: 'cancelled', intervals: [] },
        previous: { version: 2, plan: { kind: 'scheduled', intervals: [{ startSecond: 75600, endSecond: 86400 }] },
          proposedAt: '2026-06-24T04:00:00Z', confirmedAt: '2026-06-24T04:01:00Z' },
        proposedAt: '2026-06-24T04:03:00Z', expiresAt: '2026-06-24T04:33:00Z', canReauthenticateWithPassword: true,
      }, pin: { cardHash: 'must-not-render', workspaceHash: 'also-not-in-view', day: '2026-06-24' },
    }] });
    const html = renderToStaticMarkup(await ScheduleWorkbenchPage({ searchParams: Promise.resolve({ day: '2026-06-24' }) }));
    expect(m.read.mock.calls.at(-1)?.[1]).toBe('2026-06-24');
    expect(html).toContain('取消');
    expect(html).toContain('24:00');
    expect(html).toContain('確定前の確認を開く');
    expect(html).toContain('所定労働時間');
    expect(html).toContain('href="/app/shifts/manage"');
    expect(html).not.toContain('must-not-render');
  });
  it('renders an explicit no-schedule human entry separately from missing shift rows', async () => {
    m.read.mockResolvedValueOnce({ day:'2026-06-24',entries:[],absenceEntries:[{
      view:{action:'propose-absence',workerLabel:'合成職員',officeLabel:'合成事業所',previous:null},
      pin:{cardHash:'absence-private-pin',workspaceHash:'not-rendered',day:'2026-06-24'},
    }]});
    const html=renderToStaticMarkup(await ScheduleWorkbenchPage({searchParams:Promise.resolve({day:'2026-06-24'})}));
    expect(html).toContain('予定なしの候補を作成');
    expect(html).toContain('未登録と、人間確認済みの「予定なし」は区別');
    expect(html).toContain('この日の勤務予定は未確定');
    expect(html).not.toContain('absence-private-pin');
  });

});
