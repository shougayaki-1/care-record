import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import OwnConfirmedSchedulePage from './page';

const m = vi.hoisted(() => ({ enabled: vi.fn(() => true), read: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('notFound'); } }));
vi.mock('./ownConfirmedSchedulePorts', () => ({ ownConfirmedSchedulePorts: { enabled: m.enabled } }));
vi.mock('./ownConfirmedSchedule', () => ({
  OWN_CONFIRMED_SCHEDULE_PATH: '/app/attendance-v2/me/confirmed-schedule', readOwnConfirmedSchedule: m.read,
}));

describe('employee confirmed schedules page', () => {
  it('denies the page under OFF or without exact own scope', async () => {
    m.enabled.mockReturnValueOnce(false);
    await expect(OwnConfirmedSchedulePage({})).rejects.toThrow('notFound');
    expect(m.read).not.toHaveBeenCalled();
    m.read.mockResolvedValueOnce(null);
    await expect(OwnConfirmedSchedulePage({})).rejects.toThrow('notFound');
  });
  it('returns a first plan and a later cancellation as different versions, never a worked total', async () => {
    const first = {
      version: 1, plan: { kind: 'scheduled', intervals: [{ startSecond: 32400, endSecond: 36000 }] },
      proposedAt: '2026-06-22T02:00:00Z', confirmedAt: '2026-06-22T02:02:00Z',
    };
    m.read.mockResolvedValue({ month: '2026-06', dates: [{ day: '2026-06-24', original: first,
      latest: { ...first, version: 2, plan: { kind: 'cancelled', intervals: [] }, confirmedAt: '2026-06-23T02:02:00Z' } }] });
    const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2026-06' }) }));
    expect(m.read).toHaveBeenLastCalledWith(expect.any(Object), '2026-06');
    expect(html).toContain('最新の確定版（版 2・日本時間）');
    expect(html).toContain('最初の確定版（版 1・日本時間）');
    expect(html).toContain('09:00');
    expect(html).toContain('取消');
    expect(html).not.toContain('合計時間');
    expect(html).toContain('href="/app/attendance-v2/me/actuals?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/current-schedule?month=2026-06"');
  });
});
