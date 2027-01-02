// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { destinations } from '@/features/attendance/navigation';
import type { WorkDay, WorkStaff } from '@/features/attendance/work/contract';
import { MyAttendance } from './MyAttendance';

const mock = vi.hoisted(() => ({
  org: 'org', staffId: 'self', read: vi.fn(), write: vi.fn(), payroll: vi.fn(), history: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: mock.org, role: 'member' }, userId: 'actor', loading: false, status: 'ready' }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/features/attendance/AttendanceNavigation', () => ({
  useAttendancePermission: () => ({ staffId: mock.staffId, own: true, enabled: true }),
}));
vi.mock('@/app/actions/attendanceWork', () => ({ readWork: mock.read, saveWork: mock.write }));
vi.mock('@/app/actions/normalPayroll', () => ({ getMyPayrollStatements: mock.payroll }));
vi.mock('@/app/actions/attendanceClosures', () => ({ getOwnClosureHistory: mock.history }));

const period = { start: '2027-01-01', end: '2027-02-01' };
const sourceId = '28800000-0000-4000-8000-000000000021';
const days = Array.from({ length: 31 }, (_, index): WorkDay => ({
  workDate: '2027-01-' + String(index + 1).padStart(2, '0'),
  status: index === 0 ? 'excluded' : index === 4 ? 'held' : 'ready',
  reason: index === 0 ? 'outside' : index === 4 ? 'pending' : null,
  workedSeconds: index === 0 ? null : index === 4 ? 18000 : index === 6 ? 25200 : 0,
  plans: [4, 6].includes(index) ? [[32400, 61200]] : [],
  nonwork: ![0, 4, 6, 19].includes(index), fullLeave: index === 19, pin: 'a'.repeat(64),
  pending: [], history: [], lots: [], intervals: [],
  sources: index === 6 ? [{ kind: 'internal', state: 'approved', start: 54000, end: 61200, origin: '2027-01-07',
    continued: false, continues: false, revision: '1', breaks: 0, recordId: sourceId, clientId: null, claim: null }] : [],
}));
const person: WorkStaff = { id: 'self', mine: true, name: '合成職員', group: null, days, from: null, until: null,
  manage: false, review: false, period: null, limits: [], punch: null };
function result(staff: WorkStaff[] = [person]) {
  return { ok: true, data: { staff, count: staff.length, enabled: true, manualApproval: true, reviews: [], groups: [] } };
}
const show = (path: string) => window.history.replaceState(null, '', path);
const dateButton = (day: string) => screen.getByRole('button', { name: new RegExp('^勤務日 ' + day + ' ') });

beforeEach(() => {
  vi.resetAllMocks();
  mock.org = 'org';
  mock.staffId = 'self';
  mock.read.mockResolvedValue(result());
  mock.history.mockResolvedValue({ ok: true, data: { entries: [], before: null } });
  mock.payroll.mockResolvedValue({ ok: true, data: [] });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T15:15:00Z'));
  show(destinations.self);
});
afterEach(() => { cleanup(); vi.useRealTimers(); show('/'); });

it('opens the JST month with one personal read and keeps the same date through details and list mode', async () => {
  show(destinations.self + '?staff=' + sourceId + '&page=4&group=' + sourceId + '&private=discard');
  const page = render(<MyAttendance />);
  await screen.findByText('2027年1月の勤務');
  expect(mock.read).toHaveBeenCalledExactlyOnceWith('org', { ...period, employee: true, selected: '', group: '', page: 0, filter: '' });
  expect(mock.payroll).not.toHaveBeenCalled();
  expect(dateButton('2027-01-01').hasAttribute('disabled')).toBe(true);
  const metrics = screen.getByText('確認済み実働（一部）').closest('dl')!;
  expect(metrics.textContent).toContain('7時間');
  expect(metrics.textContent).toContain('実働のある暦日2日');
  expect(metrics.textContent).toContain('要確認1日');
  fireEvent.click(dateButton('2027-01-07'));
  const detail = await screen.findByRole('region', { name: /01\/07.*内訳/ });
  expect(detail.textContent).toContain('09:00〜17:00');
  expect(detail.textContent).toContain('7時間');
  expect(detail.textContent).toMatch(/内勤.*承認済み/u);
  const source = within(detail).getByRole('link', { name: /原本/ });
  expect(source.getAttribute('href')).toContain('#internal-' + sourceId);
  fireEvent.click(screen.getByRole('button', { name: '日別の内訳を閉じる' }));
  expect(document.activeElement).toBe(dateButton('2027-01-07'));
  fireEvent.click(screen.getByRole('button', { name: '一覧' }));
  expect(dateButton('2027-01-07').getAttribute('aria-pressed')).toBe('true');
  expect(dateButton('2027-01-20').getAttribute('aria-label')).toContain('休暇');
  fireEvent.click(dateButton('2027-01-07'));
  fireEvent(window, new Event('resize'));
  page.rerender(<MyAttendance />);
  const payLink = screen.getByRole('link', { name: '自分の給与明細' }).getAttribute('href')!;
  expect(payLink).toBe(destinations.statements + '?day=2027-01-07&view=list&month=2027-01');
  expect(mock.read).toHaveBeenCalledTimes(1);
  expect(mock.write).not.toHaveBeenCalled();
  show(payLink);
  page.rerender(<MyAttendance />);
  await screen.findByText('公開された給与明細はありません');
  expect(mock.payroll).toHaveBeenCalledExactlyOnceWith('org', '2027-01');
  expect(screen.getByRole('link', { name: '自分の勤務' }).getAttribute('href')).toBe(
    destinations.personal + '?day=2027-01-07&view=list&statementMonth=2027-01');
  expect(screen.queryByRole('button', { name: /公開する|給与を確定|CSV/ })).toBeNull();
});

