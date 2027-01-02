// @vitest-environment jsdom
import { cleanup, render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Row, Target } from '@/features/attendance/payroll/schema';
import { payrollLocation } from '@/features/attendance/payroll/location';
import { payrollResolution, rowKey } from '@/features/attendance/payroll/presentation';
import { yenScale } from '@/features/attendance/payroll/money';
import { PayrollTarget } from './PayrollTarget';

const mock = vi.hoisted(() => ({
  role: 'owner', paths: new Set<string>(), target: vi.fn(), apply: vi.fn(),
  materials: vi.fn(), download: vi.fn(), work: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: 'fixture-office', role: mock.role } }),
}));
vi.mock('@/features/attendance/AttendanceNavigation', () => ({
  useAttendanceMenu: () => ({ paths: mock.paths }),
}));
vi.mock('@/app/actions/normalPayroll', () => ({
  getPayrollTarget: mock.target, applyPayrollOperation: mock.apply,
  savePayrollMaterials: mock.materials, downloadPayrollStatement: mock.download,
}));
vi.mock('@/app/actions/attendanceWork', () => ({ readWork: mock.work }));

const staffId = '40000000-0000-4000-8000-000000000001';
const contractId = '40000000-0000-4000-8000-000000000002';
const statementId = '40000000-0000-4000-8000-000000000003';
const recordId = '40000000-0000-4000-8000-000000000004';
const period = { staffId, contractId, periodStart: '2026-12-16', periodEnd: '2027-01-16' };
const pin = 'a'.repeat(64);
const detail = {
  gross: 2400, worked: 7200, daily: 0, weekly: 0, over60: 0, leave: 0, seal: 1,
  calculation: 'ordinary' as const,
  lines: [{ kind: 'base-pay' as const, label: '基本給', day: null, quantity: 7200,
    unit: 'hour' as const, rate: '1200', supplied: false, units: String(BigInt(2400) * yenScale) }],
  start: '2026-12-17', end: '2027-01-16', rounding: 'none' as const,
};
const row: Row = { ...period, name: '合成職員', groupName: null, state: 'candidate',
  reason: null, calculated: 2400, canManage: true, canOpenWork: true, pin };
const base: Target = { state: 'candidate', reason: null, history: [], detail, pin,
  canManage: true, canPublish: false, canOpenWork: true, actualStart: detail.start,
  actualEnd: detail.end };
const ok = (data: unknown) => ({ ok: true, data });

function renderTarget(target: Target, listed: Row = row) {
  mock.target.mockResolvedValue(ok(target));
  const scope = { month: '2027-01', staff: 'all', filter: 'all', page: 2,
    status: 'candidate' as const, row: rowKey(listed), statement: listed.statementId ?? undefined };
  const onChanged = vi.fn().mockResolvedValue(undefined);
  render(<PayrollTarget org="fixture-office" row={listed} label={listed.name} contractLabel="契約 00000002"
    scope={scope} locked={false} setBusy={vi.fn()} close={vi.fn()} onChanged={onChanged} />);
  return { scope, onChanged };
}
const contained = (element: HTMLElement) => element.classList.contains('MuiButton-contained');
const href = (element: HTMLElement) => new URL(element.getAttribute('href')!, location.origin);

beforeEach(() => {
  vi.resetAllMocks();
  mock.role = 'owner';
  mock.paths = new Set();
});
afterEach(cleanup);

