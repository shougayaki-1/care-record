// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { getStatisticsData } from '@/app/actions/statistics';

const fixture = vi.hoisted(() => ({
  read: vi.fn<typeof getStatisticsData>(),
  toast: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: 'synthetic-org' }, loading: false }),
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: fixture.toast }) }));
vi.mock('@/app/actions/statistics', () => ({ getStatisticsData: fixture.read }));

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
