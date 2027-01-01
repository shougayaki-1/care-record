// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ load: vi.fn(), toast: vi.fn(), push: vi.fn(), query: '', org: { id: 'org-1', effectivePermissions: { management: { reports: false } } } }));
vi.mock('@/app/actions/shift', () => ({ getMyShiftsWithStatus: mocks.load }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock('next/dynamic', async () => {
  const { ShiftCalendarViewer } = await import('@/components/shifts/ShiftCalendarViewer');
  return { default: () => ShiftCalendarViewer };
});
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: mocks.org, loading: false, userId: "staff",
}) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));

import MyShiftsPage from './page';
import { rememberPersonalShift, clearPersonalShift } from '@/features/shifts/personalShiftReturn';

beforeEach(() => { vi.clearAllMocks(); mocks.query = ''; mocks.org.id = 'org-1'; mocks.org.effectivePermissions.management.reports = false; });
afterEach(cleanup);

describe('MyShiftsPage action states', () => {
  it('displays the normal empty state for successful zero shifts', async () => {
    mocks.load.mockResolvedValue({ ok: true, data: [] });
    render(<MyShiftsPage />);
    expect(await screen.findByText('この月のシフトはありません')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the staff-link setup guidance and lets the user retry after it is fixed without logging out', async () => {
    mocks.load.mockResolvedValueOnce({ ok: false, error: {
      code: 'STAFF_NOT_LINKED', message: 'スタッフアカウントが紐付いていません。事業所設定を確認してください。',
    } }).mockResolvedValue({ ok: true, data: [] });
    render(<MyShiftsPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('スタッフアカウントが紐付いていません');
    expect(screen.queryByText('この月のシフトはありません')).toBeNull();
    expect(screen.getByText('この事業所にスタッフとして紐付いていません。管理者に確認してください。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
    expect(document.body.textContent).not.toContain('441');
    expect(mocks.toast).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    expect(await screen.findByText('この月のシフトはありません')).toBeTruthy();
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it.each(['Minified React error #441', 'synthetic internal details'])(
    'shows only a generic error for a rejection and allows retry: %s', async message => {
      mocks.load.mockRejectedValueOnce(new Error(message)).mockResolvedValue({ ok: true, data: [] });
      render(<MyShiftsPage />);
      expect((await screen.findByRole('alert')).textContent).toBe('シフトの取得に失敗しました。時間をおいて再度お試しください。');
      expect(document.body.textContent).not.toContain(message);
      expect(screen.queryByText('この月のシフトはありません')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '再試行' }));
      expect(await screen.findByText('この月のシフトはありません')).toBeTruthy();
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    },
  );
});

it.each([['FORBIDDEN', false], ['SESSION_EXPIRED', true], ['UNAUTHENTICATED', true]] as const)(
  'shows %s with exactly the relevant next action', async (code, shouldRecover) => {
    mocks.load.mockResolvedValue({ ok: false, error: { code, message: '安全な状態表示' } });
    render(<MyShiftsPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('安全な状態表示');
    expect(screen.queryByText('この月のシフトはありません')).toBeNull();
    const recovery = screen.queryByRole('button', { name: 'ログアウトしてやり直す' });
    const retry = screen.queryByRole('button', { name: '再試行' });
    if (shouldRecover) {
      const form = recovery?.closest('form');
      expect(form?.getAttribute('action')).toBe('/api/auth/recover');
      expect(form?.getAttribute('method')).toBe('post');
      expect(retry).toBeNull();
    } else {
      expect(recovery).toBeNull();
      expect(retry).toBeTruthy();
    }
  },
);

it('ignores a late failure after navigating away and back to the same month', async () => {
  const previous = Promise.withResolvers<unknown>();
  mocks.load.mockResolvedValueOnce({ ok: true, data: [] })
    .mockReturnValueOnce(previous.promise).mockResolvedValueOnce({ ok: true, data: [] });
  render(<MyShiftsPage />);
  await screen.findByText('この月のシフトはありません');
  fireEvent.click(screen.getByRole('button', { name: '次の月' }));
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '前の月' }));
  await screen.findByText('この月のシフトはありません');
  expect(mocks.load.mock.calls[2]).toEqual(mocks.load.mock.calls[0]);
  await act(async () => previous.reject(new Error('late')));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('この月のシフトはありません')).toBeTruthy();
});

it('ignores the previous organization while the new month request is still pending', async () => {
  const oldOrg = Promise.withResolvers<unknown>();
  const newOrg = Promise.withResolvers<unknown>();
  mocks.load.mockReturnValueOnce(oldOrg.promise).mockReturnValueOnce(newOrg.promise);
  const { rerender } = render(<MyShiftsPage />);
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(1));
  mocks.org.id = 'org-2';
  rerender(<MyShiftsPage />);
  await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
  await act(async () => oldOrg.resolve({ ok: true, data: [] }));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  await act(async () => newOrg.resolve({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '最新失敗' } }));
  expect(screen.getByRole('alert').textContent).toBe('最新失敗');
});
// #757 characterization only. Do not lock the observed device-time discrepancy into CI.
it.runIf(process.env.SHIFT_MONTH_PROBE === '1').each(['2026-12-31T15:15Z', '2027-01-15T03:00Z'])(
  'measures the personal shift month at %s', async now => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(now));
      const shifts = [
        ['ends', '2026-12-31T14:00Z', '2026-12-31T15:00Z'],
        ['overlap', '2026-12-31T14:30Z', '2026-12-31T15:30Z'],
        ['early', '2026-12-31T15:10Z', '2026-12-31T16:10Z'],
        ['next', '2027-01-31T15:00Z', '2027-01-31T16:00Z'],
      ].map(([id, start_at, end_at]) => ({ id, start_at, end_at, clients: { name: id }, shift_staffs: [] }));
      // getMyShiftsWithStatus: strict overlap, including a true crossing in both months.
      mocks.load.mockImplementation(async (_, start: string, end: string) => ({
        ok: true, data: shifts.filter(s => Date.parse(s.start_at) < Date.parse(end) && Date.parse(s.end_at) > Date.parse(start)),
      }));
      render(<MyShiftsPage />);
      const initial = screen.getByText(/^202[67]年\d+月$/).textContent;
      const move = async (direction: 'Left' | 'Right') => {
        const count = mocks.load.mock.calls.length;
        fireEvent.click(screen.getByTestId(`Chevron${direction}Icon`).closest('button')!);
        await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(count + 1));
      };
      await waitFor(() => expect(mocks.load).toHaveBeenCalledOnce());
      if (initial === '2027年1月') await move('Left');
      for (const month of ['2026年12月', '2027年1月', '2027年2月']) {
        if (month !== '2026年12月') await move('Right');
        expect(screen.getByText(month)).toBeTruthy();
        await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
        const rows = shifts.flatMap(({ id }) => screen.queryAllByText(id + ' 様').map(el => el.parentElement?.textContent));
        expect(new Set(rows).size).toBe(rows.length);
        console.info(JSON.stringify({ now, initial, month, range: mocks.load.mock.calls.at(-1)?.slice(1), rows }));
      }
    } finally {
      vi.useRealTimers();
    }
  },
);


