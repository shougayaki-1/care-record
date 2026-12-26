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
      latest: { ...first, version: 2, proposedAt: '2026-06-23T02:00:00Z', plan: { kind: 'cancelled', intervals: [] }, confirmedAt: '2026-06-23T02:02:00Z' } }] });
    const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2026-06' }) }));
    expect(m.read).toHaveBeenLastCalledWith(expect.any(Object), '2026-06');
    expect(html).toContain('最新の確定版（版 2・日本時間）');
    expect(html).toContain('最初の確定版（版 1・日本時間）');
    expect(html).toContain('2026/06/22 11:00');
    expect(html).toContain('2026/06/23 11:00');
    expect(html).toContain('href="/app/attendance-v2/me/actuals?month=2026-06&amp;date=2026-06-24"');
    expect(html).toContain('aria-label="この日の実働の内訳を確認（2026年6月24日）"');
    expect(html).toContain('id="confirmed-schedule-actuals-guidance"');
    expect(html).toContain('ブラウザーの「戻る」でこの月の確定予定に戻り、担当者に確認してください');
    expect(html).toContain('表示できない実働は0時間という意味ではありません');
    expect(html.match(/aria-describedby="confirmed-schedule-actuals-guidance"/g)).toHaveLength(2);
    expect(html).toContain('09:00');
    expect(html).toContain('取消');
    expect(html).not.toContain('合計時間');
    expect(html).toContain('href="/app/attendance-v2/me/actuals?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/current-schedule?month=2026-06"');
  });
  it('uses only the admitted dates and drops day links when the next month has no confirmed version', async () => {
    const latest = {
      version: 1, plan: { kind: 'no-schedule', intervals: [] },
      proposedAt: '2028-02-26T23:55:00Z', confirmedAt: '2028-02-27T00:00:00Z',
    };
    const query = { month: '2028-02', date: '2028-03-01', returnTo: 'https://example.invalid' };
    m.read.mockResolvedValueOnce({ month: '2028-02', dates: ['2028-02-28', '2028-02-29'].map(day => ({
      day, latest, original: null,
    })) });
    const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve(query) }));
    expect(html).toContain('予定なし（人間確認済みの版）');
    expect(html).toContain('month=2028-02&amp;date=2028-02-28');
    expect(html).toContain('month=2028-02&amp;date=2028-02-29');
    expect(html).not.toContain('2028-03-01');
    expect(html).not.toContain('example.invalid');
    m.read.mockResolvedValueOnce({ month: '2028-03', dates: [] });
    const next = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2028-03' }) }));
    expect(next).not.toContain('&amp;date=');
    expect(next).toContain('href="/app/attendance-v2/me/actuals?month=2028-03"');
    expect(next.match(/aria-describedby="confirmed-schedule-actuals-guidance"/g)).toHaveLength(1);
  });
});
