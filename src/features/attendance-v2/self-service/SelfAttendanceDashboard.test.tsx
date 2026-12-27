// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

describe('returned leave follow-up', () => {
  const returned = { kind: 'leave', status: 'returned', submittedAt: snapshot } as const;
  const mixed = { ...ready, applications: [
    { ...returned, key: 'none', responseDueAt: null },
    { ...returned, key: 'other', kind: 'correction', responseDueAt: null },
    { ...returned, key: 'later', responseDueAt: '2027-02-02T01:00:00Z' },
    { ...returned, key: 'earlier', responseDueAt: '2027-02-02T09:30:00+09:00' },
    { key: 'pending', kind: 'leave', status: 'pending', submittedAt: snapshot },
  ] } satisfies SelfAttendanceView;
  const choose = () => fireEvent.click(screen.getByRole('button', { name: '差戻しの休暇（3件）' }));

  it('shows returned leave by absolute deadline, keeps unset deadlines and restores original order', () => {
    render(<SelfAttendanceDashboard view={mixed} />);
    const items = () => screen.getAllByRole('listitem').map(item => item.textContent);
    const all = items();
    expect(all).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'すべての差戻し（4件）' }));
    expect(items()).toEqual([all[3], all[2], all[0], all[1]]);
    choose();
    expect(items()).toEqual([all[3], all[2], all[0]]);
    expect(items()[0]).toContain('2027/02/02 9:30');
    expect(items()[2]).toContain('対応期限：未設定');
    expect(screen.getByRole('status').textContent).toContain('担当者に期限も確認');
    fireEvent.click(screen.getByRole('button', { name: 'すべての申請' }));
    expect(items()).toEqual(all);
  });

  it('resets on a fresh snapshot and removes controls when there is no returned leave or access', () => {
    const { rerender } = render(<SelfAttendanceDashboard view={mixed} />);
    choose();
    rerender(<SelfAttendanceDashboard view={{ ...mixed, snapshotAt: '2027-02-01T03:00:00Z' }} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    rerender(<SelfAttendanceDashboard view={{ ...ready, applications: [mixed.applications[1], mixed.applications[4]] }} />);
    expect(screen.queryByRole('button', { name: /差戻しの休暇/ })).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'すべての差戻し（1件）' }));
    expect(screen.getByRole('listitem').textContent).toContain('勤怠訂正');
    rerender(<SelfAttendanceDashboard view={{ ...ready, applications: [mixed.applications[4]] }} />);
    expect(screen.queryByRole('group')).toBeNull();
    rerender(<SelfAttendanceDashboard view={{ state: 'unavailable' }} />);
    expect(screen.queryByRole('listitem')).toBeNull();
  });
});
