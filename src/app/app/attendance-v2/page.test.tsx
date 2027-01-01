// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceMenuScope, AttendanceLayout, AttendanceEntry } from '@/features/attendance/AttendanceNavigation';
import { MyAttendance } from './me/MyAttendance';
import { attendanceNavigation, destinations, home, listLocation } from '@/features/attendance/navigation';
import type { AttendanceAccess } from '@/features/attendance/settings';

const mock = vi.hoisted(() => ({
  org: 'first', user: 'member', path: '', search: '', get: vi.fn(), history: vi.fn(), replace: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: mock.org, role: 'member' }, userId: mock.user, loading: false }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mock.replace }), usePathname: () => mock.path,
  useSearchParams: () => new URLSearchParams(mock.search),
}));
vi.mock('@/app/actions/attendanceSettings', () => ({ getAttendanceAccess: mock.get }));
vi.mock('@/app/actions/attendanceClosures', () => ({ getOwnClosureHistory: mock.history }));
vi.mock('@/app/actions/attendanceWork', () => ({ readWork: async () => ({ ok: true, data: { staff: [], reviews: [], enabled: true } }) }));
vi.mock('@/app/actions/normalPayroll', () => ({ getMyPayrollStatements: vi.fn() }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));

const none: AttendanceAccess = {
  enabled: true, manualApproval: true, staffId: null, own: false, owner: false,
  attendance: false, internal_approve: false, payroll_read: false, payroll_manage: false,
  work_settings: false, payroll_settings: false, any_attendance: false, any_internal_approve: false,
  any_payroll_read: false, any_payroll_manage: false,
};
const employee = { ...none, own: true, staffId: 'subject' };
function allow(changes: Partial<AttendanceAccess> = {}) {
  return { ok: true, data: { ...employee, ...changes } };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.org = 'first';
  mock.user = 'member';
  mock.path = home;
  mock.search = '';
  mock.history.mockResolvedValue({ ok: true, data: { entries: [], before: null } });
});
afterEach(cleanup);

