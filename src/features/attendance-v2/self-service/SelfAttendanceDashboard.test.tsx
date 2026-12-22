// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SelfAttendanceDashboard, type SelfAttendanceView } from './SelfAttendanceDashboard';

afterEach(cleanup);

const snapshot = '2027-02-01T00:00:00Z';
const ready = {
  state: 'ready',
  period: { startDate: '2027-01-01', endDate: '2027-01-31' },
  snapshotAt: snapshot,
  attendance: { state: 'current', revision: 'attendance-2', workedSeconds: 0, overtimeSeconds: null },
  upcoming: [],
  applications: [],
} satisfies SelfAttendanceView;

describe('SelfAttendanceDashboard (typed, synthetic presentation only)', () => {
  it.each([
    ['loading', 'status', '勤怠・申請を読み込んでいます。'],
    ['unavailable', 'status', '勤怠・申請は表示できません。'],
    ['failed', 'alert', '勤怠・申請を読み込めませんでした。'],
  ] as const)('shows only a safe %s state when there is no ready view', (state, role, message) => {
    render(<SelfAttendanceDashboard view={{ state }} />);
    expect(screen.getByRole(role).textContent).toBe(message);
    expect(screen.queryByRole('region', { name: '確認済みの勤怠' })).toBeNull();
    expect(screen.queryByRole('region', { name: '申請状況・対応期限' })).toBeNull();
    expect(screen.queryByRole('region', { name: '給与見込み・確定給与' })).toBeNull();
  });

  it('distinguishes a confirmed zero, unknown overtime and empty sections from errors', () => {
    render(<SelfAttendanceDashboard view={ready} />);
    const actual = within(screen.getByRole('region', { name: '確認済みの勤怠' }));
    expect(actual.getByText('0時間0分')).toBeTruthy();
    expect(actual.getByText('未確認')).toBeTruthy();
    expect(screen.getByText('表示する勤務予定・変更はありません。')).toBeTruthy();
    expect(screen.getByText('表示する申請はありません。')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    const payroll = screen.getByRole('region', { name: '給与見込み・確定給与' });
    expect(payroll.textContent).toContain('この画面に給与額は表示しません。');
    expect(payroll.textContent).not.toMatch(/円|[¥￥]/);
  });

  it('presents changed/cancelled shifts in JST and describes request statuses and deadlines without relying on colour', () => {
    render(<SelfAttendanceDashboard view={{
      ...ready,
      upcoming: [
        { key: 'shift-changed', startAt: snapshot, endAt: '2027-02-01T02:00:00Z', state: 'changed' },
        { key: 'shift-cancelled', startAt: '2027-02-01T23:00:00Z', endAt: '2027-02-02T01:00:00Z', state: 'cancelled' },
      ],
      applications: [
        { key: 'a1', kind: 'correction', status: 'returned', submittedAt: snapshot, responseDueAt: '2027-02-02T01:00:00Z' },
        { key: 'a2', kind: 'expense', status: 'pending', submittedAt: snapshot },
        { key: 'a3', kind: 'leave', status: 'rejected', submittedAt: snapshot },
        { key: 'a4', kind: 'leave', status: 'returned', submittedAt: snapshot, responseDueAt: null },
      ],
    }} />);
    const shifts = within(screen.getByRole('region', { name: '勤務予定・変更' })).getAllByRole('listitem');
    expect(shifts[0].textContent).toContain('2027/02/01 9:00');
    expect(shifts[0].textContent).toContain('変更あり');
    expect(shifts[1].textContent).toContain('2027/02/02 8:00');
    expect(shifts[1].textContent).toContain('取消済み');

    const requests = within(screen.getByRole('region', { name: '申請状況・対応期限' })).getAllByRole('listitem');
    expect(requests[0].textContent).toContain('勤怠訂正：差戻し・要対応');
    expect(requests[0].querySelector('time[datetime="2027-02-02T01:00:00Z"]')?.textContent).toContain('2027/02/02 10:00');
    expect(requests[1].textContent).toContain('経費：確認待ち');
    expect(requests[2].textContent).toContain('休暇：不承認');
    expect(requests[3].textContent).toContain('対応期限：未設定');
  });

  it('marks reflection only when an approved request names the displayed attendance revision', () => {
    render(<SelfAttendanceDashboard view={{
      ...ready,
      applications: [
        { key: 'a1', kind: 'correction', submittedAt: snapshot, status: 'approved', attendanceEffect: { state: 'included', revision: 'attendance-2' } },
        { key: 'a2', kind: 'leave', submittedAt: snapshot, status: 'approved', attendanceEffect: { state: 'included', revision: 'attendance-1' } },
        { key: 'a3', kind: 'leave', submittedAt: snapshot, status: 'approved', attendanceEffect: { state: 'pending' } },
        { key: 'a4', kind: 'expense', submittedAt: snapshot, status: 'approved', attendanceEffect: { state: 'included', revision: 'attendance-2' } },
      ],
    }} />);
    const requests = within(screen.getByRole('region', { name: '申請状況・対応期限' })).getAllByRole('listitem');
    expect(requests[0].textContent).toContain('表示中の勤怠に反映済み');
    expect(requests[1].textContent).toContain('表示中の勤怠への反映は未確認');
    expect(requests[2].textContent).toContain('勤怠への反映待ち');
    expect(requests[3].textContent).not.toContain('反映');
  });

  it('removes previously displayed totals and sync claims when a new calculation is still updating or the view becomes unavailable', () => {
    const application = { key: 'a1', kind: 'correction', submittedAt: snapshot, status: 'approved', attendanceEffect: { state: 'included', revision: 'attendance-2' } } as const;
    const current = { ...ready, attendance: { ...ready.attendance, workedSeconds: 3661 }, applications: [application] };
    const rendered = render(<SelfAttendanceDashboard view={current} />);
    expect(screen.getByText('1時間1分1秒')).toBeTruthy();
    expect(screen.getByText('表示中の勤怠に反映済み')).toBeTruthy();

    rendered.rerender(<SelfAttendanceDashboard view={{ ...current, attendance: { state: 'updating' } }} />);
    expect(screen.getByText('変更を反映中です。確認済みの集計はまだ表示できません。')).toBeTruthy();
    expect(screen.queryByText('1時間1分1秒')).toBeNull();
    expect(screen.queryByText('表示中の勤怠に反映済み')).toBeNull();

    rendered.rerender(<SelfAttendanceDashboard view={{ state: 'unavailable' }} />);
    expect(screen.queryByText('勤怠訂正：承認済み')).toBeNull();
  });
});
