// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import OwnConfirmedSchedulePage from './page';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('./ownConfirmedSchedulePorts', () => ({ ownConfirmedSchedulePorts: { enabled: () => true } }));
vi.mock('./ownConfirmedSchedule', () => ({
  OWN_CONFIRMED_SCHEDULE_PATH: '/app/attendance-v2/me/confirmed-schedule', readOwnConfirmedSchedule: read,
}));
afterEach(cleanup);

const first = {
  version: 10, plan: { kind: 'scheduled', intervals: [{ startSecond: 32400, endSecond: 36000 }] },
  proposedAt: '2027-01-01T00:00:00Z', confirmedAt: '2027-01-01T00:10:00Z',
};
const split = { kind: 'scheduled', intervals: [
  { startSecond: 32400, endSecond: 34200 }, { startSecond: 34200, endSecond: 36000 },
] };
const readPage = () => OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2027-01' }) });

it('indexes two matching confirmed endpoints separately from changed plans, irrespective of version number gaps', async () => {
  read.mockResolvedValueOnce({ month: '2027-01', dates: [
    { day: '2027-01-01', original: first, latest: { ...first, version: 37, plan: split } },
    { day: '2027-01-02', original: first, latest: { ...first, version: 11 } },
    { day: '2027-01-03', original: first, latest: { ...first, version: 42, plan: { kind: 'cancelled', intervals: [] } } },
    { day: '2027-01-04', original: null, latest: first },
  ] });
  render(await readPage());
  const summary = screen.getByText('確定版が更新され、初版と最新の予定が同じ日（2日）');
  const details = summary.closest('details');
  expect(details?.open).toBe(false); // Keep the ordinary read path compact.
  fireEvent.click(summary);
  expect(details?.open).toBe(true);
  const matching = within(screen.getByRole('navigation', { name: '確定版が更新され、初版と最新の予定が同じ日' }));
  expect(matching.getAllByRole('link').map(el => [el.getAttribute('aria-label'), el.getAttribute('href')])).toEqual([
    ['2027年1月1日の確定版を比較（版10と版37）', '#schedule-2027-01-01'],
    ['2027年1月2日の確定版を比較（版10と版11）', '#schedule-2027-01-02'],
  ]);
  const changes = within(screen.getByRole('navigation', { name: '最初の確定版から変更のある日' }));
  expect(changes.getAllByRole('link').map(el => el.getAttribute('href'))).toEqual(['#schedule-2027-01-03']);
  const matchingReturns = screen.getAllByRole('link', { name: '初版と最新が同じ日の一覧に戻る' });
  expect(matchingReturns).toHaveLength(2);
  for (const link of matchingReturns) {
    expect(document.querySelector(link.getAttribute('href')!)).toBe(summary);
  }
  const changedReturn = screen.getByRole('link', { name: '変更日の一覧に戻る' });
  const changedIndex = screen.getByRole('navigation', { name: '最初の確定版から変更のある日' });
  expect(document.querySelector(changedReturn.getAttribute('href')!)).toBe(changedIndex);
  expect(changedIndex.getAttribute('tabindex')).toBe('-1');
  for (const link of matching.getAllByRole('link')) {
    expect(document.querySelector(link.getAttribute('href')!)?.tagName).toBe('H2');
  }
  expect(matching.getByText('比べているのは最初と最新の2版です。途中の変更の有無や内容は分かりません。')).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(1);
});

it('shows neither history index nor links when the only visible day has a single confirmed version', async () => {
  read.mockResolvedValueOnce({ month: '2027-01', dates: [{ day: '2027-01-04', original: null, latest: first }] });
  render(await readPage());
  expect(screen.queryByRole('navigation', { name: '確定版が更新され、初版と最新の予定が同じ日' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: '最初の確定版から変更のある日' })).toBeNull();
  expect(screen.queryByRole('link', { name: /一覧に戻る/ })).toBeNull();
});

it('opens one requested day, exposes both recorded endpoint versions, then returns to that date in the month', async () => {
  read.mockResolvedValueOnce({ month: '2027-01', dates: [
    { day: '2027-01-01', original: null, latest: first },
    { day: '2027-01-02', original: first, latest: { ...first, version: 37, plan: { kind: 'cancelled', intervals: [] } } },
  ] });
  render(await OwnConfirmedSchedulePage({ searchParams: Promise.resolve({ month: '2027-01', date: '2027-01-02' }) }));
  expect(screen.queryByRole('heading', { name: '2027年1月1日' })).toBeNull();
  expect(screen.getByRole('heading', { name: '2027年1月2日' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '最新の確定版（版 37・日本時間）' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '最初の確定版（版 10・日本時間）' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '同じ月の確定予定一覧へ戻る' }).getAttribute('href'))
    .toBe('/app/attendance-v2/me/confirmed-schedule?month=2027-01#schedule-2027-01-02');
  expect(screen.queryByRole('link', { name: '変更日の一覧に戻る' })).toBeNull();
  expect(screen.getByRole('link', { name: /この日の実働の内訳/ }).getAttribute('href'))
    .toBe('/app/attendance-v2/me/actuals?month=2027-01&date=2027-01-02#verified-actuals-selected-title');
});