it.each([false, true])('opens a shift with a link and checks management access (%s)', async reports => {
  mocks.org.effectivePermissions.management.reports = reports;
  const shift = { id: 'active', client_id: 'client', clients: { name: '合成利用者' }, shift_staffs: [],
    start_at: '2027-01-01T01:00Z', end_at: '2027-01-01T02:00Z', status: 'scheduled' };
  mocks.load.mockResolvedValue({ ok: true, data: [shift, { ...shift, id: 'other', status: 'cancelled' }] });
  const page = render(<MyShiftsPage />);
  await screen.findByRole('link', { name: /合成利用者/ });
  fireEvent.click(screen.getByRole('button', { name: '次の月' }));
  const link = await screen.findByRole('link', { name: /合成利用者/ });
  const range = mocks.load.mock.calls.at(-1);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByText('キャンセル')).toBeTruthy();
  expect(Boolean(screen.queryByRole('button', { name: '記録を確認' }))).toBe(reports);
  expect(link.getAttribute('href')).toMatch(/^\/app\/record\/client\?shiftId=active$/);
  fireEvent.click(link);
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/shiftId=active&draftKey=.+/));
  fireEvent.click(link);
  expect(mocks.push.mock.calls[1][0]).not.toEqual(mocks.push.mock.calls[0][0]);
  page.unmount();
  const returned = render(<MyShiftsPage />);
  const restored = await screen.findByRole('link', { name: /合成利用者/ });
  expect(mocks.load.mock.calls.at(-1)).toEqual(range);
  expect(document.activeElement).toBe(restored);
  fireEvent.click(restored);
  mocks.org.id = 'another';
  returned.rerender(<MyShiftsPage />);
  await screen.findByRole('link', { name: /合成利用者/ });
  expect(mocks.load.mock.calls.at(-1)?.[0]).toBe('another');
  expect(document.activeElement).not.toBe(screen.getByRole('link'));
});