describe('the next action in an authorized payroll detail', () => {
  it('keeps the current amount, necessary totals and review as one task, before auxiliary navigation', async () => {
    renderTarget(base);
    const action = await screen.findByRole('button', { name: '計算結果を確認' });
    const amount = screen.getByRole('heading', { name: '控除前の総支給額　2,400円' });
    const terms = screen.getByRole('link', { name: '給与条件' });
    expect(amount.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(action.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/基本給\s+2,400円/)).toBeTruthy();
    expect(contained(action)).toBe(true);
    expect(contained(terms)).toBe(false);
    expect(screen.queryByRole('button', { name: '給与を確定' })).toBeNull();
    expect(mock.work).not.toHaveBeenCalled();
    mock.apply.mockResolvedValue(ok({ status: 'recorded', id: recordId }));
    fireEvent.click(action);
    await waitFor(() => expect(mock.apply).toHaveBeenCalledExactlyOnceWith('fixture-office', {
      ...period, stage: 'review', statementId: null, pin, request: expect.any(String),
    }));
  });

  it('moves the verified actual work period to closing without losing the exact payroll list', async () => {
    const { scope } = renderTarget({ ...base, state: 'held', reason: 'unsealed', detail: null });
    const remedy = await screen.findByRole('link', { name: '勤怠・締めを確認' });
    expect(contained(remedy)).toBe(true);
    expect(href(remedy).pathname).toBe('/app/attendance-v2/work');
    expect(href(remedy).searchParams.get('staff')).toBe(staffId);
    expect(href(remedy).searchParams.get('start')).toBe(detail.start);
    expect(href(remedy).searchParams.get('end')).toBe(detail.end);
    expect(payrollLocation(href(remedy).searchParams)).toEqual(scope);
    expect(screen.queryByRole('button', { name: '給与を確定' })).toBeNull();
    expect(mock.work).not.toHaveBeenCalled();
  });

  it('gives the rule editor the dependency date only for someone who can configure it', async () => {
    mock.role = 'member';
    mock.paths.add('/app/attendance-v2/settings/work');
    const { scope } = renderTarget({ ...base, state: 'held', reason: 'attendance',
      dependency: 'rules', checkDate: '2026-12-13', detail: null });
    const remedy = await screen.findByRole('link', { name: '勤務規則を確認' });
    expect(href(remedy).searchParams.get('ruleDate')).toBe('2026-12-13');
    expect(href(remedy).searchParams.get('settingsPane')).toBe('rules');
    expect(payrollLocation(href(remedy).searchParams)).toEqual(scope);
    expect(contained(remedy)).toBe(true);
    expect(screen.getByRole('link', { name: '勤怠・締めを確認' }).classList.contains('MuiButton-text')).toBe(true);
  });

  it.each([['owner', true], ['member', false]] as const)('points %s to an employer resolution without extending permissions', async (role, editable) => {
    mock.role = role;
    const { scope } = renderTarget({ ...base, state: 'held', reason: 'employer', detail: null });
    await screen.findByText(/雇用主または所属が未確認/);
    if (editable) {
      const remedy = screen.getByRole('link', { name: '雇用主を確認' });
      expect(href(remedy).searchParams.get('settingsPane')).toBe('office');
      expect(payrollLocation(href(remedy).searchParams)).toEqual(scope);
      expect(contained(remedy)).toBe(true);
    } else {
      expect(screen.queryByRole('link', { name: '雇用主を確認' })).toBeNull();
      expect(screen.getByText('事業所オーナーに確認してください。')).toBeTruthy();
    }
  });

  it('opens the existing owner-only employment settings with the selected staff and payroll context', async () => {
    const { scope } = renderTarget({ ...base, state: 'held', reason: 'outside', detail: null });
    const remedy = await screen.findByRole('link', { name: '職員の所属・在籍を確認' });
    expect(href(remedy).pathname).toBe('/app/staff/attendance');
    expect(href(remedy).searchParams.get('staff')).toBe(staffId);
    expect(payrollLocation(href(remedy).searchParams)).toEqual(scope);
  });

  it('leaves the future payroll period to the due date instead of offering a mutation', async () => {
    renderTarget({ ...base, state: 'held', reason: 'future', detail: null });
    await screen.findByText('締め日前');
    expect(screen.getByText('締日の翌日から給与を確定できます。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /計算結果を確認|給与を確定|本人に公開/ })).toBeNull();
    expect(screen.getByRole('link', { name: '再計算・処理状況' }).classList.contains('MuiButton-text')).toBe(true);
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it('gives a needed materials form prominence and preserves the exact save basis', async () => {
    const basisPin = 'b'.repeat(64);
    renderTarget({ ...base, state: 'held', reason: 'materials', detail: null, basisPin,
      requests: [{ key: '2026-12-16/0', label: '交通費', unit: 'actual', from: '2026-12-16' }] });
    const action = await screen.findByRole('button', { name: '根拠を保存して計算' });
    expect(contained(action)).toBe(true);
    expect(screen.getByText('期間ごとの算定根拠').closest('details')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: /交通費（円）/ }), { target: { value: '200' } });
    fireEvent.change(screen.getByRole('textbox', { name: /確認した根拠の参照番号/ }), { target: { value: '架空証憑' } });
    mock.materials.mockResolvedValue(ok({ status: 'recorded', id: recordId }));
    fireEvent.click(action);
    await waitFor(() => expect(mock.materials).toHaveBeenCalledExactlyOnceWith('fixture-office', {
      ...period, basis: basisPin, previous: null, request: expect.any(String),
      facts: { reference: '架空証憑', quantities: { '2026-12-16/0': 200 }, grossYen: null, workedSeconds: null },
    }));
    expect(mock.apply).not.toHaveBeenCalled();
  });

  it('offers publication separately from CSV and retains the confirmed revision and prior disclosures', async () => {
    const history = [{ id: statementId, recordId, revision: 1, at: '2027-01-17T00:00:00Z',
      publishedAt: null, issueId: null, issuedAt: null, detail, difference: null }];
    const listed: Row = { ...row, state: 'finalized', statementId, revision: 1, confirmed: detail.gross };
    renderTarget({ ...base, state: 'finalized', history, canPublish: true }, listed);
    const publish = await screen.findByRole('button', { name: '本人に公開' });
    const csv = screen.getByRole('button', { name: '確定CSVを取得' });
    expect(contained(publish)).toBe(true);
    expect(contained(csv)).toBe(false);
    expect(publish.compareDocumentPosition(csv) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId('salary-version-1')).getByText(/非公開/)).toBeTruthy();
    expect(screen.getByText('第1版の内訳').closest('details')?.open).toBe(false);
    expect(screen.queryByRole('button', { name: '給与を確定' })).toBeNull();
  });

  it('does not expose a management remedy or query originals to someone with payroll read-only access', async () => {
    mock.role = 'member';
    renderTarget({ ...base, state: 'held', reason: 'premium', detail: null, canManage: false, canOpenWork: false },
      { ...row, canManage: false, canOpenWork: false });
    await screen.findByText('給与条件を編集できる担当者に確認してください。');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: /原本|給与を確定|本人に公開|CSV/ })).toBeNull();
    expect(mock.work).not.toHaveBeenCalled();
  });

  it('never guesses a resolution for an unknown reason', async () => {
    expect(payrollResolution('__proto__')).toBe('unknown');
    renderTarget({ ...base, state: 'held', reason: 'unrecognized-cause', detail: null });
    await screen.findByText('計算の根拠と処理状況を確認してください。');
    expect(screen.getAllByRole('link').every(a => !contained(a))).toBe(true);
  });
});
