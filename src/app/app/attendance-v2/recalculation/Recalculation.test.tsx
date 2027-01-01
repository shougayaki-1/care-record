// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import Recalculation from './Recalculation';

const { read, rerun } = vi.hoisted(() => ({ read: vi.fn(), rerun: vi.fn() }));
vi.mock('@/app/actions/attendanceRecalculation', () => ({ readRecalculation: read, rerunRecalculation: rerun }));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: 'office' }, loading: false }),
}));

const target = { staff: '45510000-0000-4000-a000-000000000021', day: '2026-12-31', effect: 'time' } as const;
const view = {
  enabled: true,
  people: [{ id: target.staff, name: '合成職員', time: true, payroll: false, archived: false }],
  periods: [{ start: target.day, end: '2027-01-01', state: 'current', workedSeconds: 3600, checkedAt: null, reason: null }],
  failures: [],
};
const action = 'この日の勤怠を再計算';
const success = { ok: true, data: view };

function open() {
  render(<ThemeProvider theme={theme}><Recalculation initial={target} originalMonth={null} /></ThemeProvider>);
}

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  read.mockResolvedValue(success);
});

describe('再計算結果の再読', () => {
  it('応答が届かないときは古い値を隠し、同じ要求で再試行する', async () => {
    let complete!: (value: unknown) => void;
    read.mockResolvedValueOnce(success).mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    rerun.mockRejectedValueOnce(new Error('internal error')).mockResolvedValueOnce(success);
    open();
    await screen.findByText('実働 1時間0分');
    fireEvent.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('実働 1時間0分')).toBeNull();
    expect(screen.queryByText('internal error')).toBeNull();
    await act(async () => complete({ ok: true, data: { ...view, periods: [{ ...view.periods[0], state: 'failed', workedSeconds: null }] } }));
    await screen.findByText(/自動再試行|もう一度再計算してください/);
    fireEvent.click(screen.getByRole('button', { name: action }));
    await screen.findByText('再計算後の状態を表示しています。');
    expect(rerun.mock.calls[0][1].requestId).toBeTruthy();
    expect(rerun.mock.calls[1]).toEqual(rerun.mock.calls[0]);
  });

  it('担当を外れた後は直前の職員・状態・操作を再表示しない', async () => {
    const denied = { ok: false, error: { code: 'FORBIDDEN', message: '権限がありません。' } };
    read.mockResolvedValueOnce(success).mockResolvedValueOnce(denied);
    rerun.mockResolvedValueOnce(denied);
    open();
    await screen.findByText('実働 1時間0分');
    fireEvent.click(screen.getByRole('button', { name: action }));
    await screen.findByText(denied.error.message);
    expect(screen.queryByText('合成職員')).toBeNull();
    expect(screen.queryByText('実働 1時間0分')).toBeNull();
    expect(screen.queryByRole('button', { name: action })).toBeNull();
  });
});
