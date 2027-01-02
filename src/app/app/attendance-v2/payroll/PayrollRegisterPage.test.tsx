// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { payrollHref, payrollLocation, periodKey } from '@/features/attendance/payroll/location';
import { rowKey } from '@/features/attendance/payroll/presentation';
import { yenScale } from '@/features/attendance/payroll/money';
import type { Row } from '@/features/attendance/payroll/schema';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { PayrollRegisterPage } from './PayrollRegisterPage';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS } from '@/utils/permissions';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';

const mock = vi.hoisted(() => ({
  org: 'one', role: 'owner', canRoster: true, register: vi.fn(), target: vi.fn(), work: vi.fn(), apply: vi.fn(), confirm: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({
    currentOrg: { id: mock.org, role: mock.role, effectivePermissions: mock.canRoster ? FULL_PERMISSIONS : EMPTY_PERMISSIONS }, userId: 'viewer', status: 'ready',
  }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/features/attendance/AttendanceNavigation', () => ({ useAttendanceMenu: () => null }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mock.confirm }));
vi.mock('@/app/actions/normalPayroll', () => ({
  getPayrollRegister: mock.register, getPayrollTarget: mock.target, applyPayrollOperation: mock.apply,
}));
vi.mock('@/app/actions/attendanceWork', () => ({ readWork: mock.work }));

const staffId = '40000000-0000-4000-8000-000000000001';
const contractId = '40000000-0000-4000-8000-000000000002';
const statementId = '40000000-0000-4000-8000-000000000003';
const recordId = '40000000-0000-4000-8000-000000000004';
const period = { staffId, contractId, periodStart: '2026-12-16', periodEnd: '2027-01-16' };
const row: Row = {
  ...period, statementId, revision: 1, pin: 'a'.repeat(64), state: 'finalized', confirmed: 2400, canManage: true, canOpenWork: true,
  name: '合成職員', groupName: null, reason: null,
};
const other: Row = { ...row, contractId: '40000000-0000-4000-8000-000000000005', statementId: null,
  state: 'reviewed', revision: null, calculated: 0, confirmed: null };
const missing: Row = {
  staffId: '40000000-0000-4000-8000-000000000006', name: '条件なし', state: 'held', reason: 'terms',
  canManage: true, canOpenWork: false, groupName: null,
};
const scope = { month: '2027-01', staff: 'all', filter: 'all', page: 0, status: 'all' as const };
const locationForRow = { ...scope, filter: periodKey(row), row: rowKey(row), statement: statementId };
const detail = {
  gross: 2400, worked: 7200, daily: 0, weekly: 0, leave: 0, seal: 1, lines: [],
  start: '2027-01-03', end: '2027-01-16', rounding: 'none',
};
const target = {
  actualStart: detail.start, actualEnd: detail.end, canOpenWork: true, canManage: true, canPublish: true,
  state: 'finalized', detail, pin: 'a'.repeat(64), history: [
    { id: statementId, recordId, revision: 1, issueId: null, at: '2027-01-17T00:00:00Z', detail, difference: null },
  ],
};
const original = {
  kind: 'internal', start: 36000, end: 43200, state: 'approved', origin: '2027-01-05',
  recordId, clientId: null, revision: '1',
};
const ok = (data: unknown) => ({ ok: true, data });
const go = (href: string) => window.history.replaceState(null, '', href);
const parse = (link: HTMLElement) => new URL(link.getAttribute('href')!, window.location.origin);

beforeEach(() => {
  vi.resetAllMocks();
  mock.org = 'one';
  mock.role = 'owner';
  mock.canRoster = true;
  mock.confirm.mockResolvedValue(true);
  mock.register.mockResolvedValue(ok({ enabled: true, rows: [other, row, missing] }));
  mock.target.mockResolvedValue(ok(target));
  mock.work.mockResolvedValue(ok({ staff: [{ id: staffId, days: [
    { workDate: '2027-01-05', workedSeconds: 7200, sources: [original, { ...original, recordId: null }] },
  ] }] }));
  go(payrollHref(scope));
});
afterEach(cleanup);

describe('職員情報からの復帰', () => {
  const origin = new URLSearchParams({ from: 'staff', originStaff: staffId, originMonth: '2026-12' });
  it('keeps the exact authorized staff and original month across opening a payroll row', async () => {
    go(payrollHref({ ...scope, staff: staffId }) + '&' + origin);
    const rendered = render(<PayrollRegisterPage />);
    const link = await screen.findByRole('link', { name: '職員情報に戻る' });
    expect(parse(link).pathname).toBe('/app/staff');
    expect(Object.fromEntries(parse(link).searchParams)).toEqual({ staff: staffId, pane: 'basic', month: '2026-12' });
    fireEvent.click(screen.getAllByTestId('payroll-open-detail')[0]);
    rendered.rerender(<PayrollRegisterPage />);
    await screen.findByRole('link', { name: '職員情報に戻る' });
    for (const [key, value] of origin) expect(new URLSearchParams(window.location.search).get(key)).toBe(value);
    mock.canRoster = false;
    rendered.rerender(<PayrollRegisterPage />);
    expect(screen.queryByRole('link', { name: '職員情報に戻る' })).toBeNull();
  });

  it('uses Next client navigation so the original document keeps its staff return position', async () => {
    go(payrollHref({ ...scope, staff: staffId }) + '&' + origin);
    const push = vi.fn().mockResolvedValue(true);
    const router = {
      pathname: '/app/attendance-v2/payroll', asPath: window.location.pathname + window.location.search,
      push, prefetch: vi.fn().mockResolvedValue(undefined),
    } as unknown as NextRouter;
    render(<RouterContext.Provider value={router}><PayrollRegisterPage /></RouterContext.Provider>);
    const link = await screen.findByRole('link', { name: '職員情報に戻る' });
    const href = link.getAttribute('href');
    expect(fireEvent.click(link)).toBe(false); // native anchor navigation was cancelled
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toBe(href);
  });

  it.each(['duplicate', 'absent', 'no roster permission'])('never offers the return for %s', async reason => {
    const invalid = new URLSearchParams(origin);
    if (reason === 'duplicate') invalid.append('originMonth', '2027-01');
    if (reason === 'absent') invalid.set('originStaff', '40000000-0000-4000-8000-000000000099');
    if (reason === 'no roster permission') mock.canRoster = false;
    go(payrollHref(scope) + '&' + invalid);
    render(<PayrollRegisterPage />);
    await screen.findByRole('cell', { name: '確定 2,400円' });
    expect(screen.queryByRole('link', { name: '職員情報に戻る' })).toBeNull();
  });
});

describe('給与台帳と勤務原本', () => {
  it('keeps missing conditions, an actual zero, and a finalized amount distinct', async () => {
    render(<PayrollRegisterPage />);
    const link = await screen.findByRole('link', { name: '給与条件を設定' });
    expect(parse(link).pathname).toBe('/app/attendance-v2/settings/payroll');
    expect(parse(link).searchParams.get('staff')).toBe(missing.staffId);
    expect(payrollLocation(parse(link).searchParams)).toEqual({ ...scope, row: rowKey(missing) });
    expect(screen.getByRole('cell', { name: '計算 0円' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '確定 2,400円' })).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('給与条件未設定')).toBeTruthy();
    expect(mock.target).not.toHaveBeenCalled();
    expect(mock.work).not.toHaveBeenCalled();
  });

  it('starts with completion progress and three work choices, then opens only the selected task', async () => {
    const entries: Row[] = [
      { ...row, name: '締め日前', state: 'held', reason: 'future' },
      { ...other, name: '締め待ち', state: 'held', reason: 'unsealed' },
      { ...row, name: '自動待ち', contractId: '40000000-0000-4000-8000-000000000031',
        state: 'pending', reason: null, queue: 'queued', pin: null, calculated: null },
      { ...row, name: '確認待ち', contractId: '40000000-0000-4000-8000-000000000032', state: 'candidate', calculated: 2400 },
      { ...row, name: '確定待ち', contractId: '40000000-0000-4000-8000-000000000033', state: 'reviewed', calculated: 2400 },
      { ...row, name: '公開前', contractId: '40000000-0000-4000-8000-000000000034' },
      { ...row, name: '公開済み', contractId: '40000000-0000-4000-8000-000000000035', state: 'published' },
      { ...row, name: '閲覧のみ', contractId: '40000000-0000-4000-8000-000000000036', state: 'reviewed', canManage: false },
      missing,
    ];
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: entries }));
    const view = render(<PayrollRegisterPage />);
    const jobs = await screen.findByRole('group', { name: '残りの作業' });
    expect(screen.getByText('2 / 9件')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: '給与確定状況' })).toBeTruthy();
    expect(within(jobs).getByRole('button', { name: /給与計算の準備 2件.*給与条件未設定 1件.*勤怠の締め・再確認 1件/ })).toBeTruthy();
    expect(within(jobs).getByRole('button', { name: '計算結果の確認 1件' })).toBeTruthy();
    expect(within(jobs).getByRole('button', { name: /給与の確定 2件.*閲覧のみ 1件/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /待機中.*2件/ })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByTestId('payroll-open-detail')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mock.target).not.toHaveBeenCalled();
    fireEvent.click(within(jobs).getByRole('button', { name: /給与計算の準備/ }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('button', { name: '勤怠締めの状況を見る' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '給与条件を設定' })).toBeTruthy();
    expect(screen.getAllByTestId('payroll-open-detail')).toHaveLength(1);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(payrollLocation(new URLSearchParams(window.location.search))).toEqual({ ...scope, status: 'prepare' });
    fireEvent.click(screen.getByRole('button', { name: '給与管理へ戻る' }));
    view.rerender(<PayrollRegisterPage />);
    fireEvent.click(screen.getByRole('button', { name: /待機中.*2件/ }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('button', { name: '計算状況を見る' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: '一括対象を確認' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '給与管理へ戻る' }));
    view.rerender(<PayrollRegisterPage />);
    fireEvent.click(screen.getByRole('button', { name: '給与一覧・職員検索' }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('button', { name: '計算内容を見る' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '公開・CSVを確認' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '明細・履歴を見る' })).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByRole('checkbox', { name: '一括確定に選択' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: '一括公開に選択' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '前の締め月を見る' })).toBeNull();
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('counts the entire filtered roster, not only the visible page', async () => {
    const entries = Array.from({ length: 15 }, (_, index): Row => ({
      ...other, staffId: '40000000-0000-4000-8000-' + String(100 + index).padStart(12, '0'),
      name: '合成職員' + index,
    }));
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: entries }));
    const view = render(<PayrollRegisterPage />);
    const job = await screen.findByRole('button', { name: '給与の確定 15件' });
    expect(screen.getByText('0 / 15件')).toBeTruthy();
    expect(screen.queryByTestId('payroll-open-detail')).toBeNull();
    fireEvent.click(job);
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('heading', { name: /給与の確定.*15件/ })).toBeTruthy();
    expect(screen.getAllByTestId('payroll-open-detail')).toHaveLength(12);
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('keeps finalized statements separate from prior confirmed amounts and uncalculated current periods', async () => {
    const pending: Row = { ...row, state: 'pending', calculated: null, queue: 'queued', pin: null };
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [pending, other, missing] }));
    render(<PayrollRegisterPage />);
    expect(await screen.findByRole('cell', { name: /未計算.*過去の確定 2,400円/ })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '計算 0円' })).toBeTruthy();
  });

  it('opens a separate finalized list without reclassifying a current uncalculated row as finalized', async () => {
    const old = { ...other, state: 'pending' as const, calculated: null, confirmed: 1800 };
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [row, old, missing] }));
    const view = render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('button', { name: '確定済み給与・明細 1件' }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('heading', { name: /確定済み給与・明細.*1件/ })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '確定 2,400円' })).toBeTruthy();
    expect(screen.queryByText(/1,800円/)).toBeNull();
    expect(screen.getByRole('checkbox', { name: '一括公開に選択' })).toBeTruthy();
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('shows no completion claim or extra task with an empty register', async () => {
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [] }));
    render(<PayrollRegisterPage />);
    expect(await screen.findByText('この締め月には給与対象がありません。')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('group', { name: '残りの作業' })).toBeNull();
    expect(screen.getByRole('button', { name: '給与一覧・職員検索' })).toBeTruthy();
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('keeps read-only viewers in the same dashboard and detail list without disclosing any management control', async () => {
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [
      { ...other, canManage: false }, { ...row, canManage: false }, { ...missing, canManage: false },
    ] }));
    const view = render(<PayrollRegisterPage />);
    const jobs = await screen.findByRole('group', { name: '給与の処理状況（閲覧のみ）' });
    expect(screen.getByText('1 / 3件')).toBeTruthy();
    fireEvent.click(within(jobs).getByRole('button', { name: /給与の確定 1件.*閲覧のみ/ }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('button', { name: '給与詳細を見る' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /選択した/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '一括対象を確認' })).toBeNull();
    expect(mock.target).not.toHaveBeenCalled();
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it('keeps stopped and archived rows outside progress but still reachable through their own list', async () => {
    go(payrollHref({ ...scope, status: undefined }));
    mock.register.mockResolvedValue(ok({ enabled: false, rows: [{ ...row, state: 'held', reason: 'paused' }] }));
    const view = render(<PayrollRegisterPage />);
    expect(await screen.findByText('給与機能は利用停止中です。')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('group', { name: '残りの作業' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '停止・対象外・過去版 1件' }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('button', { name: '明細・履歴を見る' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: '過去の確定 2,400円' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('offers the previous closing month only when all scoped rows await their closing date', async () => {
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [{ ...row, state: 'held', reason: 'future' }] }));
    go(payrollHref({ ...scope, staff: staffId, status: 'future' }));
    const view = render(<PayrollRegisterPage />);
    expect(await screen.findByRole('button', { name: '前の締め月を見る' })).toBeTruthy();
    expect(screen.getByText('給与確定は2027-01-16以降です。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '前の締め月を見る' }));
    view.rerender(<PayrollRegisterPage />);
    expect(payrollLocation(new URLSearchParams(window.location.search))).toEqual({ month: '2026-12', staff: staffId, filter: 'all', page: 0, status: 'all' });
    await waitFor(() => expect(mock.register).toHaveBeenLastCalledWith('one', '2026-12'));
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('stays in the list when removing the last staff filter from a legacy staff/month link', async () => {
    go(payrollHref({ ...scope, status: undefined, staff: staffId }));
    const view = render(<PayrollRegisterPage />);
    const staff = await screen.findByRole('combobox', { name: '職員' });
    fireEvent.mouseDown(staff);
    fireEvent.keyDown(staff, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: '担当する全職員' }));
    view.rerender(<PayrollRegisterPage />);
    expect(payrollLocation(new URLSearchParams(window.location.search))).toEqual(scope);
    expect(screen.getByRole('heading', { name: /給与一覧.*3件/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '給与確定状況' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '給与管理へ戻る' }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.getByRole('heading', { name: '給与確定状況' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('stays in the list when removing the last range filter from a legacy period link', async () => {
    go(payrollHref({ ...scope, status: undefined, filter: periodKey(row) }));
    const view = render(<PayrollRegisterPage />);
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: '給与期間' }));
    fireEvent.click(await screen.findByRole('option', { name: 'すべての期間' }));
    view.rerender(<PayrollRegisterPage />);
    expect(payrollLocation(new URLSearchParams(window.location.search))).toEqual(scope);
    expect(screen.getByRole('heading', { name: /給与一覧.*3件/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '給与確定状況' })).toBeNull();
  });

  it('restores the status filter independently of the staff and period filters', async () => {
    go(payrollHref({ ...scope, status: 'missing' }));
    render(<PayrollRegisterPage />);
    const link = await screen.findByRole('link', { name: '給与条件を設定' });
    expect(payrollLocation(parse(link).searchParams)).toEqual({ ...scope, row: rowKey(missing), status: 'missing' });
    expect(screen.queryByRole('cell', { name: '確定 2,400円' })).toBeNull();
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('opens only the selected contract and reads actual dates once on explicit expansion, then returns to the same day', async () => {
    go(payrollHref({ ...scope, filter: periodKey(row) }));
    const view = render(<PayrollRegisterPage />);
    const open = await screen.findAllByTestId('payroll-open-detail');
    fireEvent.click(open[1]);
    view.rerender(<PayrollRegisterPage />);
    const button = await screen.findByRole('button', { name: '勤務原本を確認' });
    expect(mock.target).toHaveBeenCalledExactlyOnceWith('one', period);
    const pane = within(screen.getByRole('region', { name: '合成職員の給与' }));
    expect(pane.getByText('契約 00000002')).toBeTruthy();
    expect(pane.queryByText('契約 00000005')).toBeNull();
    expect(mock.work).not.toHaveBeenCalled();
    const terms = parse(screen.getByRole('link', { name: '給与条件' }));
    expect(terms.searchParams.get('contract')).toBe(contractId);
    expect(payrollLocation(terms.searchParams)).toEqual(locationForRow);
    expect(payrollLocation(parse(screen.getByRole('link', { name: '勤怠・締めを確認' })).searchParams)).toEqual(locationForRow);
    fireEvent.click(button);
    const link = await screen.findByRole('link', { name: /2027-01-05 内勤/ });
    expect(mock.work).toHaveBeenCalledExactlyOnceWith('one', {
      selected: staffId, employee: false, start: detail.start, end: detail.end, filter: '', group: '', page: 0,
    });
    expect(screen.getByText('原本を開けません')).toBeTruthy();
    expect(parse(link).hash).toBe('#internal-' + recordId);
    expect(decodeURIComponent(parse(link).href)).not.toMatch(/合成職員|2400/);
    const back = sourceReturnHref(parse(link).searchParams);
    expect(back).toBe(payrollHref({ ...locationForRow, day: '2027-01-05' }));
    view.unmount();
    go(back!);
    const returned = render(<PayrollRegisterPage />);
    const group = await screen.findByRole('group', { name: '2027-01-05の原本' });
    await waitFor(() => expect(document.activeElement).toBe(group));
    expect(mock.target).toHaveBeenLastCalledWith('one', period);
    fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
    returned.rerender(<PayrollRegisterPage />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByTestId('payroll-open-detail')[1]));
  });

  it('leaves focus on a newly chosen link when the detail closes', async () => {
    go(payrollHref({ ...locationForRow, filter: 'all' }));
    const view = render(<PayrollRegisterPage />);
    await screen.findByRole('button', { name: '本人に公開' });
    fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
    view.rerender(<PayrollRegisterPage />);
    const next = screen.getByRole('link', { name: '給与条件を設定' });
    next.focus();
    await act(async () => { await new Promise(requestAnimationFrame); });
    expect(document.activeElement).toBe(next);
  });

  it.each([['missing row', [other]], ['changed revision', [other, { ...row, statementId: recordId }]]])(
    'does not substitute another contract or version on return (%s)', async (_, rows) => {
      go(payrollHref(locationForRow));
      mock.register.mockResolvedValue(ok({ enabled: true, rows }));
      const view = render(<PayrollRegisterPage />);
      expect(await screen.findByText(/対象を選び直し/)).toBeTruthy();
      const heading = screen.getByRole('heading', { name: /^給与一覧/ });
      await waitFor(() => expect(document.activeElement).toBe(heading));
      const clear = screen.getByRole('button', { name: '解除' });
      clear.focus();
      fireEvent.click(clear);
      view.rerender(<PayrollRegisterPage />);
      await waitFor(() => expect(document.activeElement).toBe(heading));
      expect(mock.target).not.toHaveBeenCalled();
      expect(mock.work).not.toHaveBeenCalled();
    },
  );

  it('focuses the list when the unconfigured row is gone after editing conditions', async () => {
    go(payrollHref({ ...scope, row: rowKey(missing), status: 'missing' }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [{ ...row, staffId: missing.staffId }] }));
    render(<PayrollRegisterPage />);
    const heading = await screen.findByRole('heading', { name: /^給与一覧.*0件/ });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('does not request originals on payroll-only access or expose management actions, even with an explicit day', async () => {
    go(payrollHref({ ...locationForRow, day: '2027-01-05' }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [{ ...row, canOpenWork: false, canManage: false }] }));
    mock.target.mockResolvedValue(ok({ ...target, canManage: false, canPublish: false, canOpenWork: false }));
    const view = render(<PayrollRegisterPage />);
    await screen.findByRole('heading', { name: /控除前の総支給額/ });
    expect(mock.work).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /原本|確定|公開|CSV/ })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    mock.org = 'two';
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [] }));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.queryByText(/2,400円/)).toBeNull();
    await screen.findByText(/対象を選び直し/);
    expect(mock.target).toHaveBeenCalledTimes(1);
  });

  it('keeps the verified non-public revision open after finalization with independent release and CSV actions', async () => {
    const before = { ...row, state: 'reviewed', statementId: undefined, revision: null, confirmed: null, calculated: 2400 };
    go(payrollHref({ ...locationForRow, status: 'reviewed', statement: undefined }));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [before] }));
    mock.target.mockResolvedValueOnce(ok({ ...target, state: 'reviewed', canPublish: false, history: [] }));
    mock.apply.mockResolvedValue(ok({ status: 'recorded', id: recordId }));
    render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('button', { name: '給与を確定' }));
    const csv = await screen.findByRole('button', { name: '確定CSVを取得' });
    expect((csv as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: '本人に公開' })).toBeTruthy();
    expect(within(screen.getByTestId('salary-version-1')).getByText(/非公開/)).toBeTruthy();
    expect(payrollLocation(new URLSearchParams(window.location.search))).toEqual({ ...locationForRow, status: 'reviewed' });
    expect(screen.getByText(/絞り込みに含まれません/)).toBeTruthy();
    expect(screen.getByText(/給与を確定しました/)).toBeTruthy();
    expect(mock.apply).toHaveBeenCalledTimes(1);
  });

  it('retains the exact receipt after an unknown finalization changes the statement version', async () => {
    const before = {...row,state:'reviewed',statementId:undefined,revision:null,confirmed:null,calculated:2400};
    go(payrollHref({...locationForRow,status:'reviewed',statement:undefined}));
    mock.register.mockResolvedValueOnce(ok({enabled:true,rows:[before]}));
    mock.target.mockResolvedValueOnce(ok({...target,state:'reviewed',canPublish:false,history:[]}));
    mock.apply.mockRejectedValue(new Error('connection interrupted'));
    const view=render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('button',{name:'給与を確定'}));
    await screen.findByText(/対象を選び直してください/);
    const request=mock.apply.mock.calls[0][1].request;
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    expect(mock.apply).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button',{name:'給与を確定'})).toBeNull();
    mock.org='two';
    mock.register.mockResolvedValue(ok({enabled:true,rows:[]}));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.queryByLabelText('照会用ID')).toBeNull();
  });

  it('retains an unknown individual request through close, another contract and filter return', async () => {
    go(payrollHref(locationForRow));
    mock.target.mockImplementation(async (_organization, selection) => ok(selection.contractId===other.contractId
      ? {...target,state:'reviewed',canPublish:false,history:[]} : target));
    mock.apply.mockRejectedValue(new Error('connection interrupted'));
    const view=render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('button',{name:'本人に公開'}));
    await screen.findByRole('button',{name:'結果を確認したので続ける'});
    const request=mock.apply.mock.calls[0][1].request;
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    expect(screen.getByRole('button',{name:'本人に公開'})).toHaveProperty('disabled',true);
    fireEvent.click(screen.getByRole('button',{name:'一覧へ戻る'}));
    view.rerender(<PayrollRegisterPage />);
    expect((await screen.findByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    // Open the other contract using its existing exact navigation coordinate.
    go(payrollHref({...scope,row:rowKey(other),filter:periodKey(other),statement:undefined}));
    view.rerender(<PayrollRegisterPage />);
    expect(await screen.findByRole('button',{name:'給与を確定'})).toBeTruthy();
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    // Filtering to another staff hides the coordinate, returning restores it.
    go(payrollHref({...scope,staff:missing.staffId}));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.queryByLabelText('照会用ID')).toBeNull();
    go(payrollHref(locationForRow));
    view.rerender(<PayrollRegisterPage />);
    await screen.findByRole('button',{name:'本人に公開'});
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    expect(screen.getByRole('button',{name:'本人に公開'})).toHaveProperty('disabled',true);
    expect(mock.apply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button',{name:'結果を確認したので続ける'}));
    expect(screen.getByRole('button',{name:'本人に公開'})).toHaveProperty('disabled',false);
    expect(mock.apply).toHaveBeenCalledTimes(1);
  });

  it('preserves the unknown batch request and prevents a fresh selection until explicit resolution', async () => {
    go(payrollHref({...scope,status:'finalized'}));
    mock.register.mockResolvedValue(ok({enabled:true,rows:[row]}));
    mock.apply.mockRejectedValue(new Error('connection interrupted'));
    const view=render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('checkbox',{name:'一括公開に選択'}));
    fireEvent.click(await screen.findByRole('button',{name:'選択した1件を公開'}));
    const field=await screen.findByLabelText('照会用ID');
    const request=mock.apply.mock.calls[0][1].request;
    expect((field as HTMLInputElement).value).toBe(request);
    expect(screen.queryByRole('checkbox',{name:'一括公開に選択'})).toBeNull();
    fireEvent.click(await screen.findByTestId('payroll-open-detail'));
    view.rerender(<PayrollRegisterPage />);
    await screen.findByRole('button',{name:'本人に公開'});
    expect(screen.getByRole('button',{name:'本人に公開'})).toHaveProperty('disabled',true);
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    fireEvent.click(screen.getByRole('button',{name:'一覧へ戻る'}));
    view.rerender(<PayrollRegisterPage />);
    expect(screen.queryByRole('checkbox',{name:'一括公開に選択'})).toBeNull();
    expect((screen.getByLabelText('照会用ID') as HTMLInputElement).value).toBe(request);
    fireEvent.click(screen.getByRole('button',{name:'結果を確認したので続ける'}));
    expect(await screen.findByRole('checkbox',{name:'一括公開に選択'})).toBeTruthy();
    expect(mock.apply).toHaveBeenCalledTimes(1);
  });

  it('reports the batch result when releasing a statement removes it from the status filter', async () => {
    go(payrollHref({ ...scope, status: 'finalized' }));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [row] }))
      .mockResolvedValue(ok({ enabled: true, rows: [{ ...row, state: 'published' }] }));
    mock.apply.mockResolvedValue(ok({ status: 'recorded', id: recordId }));
    render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(await screen.findByRole('button', { name: '選択した1件を公開' }));
    expect(await screen.findByText(/合成職員.*本人に公開しました/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText(/対象を選び直し/)).toBeNull();
  });
});

