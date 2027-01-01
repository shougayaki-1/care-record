// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { payrollHref, payrollLocation, periodKey } from '@/features/attendance/payroll/location';
import { rowKey } from '@/features/attendance/payroll/presentation';
import type { Row } from '@/features/attendance/payroll/schema';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { PayrollRegisterPage } from './PayrollRegisterPage';

const mock = vi.hoisted(() => ({
  org: 'one', role: 'owner', register: vi.fn(), target: vi.fn(), work: vi.fn(), apply: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({
    currentOrg: { id: mock.org, role: mock.role }, userId: 'viewer', status: 'ready',
  }),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn().mockResolvedValue(true) }));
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
  ...period, statementId, state: 'finalized', confirmed: 2400, canManage: true, canOpenWork: true,
  name: '合成職員', groupName: null, reason: null,
};
const other: Row = { ...row, contractId: '40000000-0000-4000-8000-000000000005', statementId: null,
  state: 'reviewed', calculated: 0, confirmed: null };
const missing: Row = {
  staffId: '40000000-0000-4000-8000-000000000006', name: '条件なし', state: 'held', reason: 'terms',
  canManage: true, canOpenWork: false, groupName: null,
};
const scope = { month: '2027-01', staff: 'all', filter: 'all', page: 0 };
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
  mock.register.mockResolvedValue(ok({ enabled: true, rows: [other, row, missing] }));
  mock.target.mockResolvedValue(ok(target));
  mock.work.mockResolvedValue(ok({ staff: [{ id: staffId, days: [
    { workDate: '2027-01-05', workedSeconds: 7200, sources: [original, { ...original, recordId: null }] },
  ] }] }));
  go(payrollHref(scope));
});
afterEach(cleanup);

describe('給与台帳と勤務原本', () => {
  it('keeps missing conditions, an actual zero, and a finalized amount distinct', async () => {
    render(<PayrollRegisterPage />);
    const link = await screen.findByRole('link', { name: '給与条件を設定' });
    expect(parse(link).pathname).toBe('/app/attendance-v2/settings/payroll');
    expect(parse(link).searchParams.get('staff')).toBe(missing.staffId);
    expect(payrollLocation(parse(link).searchParams)).toEqual({ ...scope, row: rowKey(missing) });
    expect(screen.getByText('計算 0円')).toBeTruthy();
    expect(screen.getByText('確定 2,400円')).toBeTruthy();
    expect(within(screen.getByRole('table')).getByText('給与条件未設定')).toBeTruthy();
    expect(mock.target).not.toHaveBeenCalled();
    expect(mock.work).not.toHaveBeenCalled();
  });

  it('restores the status filter independently of the staff and period filters', async () => {
    go(payrollHref({ ...scope, status: 'missing' }));
    render(<PayrollRegisterPage />);
    const link = await screen.findByRole('link', { name: '給与条件を設定' });
    expect(payrollLocation(parse(link).searchParams)).toEqual({ ...scope, row: rowKey(missing), status: 'missing' });
    expect(screen.queryByText('確定 2,400円')).toBeNull();
    expect(mock.target).not.toHaveBeenCalled();
  });

  it('opens only the selected contract and reads actual dates once on explicit expansion, then returns to the same day', async () => {
    go(payrollHref({ ...scope, filter: periodKey(row) }));
    const view = render(<PayrollRegisterPage />);
    const open = await screen.findAllByRole('button', { name: '計算・履歴' });
    fireEvent.click(open[1]);
    view.rerender(<PayrollRegisterPage />);
    const button = await screen.findByRole('button', { name: '勤務原本を確認' });
    expect(mock.target).toHaveBeenCalledExactlyOnceWith('one', period);
    const pane = within(screen.getByRole('region', { name: '合成職員の給与' }));
    expect(pane.getByText('契約 00000002')).toBeTruthy();
    expect(pane.queryByText('契約 00000005')).toBeNull();
    expect(mock.work).not.toHaveBeenCalled();
    const terms = parse(screen.getByRole('link', { name: '給与条件を確認' }));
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
    expect(document.activeElement).toBe(group);
    expect(mock.target).toHaveBeenLastCalledWith('one', period);
    fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
    returned.rerender(<PayrollRegisterPage />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole('button', { name: '計算・履歴' })[1]));
  });

  it.each([['missing row', [other]], ['changed revision', [other, { ...row, statementId: recordId }]]])(
    'does not substitute another contract or version on return (%s)', async (_, rows) => {
      go(payrollHref(locationForRow));
      mock.register.mockResolvedValue(ok({ enabled: true, rows }));
      render(<PayrollRegisterPage />);
      expect(await screen.findByText(/対象を選び直し/)).toBeTruthy();
      expect(mock.target).not.toHaveBeenCalled();
      expect(mock.work).not.toHaveBeenCalled();
    },
  );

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
    const before = { ...row, state: 'reviewed', statementId: undefined, confirmed: null, calculated: 2400 };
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
