// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import Recalculation from './Recalculation';
import RecalculationPage from './page';
import type { RecalculationView } from '@/app/actions/attendanceRecalculation';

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

describe('給与一覧の復元', () => {
  it.each(['2026-12-01_2027-01-01', 'missing', undefined])(
    '対象日を変えても元の全員・期間・ページを残す（%s）', async payrollPeriod => {
      const original = {
        payrollMonth: '2026-12', payrollStaff: 'all', payrollPage: '3', ...(payrollPeriod ? { payrollPeriod } : {}),
      };
      const params = { ...original, day: target.day, month: '2026-12', staff: target.staff, kind: 'payroll', unknown: 'ignore' };
      read.mockResolvedValue({ ok: true, data: { ...view, people: [{ ...view.people[0], payroll: true }] } });
      render(<ThemeProvider theme={theme}>
        {await RecalculationPage({ searchParams: Promise.resolve(params) })}
      </ThemeProvider>);
      fireEvent.change(await screen.findByLabelText('給与期間に含まれる日'), { target: { value: '2026-12-20' } });
      const link = await screen.findByRole('link', { name: '給与管理に戻る' });
      const destination = new URL(link.getAttribute('href')!, window.location.origin);
      expect(destination.pathname).toBe('/app/attendance-v2/payroll');
      expect(Object.fromEntries(destination.searchParams)).toEqual({ ...original, month: '2026-12', staff: target.staff });
      expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
        ...original, day: '2026-12-20', staff: target.staff, kind: 'payroll',
      });
    },
  );
});

describe('勤怠の締め・原本確認からの復元', () => {
  const coords = {
    fromWork: 'work', staff: target.staff, day: target.day,
    start: '2026-12-01', end: '2027-01-01', workMode: 'closing',
    closeStart: '2027-01-14', closeEnd: '2027-01-16',
    workStatus: 'attention', view: 'list', payrollMonth: '2027-01',
    payrollStaff: 'all', payrollPage: '2',
    payrollRow: [target.staff, '45510000-0000-4000-a000-000000000022', '2026-12-16', '2027-01-16'].join('/'),
  };
  async function openOrigin(extra: Record<string, string | string[]> = {}) {
    render(<ThemeProvider theme={theme}>
      {await RecalculationPage({ searchParams: Promise.resolve({ ...coords, returnTo: '//unrelated.invalid', ...extra }) })}
    </ThemeProvider>);
    return screen.findByRole('link', { name: '勤怠管理に戻る' });
  }

  it('returns to the same authorized work view, including the original payroll and closing dependency', async () => {
    const link = await openOrigin();
    const url = new URL(link.getAttribute('href')!, window.location.origin);
    expect(url.pathname).toBe('/app/attendance-v2/work');
    const expected = new URLSearchParams(coords);
    expected.delete('fromWork');
    expect(Object.fromEntries(url.searchParams)).toEqual(Object.fromEntries(expected));
  });

  it('keeps the original closing context when reselecting the same failed calculation', async () => {
    read.mockResolvedValue({ ok: true, data: { ...view, failures: [target] } });
    const origin = new URLSearchParams(coords);
    const previous = window.location.href;
    window.history.replaceState(null, '', '/app/attendance-v2/recalculation?' + origin);
    try {
      const link = await openOrigin();
      const destination = link.getAttribute('href');
      const location = window.location.href;
      fireEvent.click(screen.getByRole('button', { name: /合成職員.*勤怠.*2026-12-31/ }));
      expect((await screen.findByRole('link', { name: '勤怠管理に戻る' })).getAttribute('href')).toBe(destination);
      expect(window.location.href).toBe(location);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, '', previous);
    }
  });

  it('drops the old closing context when choosing a different date', async () => {
    await openOrigin();
    fireEvent.change(screen.getByLabelText('対象日'), { target: { value: '2026-12-20' } });
    const link = await screen.findByRole('link', { name: '勤怠管理に戻る' });
    const url = new URL(link.getAttribute('href')!, window.location.origin);
    expect(Object.fromEntries(url.searchParams)).toEqual({ staff: target.staff, day: '2026-12-20' });
    expect(window.location.search).not.toMatch(/closeStart|payrollRow|fromWork/);
  });

  it.each([
    { name: 'different staff', otherStaff: '45510000-0000-4000-a000-000000000023', effect: 'time' },
    { name: 'different calculation kind', otherStaff: target.staff, effect: 'payroll' },
  ] as const)('does not carry closing context into $name', async ({ otherStaff, effect }) => {
    const other = { ...target, staff: otherStaff, effect };
    const people: RecalculationView['people'] = [{ ...view.people[0], payroll: true }];
    if (otherStaff !== target.staff) people.push({ ...view.people[0], id: otherStaff, name: '別職員', payroll: true });
    read.mockResolvedValue({ ok: true, data: { ...view, people, failures: [other] } });
    await openOrigin();
    fireEvent.click(screen.getByRole('button', { name: new RegExp((otherStaff === target.staff ? '合成職員' : '別職員') + '.*' + (effect === 'time' ? '勤怠' : '給与') + '.*2026-12-31') }));
    const link = await screen.findByRole('link', { name: effect === 'time' ? '勤怠管理に戻る' : '給与管理に戻る' });
    const url = new URL(link.getAttribute('href')!, window.location.origin);
    expect(url.pathname).toBe('/app/attendance-v2/' + (effect === 'time' ? 'work' : 'payroll'));
    expect(url.searchParams.get('staff')).toBe(otherStaff);
    expect(url.searchParams.has('closeStart')).toBe(false);
    expect(url.searchParams.has('payrollRow')).toBe(false);
    expect(window.location.search).not.toMatch(/closeStart|payrollRow|fromWork/);
  });

  it('does not restore a return period with repeated explicit coordinates', async () => {
    const link = await openOrigin({ start: ['2026-12-01', '2026-12-02'] });
    const url = new URL(link.getAttribute('href')!, window.location.origin);
    expect(Object.fromEntries(url.searchParams)).toEqual({ staff: target.staff, day: target.day });
  });
});