it('restores the keyboard target within the single calendar view', async () => {
  const date = new Date();
  date.setDate(15);
  date.setHours(10, 0, 0, 0);
  const shift = { id: 'entry', client_id: 'client', clients: { name: '合成予定' }, shift_staffs: [],
    start_at: date.toISOString(), end_at: new Date(date.getTime() + 3600000).toISOString(), status: 'scheduled' };
  mocks.load.mockResolvedValue({ ok: true, data: [shift, { ...shift, id: 'cancelled', status: 'cancelled' }] });
  const initial = render(<MyShiftsPage />);
  await screen.findByRole('link', { name: /合成予定/ });
  fireEvent.click(screen.getByRole('button', { name: 'カレンダー表示' }));
  expect(screen.queryByRole('button', { name: 'リスト' })).toBeNull();
  const keyboardTarget = async () => (await screen.findByText('合成予定 様')).closest('a')!;
  const item = await keyboardTarget();
  expect(item.tabIndex).toBe(0);
  expect(screen.getByRole('link', { name: /合成予定 様/ })).toBe(item);
  expect(screen.getByText('【休】合成予定 様').closest('a[href], [tabindex="0"], [role="link"], [role="button"]')).toBeNull();
  fireEvent.keyDown(item, { key: 'Enter', keyCode: 13 });
  expect(mocks.push).toHaveBeenCalledTimes(1);
  initial.unmount();
  render(<MyShiftsPage />);
  const restored = await keyboardTarget();
  await waitFor(() => expect(document.activeElement).toBe(restored));
  expect(Boolean(restored.getAttribute('href'))).toBe(false);
});


it('restores a legacy FullCalendar listMonth return to the primary list', async () => {
  const date = new Date();
  date.setDate(15);
  date.setHours(10, 0, 0, 0);
  const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  rememberPersonalShift({ userId: 'staff', organizationId: 'org-1', month, mode: 'calendar', calendarView: 'listMonth',
    shiftId: 'entry', clientId: 'client', dateLabel: '合成日', draftKey: 'synthetic' });
  const shift = { id: 'entry', client_id: 'client', clients: { name: '合成予定' }, shift_staffs: [],
    start_at: date.toISOString(), end_at: new Date(date.getTime() + 3600000).toISOString(), status: 'scheduled' };
  mocks.load.mockResolvedValue({ ok: true, data: [shift] });
  try {
    render(<MyShiftsPage />);
    const restored = await screen.findByRole('link', { name: /合成予定/ });
    await waitFor(() => expect(document.activeElement).toBe(restored));
    expect(screen.getByRole('button', { name: '一覧表示' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'リスト' })).toBeNull();
    expect(restored.getAttribute('href')).toBe('/app/record/client?shiftId=entry');
  } finally { clearPersonalShift(); }
});


it('opens the requested month from the personal attendance shortcut', async () => {
  mocks.query = 'month=2026-10';
  mocks.load.mockResolvedValue({ ok: true, data: [] });
  render(<MyShiftsPage />);
  await screen.findByText('2026年10月');
  expect(await screen.findByText('この月のシフトはありません')).toBeTruthy();
  expect(mocks.load).toHaveBeenCalledExactlyOnceWith('org-1',
    new Date(2026, 9, 1).toISOString(), new Date(2026, 10, 1).toISOString());
});
