// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getStatisticsData } from '@/app/actions/statistics';

const fixture = vi.hoisted(() => ({
  read: vi.fn<typeof getStatisticsData>(),
  toast: vi.fn(),
  download: vi.fn(),
  organization: 'synthetic-org-a',
}));

vi.mock('@/features/attendance/AttendanceNavigation', () => ({ useAttendanceMenu: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: fixture.organization }, loading: false }),
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: fixture.toast }) }));
vi.mock('@/app/actions/statistics', () => ({ getStatisticsData: fixture.read }));
vi.mock('@/utils/downloadBlob', () => ({ downloadBlob: fixture.download }));

import StatisticsPage from './page';

type Reply = Awaited<ReturnType<typeof getStatisticsData>>;

const failure: Reply = {
  ok: false, error: { code: 'UNEXPECTED_ERROR', message: '統計を読み込めませんでした。' },
};
const view = (month: string, name: string): Reply => ({
  ok: true, data: {
    reports: [], premiumTypes: [], internalWorkRecords: [],
    shiftsWithLinks: [{
      id: 'synthetic-shift', client_id: 'synthetic-client', status: 'published',
      start_at: `${month}-05T03:00:00Z`, end_at: `${month}-05T04:00:00Z`,
      clients: { name },
      shift_staffs: [{ staff_id: 'synthetic-staff', staffs: { name: '合成職員' } }],
      shift_segments: [], report_shifts: [],
    }],
  },
});

