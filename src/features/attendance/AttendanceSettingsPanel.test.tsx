// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AttendanceSettingsPanel } from './AttendanceSettingsPanel';
import StaffAttendance from '@/app/app/staff/attendance/page';
import { payrollHref, payrollLocation, payrollReturnQuery } from './payroll/location';

const state = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), role: 'owner' }));
vi.mock('@/app/actions/attendanceSettings', () => ({ getAttendanceSettings: state.read, saveAttendanceSetting: state.save }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: 'office', role: state.role } }) }));

const staff = '60000000-0000-4000-8000-000000000001';
const member = '60000000-0000-4000-8000-000000000002';
const period = { startsOn: '2026-01-01', endsBefore: '2027-01-01', employmentId: 'employment',
  version: 4, excluded: false, payrollExcluded: false, groupId: null, needsConfirmation: false, formerBinding: true };
const snapshot = {
  office: { enabled: true, manualApproval: true, employerConfirmed: true, version: 1 }, groups: [],
  staff: [{ id: staff, name: '合成職員', memberId: member, archived: true, bindingVersion: 2, periods: [period] }],
  members: [{ id: member, name: '本人', owner: false, available: false, version: 5, permissions: [] }],
};
beforeEach(() => {
  vi.resetAllMocks();
  state.role = 'owner';
  state.read.mockResolvedValue({ ok: true, data: snapshot });
  state.save.mockResolvedValue({ ok: true, data: snapshot });
});
afterEach(cleanup);

it('keeps last day inclusive in the editor and saves the exclusive end without changing the membership', async () => {
  render(<AttendanceSettingsPanel organizationId="office" section="staff" initialStaff={staff} embedded />);
  const last = await screen.findByLabelText<HTMLInputElement>('退職日（最終在籍日）');
  expect(last.value).toBe('2026-12-31');
  expect(screen.getByText(/受取人は変更されません/)).toBeTruthy();
  expect(screen.getByText('事業所での利用')).toBeTruthy();
  expect(screen.getByText('利用不可')).toBeTruthy();
  expect(screen.getByText('シフト・提供記録の担当候補')).toBeTruthy();
  expect(screen.getByText('非表示')).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: '職員' })).toBeNull();
  fireEvent.change(last, { target: { value: '2026-11-30' } });
  fireEvent.click(screen.getByRole('button', { name: '職員の設定を保存' }));
  await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith('office', {
    kind: 'staff', id: staff, version: 4, bindingVersion: 2, startsOn: '2026-01-01', endsBefore: '2026-12-01',
    groupId: null, payrollExcluded: false, excluded: false, confirmBinding: false, rehire: false,
  }));
});

it('opens only the matching membership, maintaining revoked grants on a disabled account', async () => {
  const view = render(<AttendanceSettingsPanel organizationId="office" section="member" initialMember={member} />);
  const save = await screen.findByRole<HTMLButtonElement>('button', { name: '権限を保存' });
  expect(save.disabled).toBe(true);
  view.rerender(<AttendanceSettingsPanel organizationId="office" section="member" initialMember="revoked" />);
  expect(screen.getByRole('alert').textContent).toContain('対象のアカウント');
  expect(screen.queryByRole('button', { name: '権限を保存' })).toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('restores the fixed work day only after matching the authorized staff ID', async () => {
  const query = { staff, fromWork: 'work', day: '2026-12-31', returnTo: 'https://example.invalid' };
  const view = render(await StaffAttendance({ searchParams: Promise.resolve(query) }));
  const back = await screen.findByRole('link', { name: '勤務実績に戻る' });
  expect(back.getAttribute('href')).toBe('/app/attendance-v2/work?day=2026-12-31&staff=' + staff);
  view.rerender(await StaffAttendance({ searchParams: Promise.resolve({ ...query, staff: member }) }));
  expect(screen.queryByRole('link', { name: '勤務実績に戻る' })).toBeNull();
  expect(screen.queryByRole('button', { name: '職員の設定を保存' })).toBeNull();
});

it('restores only a valid selected payroll record after authorized employment lookup', async () => {
  const payroll = { month: '2027-01', staff: 'all', filter: '2026-12-16_2027-01-16', page: 2,
    status: 'candidate' as const, row: staff + '/' + member + '/2026-12-16/2027-01-16',
    statement: '60000000-0000-4000-8000-000000000003' };
  const query = { staff, ...Object.fromEntries(new URLSearchParams(payrollReturnQuery(payroll))),
    returnTo: 'https://example.invalid' };
  const view = render(await StaffAttendance({ searchParams: Promise.resolve(query) }));
  const back = await screen.findByRole('link', { name: '給与管理に戻る' });
  expect(back.getAttribute('href')).toBe(payrollHref(payroll));
  expect(payrollLocation(new URL(back.getAttribute('href')!, location.origin).searchParams)).toEqual(payroll);
  view.rerender(await StaffAttendance({ searchParams: Promise.resolve({ ...query, staff: member }) }));
  expect(screen.queryByRole('link', { name: '給与管理に戻る' })).toBeNull();
  view.rerender(await StaffAttendance({ searchParams: Promise.resolve({ ...query, payrollRow: [payroll.row, payroll.row] }) }));
  expect(screen.queryByRole('link', { name: '給与管理に戻る' })).toBeNull();
  state.role = 'member';
  view.rerender(await StaffAttendance({ searchParams: Promise.resolve(query) }));
  expect(screen.queryByRole('link', { name: '給与管理に戻る' })).toBeNull();
});

it('does not request owner-only settings through an unauthorized direct URL', async () => {
  state.role = 'member';
  render(await StaffAttendance({ searchParams: Promise.resolve({ staff }) }));
  expect(screen.getByRole('alert').textContent).toContain('オーナー');
  expect(state.read).not.toHaveBeenCalled();
});

it('shows employer confirmation separately and does not save before the existing explicit operation', async () => {
  const previous = {...snapshot, office:{...snapshot.office,employerConfirmed:false}};
  state.read.mockResolvedValue({ok:true,data:previous});
  render(<AttendanceSettingsPanel organizationId="office" section="office"/>);
  expect(await screen.findByText('事業所の単独雇用主は未確認')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch',{name:'この事業所を単独の雇用主として給与を計算する'}));
  expect(state.save).not.toHaveBeenCalled();
  expect(screen.getByText(/変更は未保存/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'運用設定を保存'}));
  await waitFor(()=>expect(state.save).toHaveBeenCalledExactlyOnceWith('office',{
    kind:'office',...snapshot.office,
  }));
  expect(await screen.findByText('単独の雇用主として確認済み')).toBeTruthy();
});
