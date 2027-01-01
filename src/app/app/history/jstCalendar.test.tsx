// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecordFeedItem } from '@/utils/recordFeed';

const mocks = vi.hoisted(() => ({ feed: vi.fn(), push: vi.fn(), org: 'synthetic-workspace' }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: mocks.org }, userId: 'synthetic-user', loading: false }),
}));
vi.mock('@/app/actions/recordFeed', () => ({ getMyRecordFeed: mocks.feed }));

import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { clearHistoryPosition, openHistoryRecord, prepareHistoryReturn } from '@/hooks/recordForm/historyReturn';
import HistoryPage from './page';

const record = (id: string, title: string, startAt: string): RecordFeedItem => ({
  id, title, startAt, kind: 'report', status: 'approved', href: `/app/record/synthetic?reportId=${id}`,
});
const yearBoundary = [
  record('january', '年明けの提供記録', '2026-12-31T15:05:00Z'),
  record('december', '年末の提供記録', '2026-12-31T14:55:00Z'),
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.org = 'synthetic-workspace';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T15:20:00Z'));
  mocks.feed.mockImplementation(async (_organizationId: string, options: { startAt?: string; endAt?: string }) => ({
    ok: true,
    data: yearBoundary.filter(({ startAt }) => {
      const instant = Date.parse(startAt);
      return (!options.startAt || instant >= Date.parse(options.startAt))
        && (!options.endAt || instant < Date.parse(options.endAt));
    }),
  }));
});

afterEach(() => {
  cleanup();
  invalidateWorkspaceSession();
  vi.useRealTimers();
});

it('uses the JST month window and places midnight records on the correct day', async () => {
  render(<HistoryPage />);
  await screen.findByText('年明けの提供記録');
  fireEvent.click(screen.getByRole('tab', { name: 'カレンダー' }));
  await waitFor(() => expect(mocks.feed).toHaveBeenLastCalledWith('synthetic-workspace', {
    startAt: '2026-12-31T15:00:00.000Z',
    endAt: '2027-01-31T15:00:00.000Z',
  }));
  expect(await screen.findByText('2027年 1月')).toBeTruthy();
  expect(screen.getByRole('button', { name: '2027-01-01 1件' }).getAttribute('aria-pressed')).toBe('true');
  const january = await screen.findByRole('button', { name: /00:05.*年明けの提供記録/ });
  expect(screen.queryByText('年末の提供記録')).toBeNull();
  fireEvent.click(january);
  expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('/app/record/synthetic?reportId=january&draftKey='));

  fireEvent.click(screen.getByRole('button', { name: '前の月' }));
  await waitFor(() => expect(mocks.feed).toHaveBeenLastCalledWith('synthetic-workspace', {
    startAt: '2026-11-30T15:00:00.000Z',
    endAt: '2026-12-31T15:00:00.000Z',
  }));
  expect(await screen.findByText('2026年 12月')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '2026-12-31 1件' }));
  expect(screen.getByRole('button', { name: /23:55.*年末の提供記録/ })).toBeTruthy();
  expect(screen.queryByText('年明けの提供記録')).toBeNull();
});

it('labels the same day in the list as the existing JST date filter', async () => {
  render(<HistoryPage />);
  await screen.findByText('年明けの提供記録');
  fireEvent.change(screen.getByLabelText('日付絞り込み'), { target: { value: '2027-01-01' } });
  await waitFor(() => expect(mocks.feed).toHaveBeenLastCalledWith('synthetic-workspace', {
    startAt: '2027-01-01T00:00:00+09:00',
    endAt: '2027-01-01T15:00:00.000Z',
  }));
  expect(await screen.findByText(/2027\/1\/1\s+00:05/)).toBeTruthy();
  expect(screen.queryByText('年末の提供記録')).toBeNull();
});

it('shows all records of a selected date and restores only its actionable target', async () => {
  const third = record('third', '長い氏名の合成利用者の記録', '2026-12-31T15:40Z');
  mocks.feed.mockResolvedValue({ ok: true, data: [
    yearBoundary[0], { ...third, id: 'internal', kind: 'internal', status: 'pending', href: undefined, title: '会議' },
    { ...third, status: 'remanded' },
  ] });
  const page = render(<HistoryPage />);
  fireEvent.click(screen.getByRole('tab', { name: 'カレンダー' }));
  fireEvent.click(await screen.findByRole('button', { name: '2027-01-02 0件' }));
  expect(screen.getByText('記録がありません')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '2027-01-01 3件' }));
  expect(screen.getByText('承認済み')).toBeTruthy();
  expect(screen.getByText('承認待ち')).toBeTruthy();
  expect(screen.getByText('差戻し')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /会議/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /長い氏名/ }));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(third.href + '&draftKey='));
  page.unmount();
  render(<HistoryPage />);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /長い氏名/ })));
});

it('restores the previous month on retry and drops the position on workspace change', async () => {
  const page = render(<HistoryPage />);
  fireEvent.click(screen.getByRole('tab', { name: 'カレンダー' }));
  fireEvent.click(await screen.findByRole('button', { name: '前の月' }));
  fireEvent.click(await screen.findByRole('button', { name: '2026-12-31 1件' }));
  fireEvent.click(screen.getByRole('button', { name: /年末の提供記録/ }));
  page.unmount();
  mocks.feed.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '読取失敗' } });
  const returned = render(<HistoryPage />);
  fireEvent.click(await screen.findByRole('button', { name: '再試行' }));
  const target = await screen.findByRole('button', { name: /年末の提供記録/ });
  // The row can be queried before HistoryCalendar's restoration effect runs.
  await waitFor(() => expect(document.activeElement).toBe(target));
  fireEvent.click(target);
  mocks.org = 'another-org';
  returned.rerender(<HistoryPage />);
  expect(await screen.findByLabelText('日付絞り込み')).toBeTruthy();
});

it('binds a calendar return to the original detail and does not renew it on retry', () => {
  const item = yearBoundary[0];
  const open = () => {
    const path = openHistoryRecord('user', mocks.org, '2027-01-01', item);
    const draftKey = new URL(path!, 'https://example.test').searchParams.get('draftKey')!;
    return { userId: 'user', organizationId: mocks.org, clientId: 'synthetic', reportId: item.id, draftKey };
  };
  const scope = open();
  const retry = prepareHistoryReturn(scope);
  expect(retry?.()).toBe('/app/history');
  for (const field of Object.keys(scope)) {
    expect(prepareHistoryReturn({ ...scope, [field]: 'different' })).toBeNull();
  }
  vi.setSystemTime(Date.now() + 30 * 60 * 1000);
  expect(retry?.()).toBeNull();
  const replaced = prepareHistoryReturn(open());
  const current = prepareHistoryReturn(open());
  expect(replaced?.()).toBeNull();
  invalidateWorkspaceSession();
  expect(current?.()).toBeNull();
  const consumed = prepareHistoryReturn(open());
  clearHistoryPosition();
  expect(consumed?.()).toBeNull();
});