const chooseMonth = (value: string) => fireEvent.change(screen.getByLabelText('対象月'), { target: { value } });
const csvButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'CSVダウンロード' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T06:00:00Z'));
  fixture.read.mockReset();
  fixture.toast.mockClear();
  fixture.download.mockClear();
  fixture.organization = 'synthetic-org-a';
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('statistics error recovery without stale rows', () => {
  it('retains selected tab and permits another month in the compact viewport fixture', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(412);
    fixture.read
      .mockResolvedValueOnce(view('2026-12', '前月の合成利用者'))
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(view('2027-02', '回復後の合成利用者'));
    render(<StatisticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
    await screen.findAllByText('前月の合成利用者');
    expect(csvButton().disabled).toBe(false);

    chooseMonth('2027-01');
    const error = await screen.findByRole('alert');
    expect(error.textContent).toContain('統計を読み込めませんでした。');
    expect(screen.getByLabelText('対象月')).toHaveProperty('value', '2027-01');
    expect(screen.getByRole('tab', { name: '利用者別' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryAllByText('前月の合成利用者')).toHaveLength(0);
    expect(csvButton().disabled).toBe(true);
    const description = csvButton().getAttribute('aria-describedby');
    expect(description).toBe('statistics-export-unavailable');
    expect(document.getElementById(description!)?.textContent).toContain('データを読み込めるまでCSVは出力できません。');

    chooseMonth('2027-02');
    await screen.findAllByText('回復後の合成利用者');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('tab', { name: '利用者別' }).getAttribute('aria-selected')).toBe('true');
    expect(csvButton().disabled).toBe(false);
    expect(csvButton().getAttribute('aria-describedby')).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(3);
  });

  it('retries the same selected range once and does not enable CSV before the fresh result', async () => {
    let resolve!: (value: Reply) => void;
    const pending = new Promise<Reply>(done => { resolve = done; });
    fixture.read.mockResolvedValueOnce(failure).mockImplementationOnce(() => pending);
    render(<StatisticsPage />);
    const retry = await screen.findByRole('button', { name: '再試行' });
    const first = fixture.read.mock.calls[0];
    expect(csvButton().disabled).toBe(true);

    fireEvent.click(retry);
    await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(2));
    expect(fixture.read.mock.calls[1]).toEqual(first);
    expect(screen.getByLabelText('対象月')).toHaveProperty('value', '2026-12');
    expect(csvButton().disabled).toBe(true);
    resolve(view('2026-12', '合成利用者'));
    await waitFor(() => expect(csvButton().disabled).toBe(false));
  });

  it('does not export an old month or a partial result when a read is truncated', async () => {
    const message = '統計の対象をすべて取得できませんでした。集計とCSVの出力を保留しています。';
    fixture.read.mockResolvedValueOnce(view('2026-12', '前月の合成利用者'))
      .mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message } })
      .mockResolvedValueOnce(view('2027-01', '再取得後の合成利用者'));
    render(<StatisticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
    await screen.findAllByText('前月の合成利用者');
    chooseMonth('2027-01');
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    expect(screen.queryAllByText('前月の合成利用者')).toHaveLength(0);
    expect(csvButton().disabled).toBe(true);
    fireEvent.click(csvButton());
    expect(fixture.download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    await screen.findAllByText('再取得後の合成利用者');
    expect(fixture.read.mock.calls[2]).toEqual(fixture.read.mock.calls[1]);
    expect(csvButton().disabled).toBe(false);
    fireEvent.click(csvButton());
    expect(fixture.download).toHaveBeenCalledTimes(1);
  });

  it('drops an old workspace retry while the newly-selected workspace is loading', async () => {
    let resolveOld!: (value: Reply) => void;
    let resolveCurrent!: (value: Reply) => void;
    const oldRetry = new Promise<Reply>(done => { resolveOld = done; });
    const currentRead = new Promise<Reply>(done => { resolveCurrent = done; });
    fixture.read.mockResolvedValueOnce(view('2026-12', '旧事業所の元の合成利用者'))
      .mockResolvedValueOnce(failure)
      .mockImplementationOnce(() => oldRetry)
      .mockImplementationOnce(() => currentRead);

    const { rerender } = render(<StatisticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
    await screen.findAllByText('旧事業所の元の合成利用者');
    expect(csvButton().disabled).toBe(false);
    chooseMonth('2027-01');
    fireEvent.click(await screen.findByRole('button', { name: '再試行' }));
    await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(3));

    fixture.organization = 'synthetic-org-b';
    rerender(<StatisticsPage />);
    await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(4));
    expect(fixture.read.mock.calls.map(call => call[0])).toEqual([
      'synthetic-org-a', 'synthetic-org-a', 'synthetic-org-a', 'synthetic-org-b',
    ]);
    expect(screen.getByLabelText('対象月')).toHaveProperty('value', '2027-01');
    expect(screen.getByRole('tab', { name: '利用者別' }).getAttribute('aria-selected')).toBe('true');

    await act(async () => resolveOld(view('2027-01', '旧事業所の遅い合成利用者')));
    expect(screen.queryAllByText('旧事業所の元の合成利用者')).toHaveLength(0);
    expect(screen.queryAllByText('旧事業所の遅い合成利用者')).toHaveLength(0);
    expect(csvButton().disabled).toBe(true);
    fireEvent.click(csvButton());
    expect(fixture.download).not.toHaveBeenCalled();

    await act(async () => resolveCurrent(view('2027-01', '現在事業所の合成利用者')));
    await screen.findAllByText('現在事業所の合成利用者');
    expect(screen.queryAllByText('旧事業所の遅い合成利用者')).toHaveLength(0);
    expect(csvButton().disabled).toBe(false);
    fireEvent.click(csvButton());
    expect(fixture.download).toHaveBeenCalledTimes(1);
  });

  it('distinguishes an unselected month from a successful empty result', async () => {
    let resolveOld!: (value: Reply) => void;
    const old = new Promise<Reply>(done => { resolveOld = done; });
    fixture.read.mockResolvedValueOnce(view('2026-12', '最初の合成利用者'))
      .mockImplementationOnce(() => old)
      .mockResolvedValueOnce({ ok: true, data: { reports: [], premiumTypes: [], internalWorkRecords: [], shiftsWithLinks: [] } });
    render(<StatisticsPage />);
    fireEvent.click(screen.getByRole('tab', { name: '利用者別' }));
    await screen.findAllByText('最初の合成利用者');
    chooseMonth('2027-01');
    await waitFor(() => expect(fixture.read).toHaveBeenCalledTimes(2));
    chooseMonth('');
    await screen.findByText(/対象月を指定してください/);
    const description = csvButton().getAttribute('aria-describedby');
    expect(description).toBe('statistics-month-required');
    expect(document.getElementById(description!)?.textContent).toContain('対象月を指定してください');
    expect(screen.queryByText('全利用者合計')).toBeNull();
    expect(screen.queryByText(/未登録の実績/)).toBeNull();
    expect(screen.queryByText('データがありません')).toBeNull();
    expect(csvButton().disabled).toBe(true);
    fireEvent.click(csvButton());
    expect(fixture.download).not.toHaveBeenCalled();

    await act(async () => resolveOld(view('2027-01', '旧月の遅い合成利用者')));
    expect(screen.queryAllByText('旧月の遅い合成利用者')).toHaveLength(0);
    chooseMonth('0099-01');
    expect(screen.queryByText('全利用者合計')).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(2);

    chooseMonth('2027-02');
    await screen.findAllByText('データがありません');
    expect(screen.getByText('全利用者合計')).toBeTruthy();
    expect(screen.getByText('未登録の実績 0件')).toBeTruthy();
    expect(screen.queryByText(/対象月を指定してください/)).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(3);
    expect(csvButton().disabled).toBe(true);
  });

  it('keeps authentication recovery separate from statistical controls', async () => {
    fixture.read.mockResolvedValueOnce({
      ok: false, error: { code: 'SESSION_EXPIRED', message: 'セッションの期限が切れました。' },
    });
    render(<StatisticsPage />);
    await screen.findByRole('button', { name: 'ログアウトしてやり直す' });
    expect(screen.queryByLabelText('対象月')).toBeNull();
    expect(screen.queryByRole('button', { name: '再試行' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'CSVダウンロード' })).toBeNull();
    expect(fixture.read).toHaveBeenCalledTimes(1);
  });
});