describe('給与の一括選択と再読', () => {
  const revised = { ...row, statementId: recordId, revision: 2, confirmed: 2700, pin: 'b'.repeat(64) };
  const candidate: Row = { ...row, statementId: null, revision: null, confirmed: null, calculated: 2400, state: 'reviewed' };
  const reviewed = { ...target, state: 'reviewed', canPublish: false, history: [] };
  const refresh = () => fireEvent.click(screen.getByRole('button', { name: '給与一覧を更新' }));
  const submit = () => screen.queryByRole('button', { name: /^選択した/ });
  async function select(rowToCheck: Row, action: '公開' | '確定') {
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [rowToCheck] }));
    if (action === '確定') mock.target.mockResolvedValueOnce(ok(reviewed));
    render(<PayrollRegisterPage />);
    if (rowToCheck.state === 'pending') {
      fireEvent.click(await screen.findByRole('button', { name: '一括対象を確認' }));
    } else {
      fireEvent.click(await screen.findByRole('checkbox', { name: action === '確定' ? '一括確定に選択' : '一括公開に選択' }));
    }
    await screen.findByRole('button', { name: '選択した1件を' + action });
  }

  it.each([
    ['訂正後の別版', revised], ['同額の別版', { ...row, statementId: recordId }],
    ['版の変更', { ...row, revision: 2 }], ['根拠の欠落', { ...row, pin: null }],
    ['確定額の変更', { ...row, confirmed: 2700 }], ['公開済み', { ...row, state: 'published' }],
    ['権限の失効', { ...row, canManage: false }], ['対象の消失', null],
  ])('discards a checked release on %s even if the original row later returns', async (_, changed) => {
    await select(row, '公開');
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: changed ? [changed] : [] }))
      .mockResolvedValue(ok({ enabled: true, rows: [row] }));
    refresh();
    await screen.findByText(/必要な給与を選び直し/);
    expect(submit()).toBeNull();
    expect(screen.queryByText(/公開対象/)).toBeNull();
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
    refresh();
    await waitFor(() => expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false));
    expect(submit()).toBeNull();
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it.each([
    ['同額の別根拠', { ...candidate, pin: 'b'.repeat(64) }],
    ['確認待ちに戻る', { ...candidate, state: 'candidate' }],
    ['新しい計算額', { ...candidate, calculated: 2700 }],
  ])('discards a checked finalization on %s', async (_, changed) => {
    await select(candidate, '確定');
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [changed] }));
    refresh();
    await screen.findByText(/必要な給与を選び直し/);
    expect(screen.queryByText(/確定対象/)).toBeNull();
    expect(submit()).toBeNull();
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it('uses the individual read for a pending row but needs a matching pin across a new register snapshot', async () => {
    const pending: Row = { ...candidate, state: 'pending', pin: null, calculated: null };
    await select(pending, '確定');
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [{ ...pending }] }));
    refresh();
    await screen.findByText(/必要な給与を選び直し/);
    expect(submit()).toBeNull();
  });

  it('retains only an unchanged authorized row and clears its selection label on uncheck', async () => {
    const alternate = { ...row, contractId: other.contractId, statementId: recordId };
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [row, alternate] }))
      .mockResolvedValue(ok({ enabled: true, rows: [{ ...row, canManage: false }, { ...alternate }] }));
    mock.target.mockResolvedValueOnce(ok(target))
      .mockResolvedValueOnce(ok({ ...target, history: [{ ...target.history[0], id: recordId }] }));
    render(<PayrollRegisterPage />);
    const boxes = await screen.findAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    await screen.findByRole('button', { name: '選択した1件を公開' });
    fireEvent.click(boxes[1]);
    await screen.findByRole('button', { name: '選択した2件を公開' });
    refresh();
    await screen.findByText(/必要な給与を選び直し/);
    expect(submit()?.textContent).toBe('選択した1件を公開');
    expect(screen.getAllByText(/公開対象/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('checkbox', { checked: true }));
    expect(screen.queryByText(/公開対象/)).toBeNull();
    expect(submit()).toBeNull();
  });

  const viewerRow = { ...row, canManage: false, pin: null };
  const pay = { ...detail, lines: [{ kind: 'base-pay', label: '基本給', units: String(BigInt(2400) * yenScale),
    unit: 'hour', day: null, supplied: false, quantity: 7200, rate: '1200' }] };
  const viewerTarget = { ...target, detail: pay, canManage: false, canPublish: false, pin: null,
    history: [{ ...target.history[0], detail: pay }] };
  const version = () => screen.getByText('第1版の内訳').closest('details')!;
  const originalLink = () => screen.findByRole('link', { name: /2027-01-05 内勤/ });

  it('restores expanded lines, revision and visible work only after the same viewer target is verified', async () => {
    go(payrollHref(locationForRow));
    let finish!: () => void;
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [viewerRow] }));
    mock.target.mockResolvedValueOnce(ok(viewerTarget))
      .mockReturnValueOnce(new Promise(done => { finish = () => done(ok(viewerTarget)); }))
      .mockResolvedValue(ok(viewerTarget));
    render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByText('第1版の内訳'));
    for (const line of screen.getAllByText(/基本給.*2,400円/)) fireEvent.click(line);
    fireEvent.click(screen.getByRole('button', { name: '勤務原本を確認' }));
    await originalLink();
    const reload = screen.getByRole('button', { name: '給与一覧を更新' });
    reload.focus();
    refresh();
    await waitFor(() => expect(mock.target).toHaveBeenCalledTimes(2));
    const pane = within(screen.getByRole('region', { name: '合成職員の給与' }));
    expect(pane.queryByText(/2,400円|第1版の内訳/)).toBeNull();
    expect(pane.queryByRole('link')).toBeNull();
    expect(mock.work).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await screen.findByText('第1版の内訳');
    expect(version().open).toBe(true);
    for (const line of screen.getAllByText(/基本給.*2,400円/)) expect(line.closest('details')!.open).toBe(true);
    await originalLink();
    expect(mock.work).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(reload);
    fireEvent.click(screen.getByRole('button', { name: '勤務原本を閉じる' }));
    refresh();
    await waitFor(() => expect(mock.target).toHaveBeenCalledTimes(3));
    await screen.findByRole('button', { name: '勤務原本を確認' });
    expect(mock.work).toHaveBeenCalledTimes(2);
  });

  it('blocks repeated activation without taking focus back from the next control on a day return', async () => {
    go(payrollHref({ ...locationForRow, day: '2027-01-05' }));
    const data = ok({ enabled: true, rows: [viewerRow] });
    let finish!: () => void;
    mock.register.mockResolvedValueOnce(data).mockReturnValueOnce(new Promise(done => { finish = () => done(data); }));
    mock.target.mockResolvedValue(ok(viewerTarget));
    render(<PayrollRegisterPage />);
    const group = await screen.findByRole('group', { name: '2027-01-05の原本' });
    await waitFor(() => expect(document.activeElement).toBe(group));
    const reload = screen.getByRole('button', { name: '給与一覧を更新' });
    reload.focus();
    refresh();
    expect(reload.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(reload);
    refresh();
    expect(mock.register).toHaveBeenCalledTimes(2);
    const month = screen.getByLabelText('締め月');
    month.focus();
    await act(async () => finish());
    await waitFor(() => expect(mock.work).toHaveBeenCalledTimes(2));
    await originalLink();
    expect(document.activeElement).toBe(month);
  });

  it.each([
    ['lost work access', ok({ ...viewerTarget, canOpenWork: false }), /第1版の内訳/],
    ['replaced statement', ok({ ...viewerTarget, history: [{ ...viewerTarget.history[0], id: recordId }] }), /一覧と確定版/],
    ['failed read', { ok: false, error: { code: 'FORBIDDEN', message: '閲覧できません' } }, /閲覧できません/],
  ] as const)('drops viewer disclosures after %s, even if the previous permissions and version return', async (_, response, result) => {
    go(payrollHref({ ...locationForRow, day: '2027-01-05' }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [viewerRow] }));
    mock.target.mockResolvedValueOnce(ok(viewerTarget)).mockResolvedValueOnce(response).mockResolvedValue(ok(viewerTarget));
    render(<PayrollRegisterPage />);
    await originalLink();
    fireEvent.click(screen.getByText('第1版の内訳'));
    expect(version().open).toBe(true);
    refresh();
    await waitFor(() => expect(mock.target).toHaveBeenCalledTimes(2));
    await screen.findByText(result);
    expect(screen.queryByRole('button', { name: /勤務原本/ })).toBeNull();
    refresh();
    await waitFor(() => expect(mock.target).toHaveBeenCalledTimes(3));
    await screen.findByRole('button', { name: '勤務原本を確認' });
    expect(version().open).toBe(false);
    expect(mock.work).toHaveBeenCalledTimes(1);
  });

  it('updates the unpinned viewer’s total and lines, discarding a late read of the same amount', async () => {
    const viewer: Row = { ...candidate, state: 'candidate', canManage: false, canOpenWork: false, pin: null };
    const read = (gross: number, label: string) => ok({
      ...reviewed, state: 'candidate', canManage: false, canOpenWork: false, pin: undefined,
      detail: { ...detail, gross, lines: [{ kind: 'base', label, units: String(BigInt(gross) * yenScale),
        unit: 'hour', quantity: 7200, rate: null }] },
    });
    let finish!: () => void;
    go(payrollHref({ ...scope, row: rowKey(viewer) }));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [viewer] }))
      .mockResolvedValue(ok({ enabled: true, rows: [{ ...viewer, calculated: 2700 }] }));
    mock.target.mockResolvedValueOnce(read(2400, '旧内訳'))
      .mockReturnValueOnce(new Promise(done => { finish = () => done(read(2700, '途中の内訳')); }))
      .mockResolvedValue(read(2700, '新内訳'));
    render(<PayrollRegisterPage />);
    await screen.findByRole('heading', { name: /控除前の総支給額.*2,400円/ });
    expect(screen.getByText(/旧内訳.*2,400円/)).toBeTruthy();
    refresh();
    await within(screen.getByRole('table', { hidden: true })).findByText('2,700円');
    expect(screen.queryAllByText(/2,400円|旧内訳/)).toHaveLength(0);
    await waitFor(() => expect(mock.target).toHaveBeenCalledTimes(2));
    refresh();
    await screen.findByRole('heading', { name: /控除前の総支給額.*2,700円/ });
    await act(async () => finish());
    expect(screen.getByText(/新内訳.*2,700円/)).toBeTruthy();
    expect(screen.queryByText(/途中の内訳/)).toBeNull();
    expect(screen.queryByRole('button', { name: /計算結果を確認|給与を確定|本人に公開|CSV/ })).toBeNull();
    expect(mock.target).toHaveBeenCalledTimes(3);
    expect(mock.work).not.toHaveBeenCalled();
  });

  it('keeps unsaved inputs and avoids a redundant read when the manager’s evidence pin is unchanged', async () => {
    go(payrollHref({ ...scope, row: rowKey(candidate) }));
    mock.register.mockResolvedValue(ok({ enabled: true, rows: [candidate] }));
    mock.target.mockResolvedValue(ok({ ...reviewed, external: true, basisPin: 'c'.repeat(64) }));
    render(<PayrollRegisterPage />);
    const field = await screen.findByLabelText(/確認した根拠の参照番号/);
    fireEvent.change(field, { target: { value: '合成参照番号' } });
    refresh();
    await waitFor(() => expect(screen.getByRole('button', { name: '給与一覧を更新' }).getAttribute('aria-disabled')).toBe('false'));
    expect(screen.getByDisplayValue('合成参照番号')).toBe(field);
    expect(mock.register).toHaveBeenCalledTimes(2);
    expect(mock.target).toHaveBeenCalledTimes(1);
  });

  it('does not read a replacement statement when the register changes during a manual reload', async () => {
    go(payrollHref(locationForRow));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [row] }))
      .mockResolvedValue(ok({ enabled: true, rows: [revised] }));
    render(<PayrollRegisterPage />);
    await screen.findByRole('button', { name: '本人に公開' });
    refresh();
    await screen.findByText(/対象を選び直し/);
    expect(screen.queryByRole('button', { name: '本人に公開' })).toBeNull();
    expect(mock.target).toHaveBeenCalledTimes(1);
  });

  it('refreshes the open detail when a new calculation replaces the reviewed candidate on the same row', async () => {
    const pin = 'b'.repeat(64);
    go(payrollHref({ ...scope, row: rowKey(candidate) }));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [candidate] }))
      .mockResolvedValue(ok({ enabled: true, rows: [{ ...candidate, pin, state: 'candidate', calculated: 2700 }] }));
    mock.target.mockResolvedValueOnce(ok(reviewed))
      .mockResolvedValue(ok({ ...reviewed, pin, state: 'candidate', detail: { ...detail, gross: 2700 } }));
    render(<PayrollRegisterPage />);
    await screen.findByRole('button', { name: '給与を確定' });
    refresh();
    await screen.findByRole('heading', { name: /控除前の総支給額.*2,700円/ });
    expect(screen.queryByRole('button', { name: '給与を確定' })).toBeNull();
    expect(screen.getByRole('button', { name: '計算結果を確認' })).toBeTruthy();
    expect(mock.target).toHaveBeenCalledTimes(2);
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it('ignores a delayed target after the right to select was lost and restored', async () => {
    let finish!: () => void;
    mock.target.mockReturnValueOnce(new Promise(done => { finish = () => done(ok(target)); }));
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [row] }))
      .mockResolvedValueOnce(ok({ enabled: true, rows: [{ ...row, canManage: false }] }))
      .mockResolvedValue(ok({ enabled: true, rows: [{ ...row }] }));
    render(<PayrollRegisterPage />);
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
    fireEvent.focus(window);
    await screen.findByRole('checkbox');
    await act(async () => finish());
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
    expect(submit()).toBeNull();
  });

  it('does not send a stale adoption if the register changes during confirmation', async () => {
    let resolve!: (answer: boolean) => void;
    mock.confirm.mockReturnValueOnce(new Promise<boolean>(done => { resolve = done; }));
    await select(row, '公開');
    fireEvent.click(submit()!);
    mock.register.mockResolvedValueOnce(ok({ enabled: true, rows: [revised] }));
    fireEvent.focus(window);
    await screen.findByRole('cell', { name: '確定 2,700円' });
    await act(async () => resolve(true));
    expect(mock.apply).not.toHaveBeenCalled();
    expect(screen.queryByRole('checkbox', { checked: true })).toBeNull();
  });
});
