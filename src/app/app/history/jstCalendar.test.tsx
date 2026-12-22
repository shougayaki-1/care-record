// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecordFeedItem } from '@/utils/recordFeed';

const mocks = vi.hoisted(() => ({ feed: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: 'synthetic-workspace' }, loading: false }),
}));
vi.mock('@/app/actions/recordFeed', () => ({ getMyRecordFeed: mocks.feed }));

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
  const january = await screen.findByLabelText('00:05 年明けの提供記録');
  expect(january.parentElement?.parentElement?.querySelector('time')?.dateTime).toBe('2027-01-01');
  expect(screen.queryByText('年末の提供記録')).toBeNull();
  fireEvent.click(january);
  expect(mocks.push).toHaveBeenCalledWith('/app/record/synthetic?reportId=january');

  fireEvent.click(screen.getByRole('button', { name: '前の月' }));
  await waitFor(() => expect(mocks.feed).toHaveBeenLastCalledWith('synthetic-workspace', {
    startAt: '2026-11-30T15:00:00.000Z',
    endAt: '2026-12-31T15:00:00.000Z',
  }));
  expect(await screen.findByText('2026年 12月')).toBeTruthy();
  const december = await screen.findByLabelText('23:55 年末の提供記録');
  expect(december.parentElement?.parentElement?.querySelector('time')?.dateTime).toBe('2026-12-31');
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