describe('attendance entry and tabs', () => {
  it.each([
    [{ attendance: true, payroll_manage: true }, destinations.work],
    [{ enabled: false, attendance: true, payroll_manage: true }, destinations.self],
    [{ any_internal_approve: true }, destinations.work],
    [{ any_payroll_read: true }, destinations.payroll],
    [{ any_payroll_manage: true }, destinations.payroll],
    [{}, destinations.self],
  ] as const)('opens the primary permitted work area for %j', async (grants, landing) => {
    mock.get.mockResolvedValue(allow(grants));
    render(<AttendanceMenuScope visible><AttendanceLayout><AttendanceEntry /></AttendanceLayout></AttendanceMenuScope>);
    await waitFor(() => expect(mock.replace).toHaveBeenCalledWith(landing));
    expect(mock.get).toHaveBeenCalledExactlyOnceWith('first');
  });

  it('does not load unlinked, foreign or unreadable subpages', async () => {
    mock.get.mockResolvedValue({ ok: true, data: none });
    mock.path = destinations.statements;
    const child = vi.fn(() => <div>private</div>);
    const Private = child;
    render(<AttendanceMenuScope visible><AttendanceLayout><Private /></AttendanceLayout></AttendanceMenuScope>);
    expect(await screen.findByText(/利用できません/)).toBeTruthy();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('offers personal work, closure history and published statements in the employee area', async () => {
    mock.get.mockResolvedValue(allow());
    mock.path = destinations.self;
    render(<AttendanceMenuScope visible><AttendanceLayout><MyAttendance /></AttendanceLayout></AttendanceMenuScope>);
    expect((await screen.findByRole('link', { name: '自分の勤務' })).getAttribute('href')).toBe(destinations.personal);
    expect(screen.getByRole('link', { name: '自分の給与明細' }).getAttribute('href')).toBe(destinations.statements);
    expect(await screen.findByText('表示できる締め履歴はありません。')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '給与管理' })).toBeNull();
    expect(screen.queryByRole('link', { name: '勤怠・給与設定' })).toBeNull();
  });

  it('reads closed and reopened months while stopped, and removes them after permission loss', async () => {
    mock.path = destinations.self;
    mock.get.mockResolvedValue(allow({ enabled: false }));
    mock.history.mockResolvedValueOnce({ ok: true, data: {
      entries: [{ month: '2026-10-01', reopened: false }], before: '2026-10-01',
    } }).mockResolvedValueOnce({ ok: true, data: {
      entries: [{ month: '2026-09-01', reopened: true }], before: null,
    } });
    render(<AttendanceMenuScope visible><AttendanceLayout><MyAttendance /></AttendanceLayout></AttendanceMenuScope>);
    await screen.findByText('締め記録あり');
    expect(mock.history).toHaveBeenCalledWith('first', null);
    expect(screen.getAllByRole('heading', { level: 2 })[0].textContent).toBe('自分の締め履歴');
    fireEvent.click(screen.getByRole('button', { name: '以前の締め履歴' }));
    await screen.findByText('締め解除済み');
    expect(mock.history).toHaveBeenCalledWith('first', '2026-10-01');
    expect(screen.queryByText('締め記録あり')).toBeNull();
    mock.get.mockResolvedValue({ ok: true, data: none });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(/利用できません/);
    expect(screen.queryByText('締め解除済み')).toBeNull();
  });

  it('discards an in-flight read immediately across A→B→A and session changes', async () => {
    mock.path = destinations.payroll;
    let release!: (value: ReturnType<typeof allow>) => void;
    mock.get.mockReturnValueOnce(new Promise(resolve => { release = resolve; })).mockResolvedValue(allow());
    const body = () => <AttendanceMenuScope visible><AttendanceLayout><div>private</div></AttendanceLayout></AttendanceMenuScope>;
    const view = render(body());
    await waitFor(() => expect(mock.get).toHaveBeenCalledWith('first'));
    mock.org = 'second';
    view.rerender(body());
    await waitFor(() => expect(mock.get).toHaveBeenCalledWith('second'));
    mock.org = 'first';
    mock.user = 'new';
    view.rerender(body());
    await screen.findByText(/利用できません/);
    await act(async () => { release(allow({ payroll_manage: true })); });
    expect(screen.queryByText('private')).toBeNull();
  });

  it('keeps the top-level personal menu reachable and forwards the same day to work', async () => {
    mock.get.mockResolvedValue(allow());
    const dates = '?start=2027-01-01&end=2027-02-01&day=2027-01-07&view=list';
    mock.path = destinations.personal;
    mock.search = dates + '&staff=ignored&q=discard';
    const body = () => <AttendanceMenuScope visible><AttendanceLayout><MyAttendance /></AttendanceLayout></AttendanceMenuScope>;
    const view = render(body());
    const top = (await screen.findByRole('link', { name: 'マイ勤怠' })).getAttribute('href');
    expect(top).toBe(destinations.self + dates);
    mock.path = destinations.self;
    mock.search = dates;
    view.rerender(body());
    expect((await screen.findByRole('link', { name: '自分の勤務' })).getAttribute('href')).toBe(destinations.personal + dates);
    expect(screen.getByRole('link', { name: '勤務予定を確認' }).getAttribute('href')).toBe('/app/shifts/my?month=2027-01');
  });

  it('retains an unsent personal correction after an unrelated payroll grant and clears it on revocation', async () => {
    mock.path = destinations.personal;
    mock.get.mockResolvedValueOnce(allow()).mockResolvedValueOnce(allow({ payroll_read: true }))
      .mockResolvedValueOnce(allow({ own: false, payroll_read: true }));
    render(<AttendanceMenuScope visible><AttendanceLayout><input aria-label="訂正理由" /></AttendanceLayout></AttendanceMenuScope>);
    const input = await screen.findByLabelText('訂正理由') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '合成入力' } });
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByRole('link', { name: '給与管理' });
    expect(screen.getByLabelText('訂正理由')).toBe(input);
    expect(input.value).toBe('合成入力');
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(/利用できません/);
    expect(screen.queryByLabelText('訂正理由')).toBeNull();
  });

  it('removes the old role and protected content on return after revocation', async () => {
    mock.get.mockResolvedValueOnce(allow({ payroll_manage: true })).mockResolvedValue(allow());
    mock.path = destinations.payroll;
    render(<AttendanceMenuScope visible><AttendanceLayout><div>private</div></AttendanceLayout></AttendanceMenuScope>);
    await screen.findByText('private');
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(/利用できません/);
    expect(screen.queryByText('private')).toBeNull();
    expect(screen.queryByRole('link', { name: '給与管理' })).toBeNull();
  });

  it('keeps the recipient path and landing independent of ordinary menus', async () => {
    const allowed = { ...none, publishedTotal: true };
    const navigation = attendanceNavigation(allowed);
    expect(navigation.tabs).toEqual([]);
    expect(navigation.paths.has(destinations.released)).toBe(true);
    expect(navigation.landing).toBe(destinations.released);
    expect(attendanceNavigation({ ...none, owner: true }).paths.has(destinations.released)).toBe(false);
    mock.path = destinations.released;
    mock.get.mockResolvedValueOnce({ ok: true, data: allowed }).mockResolvedValue(allow());
    render(<AttendanceMenuScope visible><AttendanceLayout><p>限定照会</p></AttendanceLayout></AttendanceMenuScope>);
    await screen.findByText('限定照会');
    expect(screen.queryByRole('link', { name: /集計/ })).toBeNull();
    fireEvent(document, new Event('visibilitychange'));
    await screen.findByText(/利用できません/);
    expect(screen.queryByText('限定照会')).toBeNull();
  });

  it('retains only personal dates and presentation when returning to my attendance', () => {
    const params = new URLSearchParams('start=2027-01-01&end=2027-02-01&day=2027-01-07&view=list&staff=39910000-8812-4bef-b000-0123456789ab&payrollMonth=2026-12&filter=name');
    expect(listLocation(destinations.personal, params)).toBe(destinations.personal+'?start=2027-01-01&end=2027-02-01&day=2027-01-07&view=list');
  });

  it('keeps only one known management status without copying it to a personal day', () => {
    for (const status of ['attention', 'pending', 'ready']) {
      const params = new URLSearchParams({ workStatus: status, search: 'discard' });
      expect(listLocation(destinations.work, params)).toBe(destinations.work + '?workStatus=' + status);
      expect(listLocation(destinations.self, params)).toBe(destinations.self);
      params.append('workStatus', status);
      expect(listLocation(destinations.work, params)).toBe(destinations.work);
    }
    expect(listLocation(destinations.work, new URLSearchParams('workStatus=unknown'))).toBe(destinations.work);
  });

  it('never grants office settings to someone with read access', () => {
    const read = attendanceNavigation({ ...employee, any_payroll_read: true });
    expect(read.paths.has(destinations.payroll)).toBe(true);
    expect(read.paths.has(destinations.settings)).toBe(false);
    expect(read.paths.has(destinations.recalculation)).toBe(false);
    expect(attendanceNavigation(none).landing).toBeNull();
  });

  it('keeps list filters within known paths and never forwards private input or external URLs', () => {
    const input = new URLSearchParams('month=2026-12&note=private&return=//invalid&staff=../path');
    const base = destinations.payroll + '?payrollMonth=2026-12&payrollStaff=all&payrollPage=';
    expect(listLocation(destinations.payroll, input)).toBe(base + '1&month=2026-12');
    expect(listLocation('/wrong', input)).toBeNull();
    const filters = 'payrollMonth=2026-12&payrollPeriod=2026-11-16_2026-12-16&payrollStaff=all&payrollPage=3';
    const payroll = new URLSearchParams(filters);
    const original = base + '3&payrollPeriod=2026-11-16_2026-12-16&month=2026-12';
    expect(listLocation(destinations.payroll, payroll)).toBe(original);
    expect(listLocation(destinations.work, payroll)).toBe(destinations.work);
    payroll.set('payrollStaff', 'untrusted-name');
    payroll.set('payrollPeriod', 'missing');
    payroll.set('payrollPage', '0');
    expect(listLocation(destinations.payroll, payroll)).toBe(base + '1&payrollPeriod=missing&month=2026-12');

    const staff = '39910000-8812-4bef-b000-0123456789ab';
    const details = new URLSearchParams(filters + '&staff=' + staff + '&start=2026-11-16&page=2&day=2026-11-31&group=name');
    const work = new URL(listLocation(destinations.work, details)!, 'https://example.invalid');
    expect(work.searchParams.get('page')).toBe('2');
    expect(work.searchParams.get('staff')).toBe(staff);
    expect(work.searchParams.has('group') || work.searchParams.has('day')).toBe(false);
    expect(listLocation(destinations.payroll, work.searchParams)).toBe(original);
    details.set('payrollPeriod', '2026-11-31_2026-12-16');
    expect(listLocation(destinations.work, details)).not.toContain('payrollPeriod');
  });
});