it('replaces the old day when the router propagates a date to the full personal area', async () => {
  show(destinations.personal + '?day=2027-01-06');
  const page = render(<MyAttendance />);
  await screen.findByRole('region', { name: /01\/06.*内訳/ });
  act(() => {
    fireEvent.click(dateButton('2027-01-07'));
    page.rerender(<MyAttendance />);
  });
  await screen.findByRole('region', { name: /01\/07.*内訳/ });
  expect(screen.queryByRole('region', { name: /01\/06.*内訳/ })).toBeNull();
  expect(screen.getAllByRole('button', { name: '日別の内訳を閉じる' })).toHaveLength(1);
  expect(mock.read).toHaveBeenCalledTimes(1);
});

it('never shows a previous office or a different person from a late response', async () => {
  const old = Promise.withResolvers<ReturnType<typeof result>>();
  mock.read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(result([{ ...person, id: 'foreign', mine: false }]));
  const page = render(<MyAttendance />);
  await waitFor(() => expect(mock.read).toHaveBeenCalledOnce());
  mock.org = 'other';
  mock.staffId = 'other-staff';
  page.rerender(<MyAttendance />);
  await screen.findByText('対象の職員が見つかりません。');
  await act(async () => old.resolve(result()));
  expect(screen.queryByText(/合成職員/)).toBeNull();
  expect(screen.queryByRole('button', { name: /^勤務日/ })).toBeNull();
});

it('keeps a denied month distinct from zero and does not offer a stale source', async () => {
  mock.read.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '参照できません。' } });
  render(<MyAttendance />);
  await screen.findByText('参照できません。');
  expect(screen.queryByText(/実働のある暦日|0分/)).toBeNull();
  expect(screen.queryByRole('link', { name: /原本/ })).toBeNull();
  expect(mock.write).not.toHaveBeenCalled();
});

it('retains an independently selected statement closing month and the explicit all-period choice', async () => {
  show(destinations.statements + '?day=2027-01-07&view=list&month=2027-01');
  const page = render(<MyAttendance />);
  await screen.findByText('公開された給与明細はありません');
  fireEvent.change(screen.getByLabelText('締め月で絞り込む'), { target: { value: '2026-11' } });
  await waitFor(() => expect(mock.payroll).toHaveBeenLastCalledWith('org', '2026-11'));
  page.rerender(<MyAttendance />);
  const workLink = screen.getByRole('link', { name: '自分の勤務' }).getAttribute('href')!;
  expect(workLink).toContain('day=2027-01-07');
  expect(workLink).toContain('statementMonth=2026-11');
  show(workLink);
  page.rerender(<MyAttendance />);
  await screen.findByText('2027年1月の勤務');
  expect(screen.getByRole('link', { name: '勤務予定を確認' }).getAttribute('href')).toBe('/app/shifts/my?month=2027-01');
  const payLink = screen.getByRole('link', { name: '自分の給与明細' }).getAttribute('href')!;
  expect(new URL(payLink, 'https://example.invalid').searchParams.get('month')).toBe('2026-11');
  show(payLink);
  page.rerender(<MyAttendance />);
  await screen.findByText('公開された給与明細はありません');
  fireEvent.click(screen.getByRole('button', { name: '全期間' }));
  await waitFor(() => expect(mock.payroll).toHaveBeenLastCalledWith('org', null));
  page.rerender(<MyAttendance />);
  expect(screen.getByRole('link', { name: '自分の勤務' }).getAttribute('href')).toContain('statementMonth=all');
  expect(mock.write).not.toHaveBeenCalled();
});
