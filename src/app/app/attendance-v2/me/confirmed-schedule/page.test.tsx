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
    expect(html).toContain('href="/app/attendance-v2/me/actuals?month=2026-06&amp;date=2026-06-24#verified-actuals-selected-title"');
    expect(html).toContain('aria-label="この日の実働の内訳を確認（2026年6月24日）"');
    expect(html).toContain('id="confirmed-schedule-actuals-guidance"');
    expect(html).toContain('ブラウザーの「戻る」でこの月の確定予定に戻り、担当者に確認してください');
    expect(html).toContain('表示できない実働は0時間という意味ではありません');
    expect(html.match(/aria-describedby="confirmed-schedule-actuals-guidance"/g)).toHaveLength(2);
    expect(html).toContain('09:00');
    expect(html).toContain('取消');
    expect(html).toContain('勤務予定あり → 取消');
    expect(html).toContain('予定から外れた時間帯：09:00〜10:00');
    expect(html).toContain('href="#schedule-2026-06-24"');
    expect(html).not.toContain('合計時間');
    expect(html).toContain('href="/app/attendance-v2/me/actuals?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/current-schedule?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/current-schedule?month=2026-06&amp;date=2026-06-24"');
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
    expect(html).not.toContain('最初の確定版からの変更');
    expect(html).not.toContain('example.invalid');
    m.read.mockResolvedValueOnce({ month: '2028-03', dates: [] });
    const next = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2028-03' }) }));
    expect(next).not.toContain('&amp;date=');
    expect(next).toContain('href="/app/attendance-v2/me/actuals?month=2028-03"');
    expect(next.match(/aria-describedby="confirmed-schedule-actuals-guidance"/g)).toHaveLength(1);
  });
});

it('links only changed days and compares confirmed coverage across splits, extensions and cancellations', async () => {
  const plan = (...ranges: [number, number][]) => ({
    kind: 'scheduled', intervals: ranges.map(([startSecond, endSecond]) => ({ startSecond, endSecond })),
  });
  const version = (version: number, value: ReturnType<typeof plan>) => ({
    version, plan: value, proposedAt: `2026-06-20T1${version}:00:00Z`, confirmedAt: `2026-06-20T1${version}:01:00Z`,
  });
  m.read.mockResolvedValueOnce({ month: '2026-06', dates: [
    { day: '2026-06-21', original: version(1, plan([32400, 43200], [46800, 61200])),
      latest: version(3, plan([32401, 36000], [37800, 64800])) },
    { day: '2026-06-22', original: version(1, plan([0, 86400])),
      latest: version(2, plan([0, 36000], [36000, 86400])) },
    { day: '2026-06-23', original: version(1, { kind: 'no-schedule', intervals: [] }),
      latest: version(2, plan([82800, 84600], [84600, 86400])) },
    // An intervening scheduled revision was cancelled. Only the endpoints are visible.
    { day: '2026-06-24', original: version(1, { kind: 'no-schedule', intervals: [] }),
      latest: version(3, { kind: 'cancelled', intervals: [] }) },
  ] });
  const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({}));
  expect(html).toContain('追加された時間帯：12:00〜13:00、17:00〜18:00');
  expect(html).toContain('予定から外れた時間帯：09:00〜09:00:01、10:00〜10:30');
  expect(html).toContain('追加された時間帯：23:00〜24:00');
  expect(html).toContain('予定の状態と時間帯は同じです。');
  expect(html).toContain('予定なし → 取消');
  // A split is not a content change. The day can still be reached from the
  // separate index of independently confirmed versions with matching plans.
  expect(html).toContain('href="#schedule-2026-06-22"');
  expect(html).not.toContain('22日・時間帯を変更');
  expect(html).toContain('21日・時間帯を変更');
  expect(html).toContain('23日・予定なし → 勤務予定あり');
  expect(html).toContain('24日・予定なし → 取消');
  const sections = html.split('id="schedule-2026-06-');
  expect(sections[1]).toContain('次の変更日（2026年6月23日・予定なし → 勤務予定あり）');
  expect(sections[1]).not.toContain('前の変更日');
  expect(sections[2]).not.toContain('前後の変更日');
  expect(sections[3]).toContain('前の変更日（2026年6月21日・時間帯を変更）');
  expect(sections[3]).toContain('次の変更日（2026年6月24日・予定なし → 取消）');
  expect(sections[4]).not.toContain('次の変更日');
  for (const day of ['21', '23', '24']) {
    expect(html).toContain(`href="#schedule-2026-06-${day}"`);
    expect(html).toContain(`id="schedule-2026-06-${day}"`);
  }
});

it('anchors the requested leap day even without a confirmed version without inventing an admitted date link', async () => {
  m.read.mockResolvedValueOnce({ month: '2028-02', dates: [] });
  const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({
    searchParams: Promise.resolve({ month: '2028-02', date: '2028-02-29' }),
  }));
  expect(html).toContain('id="schedule-2028-02-29"');
  expect(html).toContain('この日の確定版は未登録です。');
  expect(html).not.toContain('&amp;date=');
  expect(html).not.toContain('最新の確定版（版');
});

it.each([{ date: '2026-02-29' }, { date: '2026-03-01' }, { date: ['2026-02-01', '2026-02-02'] }])(
  'ignores an invalid cross-month or repeated anchor without changing the admitted month: %s', async ({ date }) => {
    m.read.mockResolvedValueOnce({ month: '2026-02', dates: [] });
    const html = renderToStaticMarkup(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2026-02', date }) }));
    expect(html).not.toContain('id="schedule-');
    expect(html).not.toContain('&amp;date=');
    expect(html).toContain('この月の勤務予定に確定版は未登録です');
  });
