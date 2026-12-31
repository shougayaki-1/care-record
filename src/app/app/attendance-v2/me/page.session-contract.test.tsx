// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SelfAttendancePage from './page';
import type { SelfAttendanceSourceSnapshot } from '@/features/attendance-v2/self-service/projectSelfAttendanceView';

const fakes = vi.hoisted(() => ({
  auth: vi.fn(),
  createSession: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  profile: vi.fn(),
  rpc: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/utils/supabase/auth', () => ({
  createSessionClient: fakes.createSession,
  getAuthedUser: fakes.auth,
}));
vi.mock('next/navigation', () => ({ notFound: fakes.notFound }));

const organizationId = 'f0000001-0000-4000-8000-000000000001';
const actorId = 'f0000001-0000-4000-8000-000000000002';
const staffId = 'f0000001-0000-4000-8000-000000000003';
const sessionId = 'f0000001-0000-4000-8000-000000000033';
const unrelated = 'f0000001-0000-4000-8000-000000000004';
const period = { startDate: '2028-02-01', endDate: '2028-02-29' };
const scope = { tenantId: organizationId, organizationId, staffId };
const admission = { organizationId, actorId, staffId, mode: 'formal', projection: 'current', modeVersion: 26, grantVersion: 44 };
const shiftId = 'f0000001-0000-4000-8000-000000000005';
const applicationId = 'f0000001-0000-4000-8000-000000000009';
const currentRevisions = {
  attendance: 'f0000001-0000-4000-8000-000000000006',
  shifts: 'f0000001-0000-4000-8000-000000000007',
  applications: 'f0000001-0000-4000-8000-000000000008',
};
const facts = {
  actorId, scope, mode: admission.mode, projection: admission.projection, modeVersion: admission.modeVersion,
  grantVersion: admission.grantVersion, period, headVersion: 67, snapshotVersion: 49, currentRevisions,
};
const snapshot: SelfAttendanceSourceSnapshot = {
  scope, period, complete: true, capturedAt: '2028-02-25T08:00:00Z',
  attendance: { revision: currentRevisions.attendance, summary: { state: 'unavailable' } },
  shifts: { revision: currentRevisions.shifts, rows: [
    { sourceKey: shiftId, scope, state: 'scheduled', startAt: '2028-02-25T00:00:00Z', endAt: '2028-02-25T02:00:00Z' },
  ] },
  applications: { revision: currentRevisions.applications, rows: [
    { sourceKey: applicationId, scope, kind: 'correction', submittedAt: '2028-02-24T08:00:00Z', status: 'approved',
      attendanceEffect: { state: 'pending' } },
  ] },
};
const props = () => ({ searchParams: Promise.resolve({ month: '2028-02', organizationId: unrelated, userId: unrelated, staffId: unrelated }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  fakes.auth.mockResolvedValue({ id: actorId, sessionId });
  fakes.createSession.mockResolvedValue({ from: fakes.from, rpc: fakes.rpc });
  fakes.from.mockReturnValue({ select: fakes.select });
  fakes.select.mockReturnValue({ eq: fakes.eq });
  fakes.eq.mockReturnValue({ maybeSingle: fakes.profile });
  fakes.profile.mockResolvedValue({ data: { last_organization_id: organizationId }, error: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('native MY attendance route through the application adapters; only session and database transport are synthetic', () => {
  it('has an OFF path that does not consult authenticated session or database', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(SelfAttendancePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.auth).not.toHaveBeenCalled();
    expect(fakes.createSession).not.toHaveBeenCalled();
    expect(fakes.rpc).not.toHaveBeenCalled();
  });

  it('renders schedules and application states but no totals when the authenticated source withholds them', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
      .mockResolvedValueOnce({ data: null, error: null }) // independent verified-month navigation denied
      .mockResolvedValueOnce({ data: facts, error: null });
    const { container } = render(await SelfAttendancePage(props()));
    expect(screen.queryByText('2時間0分')).toBeNull();
    expect(screen.queryByText('0時間0分')).toBeNull();
    expect(screen.getByText('確認済みの勤怠は表示できません。')).toBeTruthy();
    expect(screen.getByText('勤怠訂正：承認済み')).toBeTruthy();
    expect(screen.getByText('勤怠への反映待ち')).toBeTruthy();
    expect(screen.queryByText('表示中の勤怠に反映済み')).toBeNull();
    // A generic source hold does not independently establish the approval-specific cause.
    expect(screen.queryByText(/必要な承認がすべて完了したことを確認できない/)).toBeNull();
    expect(screen.getByRole('heading', { name: '勤務予定・変更' })).toBeTruthy();
    expect(screen.getByText('自分の勤怠・申請')).toBeTruthy();
    expect(screen.getByRole('link', { name: '休暇申請の確認' }).getAttribute('href')).toBe('/app/attendance-v2/me?view=leave&month=2028-02');
    expect(container.innerHTML).not.toContain(shiftId);
    expect(container.innerHTML).not.toContain(applicationId);
    expect(container.innerHTML).not.toContain(currentRevisions.attendance);
    expect(container.innerHTML).not.toContain(staffId);
    expect(fakes.from.mock.calls).toEqual(Array.from({ length: 4 }, () => ['profiles']));
    expect(fakes.select.mock.calls).toEqual(Array.from({ length: 4 }, () => ['last_organization_id']));
    expect(fakes.eq.mock.calls).toEqual(Array.from({ length: 4 }, () => ['id', actorId]));
    expect(fakes.rpc).toHaveBeenCalledTimes(4);
    expect(fakes.rpc).toHaveBeenNthCalledWith(1, 'read_attendance_v2_self_context',
      { p_organization_id: organizationId, p_projection: 'current' });
    const monthRequest = {
      p_organization_id: organizationId, p_start_date: period.startDate, p_end_date: period.endDate,
      p_mode_version: admission.modeVersion, p_grant_version: admission.grantVersion,
    };
    expect(fakes.rpc).toHaveBeenNthCalledWith(2, 'read_attendance_v2_self_month_snapshot', monthRequest);
    expect(fakes.rpc).toHaveBeenNthCalledWith(3, 'read_attendance_v2_self_verified_actuals_admission', { p_organization_id: organizationId, p_period_start: period.startDate });
    expect(fakes.rpc).toHaveBeenNthCalledWith(4, 'read_attendance_v2_self_month_heads', monthRequest);
    expect(JSON.stringify(fakes.rpc.mock.calls)).not.toContain(unrelated);
  });

  it('connects the requested month to four existing self routes without reading their business data', async () => {
    const nav = { month: '2028-02', modeVersion: admission.modeVersion, grantVersion: 19 };
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
      .mockResolvedValueOnce({ data: nav, error: null })
      .mockResolvedValueOnce({ data: nav, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    const result = await SelfAttendancePage(props());
    render(result);
    const actual = screen.getByRole('navigation', { name: 'この月の本人確認' });
    expect(actual.querySelectorAll('a')).toHaveLength(4);
    expect([...actual.querySelectorAll('a')].every(a => a.getAttribute('href')?.endsWith('?month=2028-02'))).toBe(true);
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([
      'read_attendance_v2_self_context', 'read_attendance_v2_self_month_snapshot',
      'read_attendance_v2_self_verified_actuals_admission', 'read_attendance_v2_self_verified_actuals_admission',
      'read_attendance_v2_self_month_heads',
    ]);
    expect(JSON.stringify(result.props)).not.toMatch(/grantVersion|sessionId|modeVersion/);
  });

  it('fails closed after the authoritative current head changes during the request', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { ...facts, headVersion: 68 }, error: null });
    await expect(SelfAttendancePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledTimes(4);
  });

  it('treats an unavailable scoped snapshot as a retry message, never a zero attendance result', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: admission, error: null });
    render(await SelfAttendancePage(props()));
    expect(screen.getByText('勤怠・申請を読み込めませんでした。')).toBeTruthy();
    expect(screen.queryByText('0時間0分')).toBeNull();
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([
      'read_attendance_v2_self_context', 'read_attendance_v2_self_month_snapshot',
      'read_attendance_v2_self_context', 'read_attendance_v2_self_verified_actuals_admission', 'read_attendance_v2_self_context',
    ]);
  });

  it.each([true, false])('keeps day evidence private and links to that day only with independent admission (%s)', async admitted => {
    const date = '2028-02-29';
    const observation = {
      ...admission, workDate: date, status: 'held', reason: 'attendance-approvals-unattested',
      identityVersions: { employer: 1, staff: 2, employment: 3, assignment: 4, account: 5, authority: 6,
        authorizationDate: date, incident: null, dayIncident: null },
      officeBindingVersion: 7,
      selection: { status: 'configured', sourceSelection: 'care_records', selectionRevision: 8, headVersion: 9,
        from: '2028-02-01', until: '2028-03-01' },
      v1CareEvidence: { visits: [], holdsVisitEvidence: false, unversionedInternalCanNotBeVerified: true },
    };
    const { mode, projection, ...day } = observation;
    void mode;
    void projection;
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
      .mockResolvedValueOnce({ data: day, error: null })
      .mockResolvedValueOnce({ data: day, error: null });
    const nav = { month: '2028-02', modeVersion: admission.modeVersion, grantVersion: 19 };
    fakes.rpc.mockResolvedValueOnce({ data: admitted ? nav : null, error: null });
    if (admitted) fakes.rpc.mockResolvedValueOnce({ data: nav, error: null });
    fakes.rpc.mockResolvedValueOnce({ data: facts, error: null });
    const result = await SelfAttendancePage({ searchParams: Promise.resolve({ month: '2028-02', sourceDate: date, staffId: unrelated }) });
    render(result);
    const link = screen.queryByRole('link', { name: '2028-02-29 の実働を確認' });
    if (admitted) expect(link?.getAttribute('href')).toBe('/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29#verified-actuals-selected-title');
    else expect(link).toBeNull();
    expect(fakes.rpc).toHaveBeenCalledTimes(admitted ? 7 : 6);
    const payload = { p_organization_id: organizationId, p_work_date: date,
      p_mode_version: admission.modeVersion, p_grant_version: admission.grantVersion };
    expect(fakes.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_self_actual_source_day'))
      .toEqual([['read_attendance_v2_self_actual_source_day', payload], ['read_attendance_v2_self_actual_source_day', payload]]);
    expect(fakes.rpc.mock.lastCall?.[0]).toBe('read_attendance_v2_self_month_heads');
    expect(screen.getByText(/すべての勤務について必要な承認を確認できない/)).toBeTruthy();
    expect(screen.queryByText('0時間0分')).toBeNull();
    for (const field of ['v1CareEvidence', 'identityVersions', 'selectionRevision', sessionId, staffId]) {
      expect(JSON.stringify(result.props)).not.toContain(field);
    }
  });

  it.each(['ready', 'denied', 'submitted'] as const)(
    'offers initial manual entry only after a ready selected-day response, never a %s response', async manual => {
      const date = '2028-02-29';
      const day = { ...scope, actorId, workDate: date, modeVersion: admission.modeVersion, grantVersion: admission.grantVersion,
        status: 'held', reason: 'source-not-connected', officeBindingVersion: 4,
        identityVersions: { employer: 1, staff: 2, employment: 3, assignment: 4, account: 5, authority: 6,
          authorizationDate: date, incident: null, dayIncident: null },
        selection: { status: 'configured', sourceSelection: 'manual', selectionRevision: 8, headVersion: 9,
          from: '2028-02-01', until: '2028-03-01' },
      };
      const { tenantId, ...exactDay } = day;
      void tenantId;
      fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
        .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
        .mockResolvedValueOnce({ data: exactDay, error: null })
        .mockResolvedValueOnce({ data: exactDay, error: null })
        .mockResolvedValueOnce({ data: manual === 'ready' ? { status: 'ready', workDate: date, modeVersion: 26, grantVersion: 19,
          bindingVersion: 32, selectionRevision: 8, selectionHeadVersion: 9 } : manual === 'submitted' ? { status: manual, workDate: date }
          : { status: manual }, error: null })
        .mockResolvedValueOnce({ data: null, error: null }) // independent verified-month navigation denied
        .mockResolvedValueOnce({ data: facts, error: null });
      const result = await SelfAttendancePage({ searchParams: Promise.resolve({ month: '2028-02', sourceDate: date }) });
      render(result);
      const link = screen.queryByRole('link', { name: 'この日の勤務を手入力' });
      if (manual === 'ready') expect(link?.getAttribute('href')).toBe(`/app/attendance-v2/me/manual/${date}`);
      else expect(link).toBeNull();
      expect(fakes.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_manual_initial_day')).toEqual([
        ['read_attendance_v2_manual_initial_day', { p_organization_id: organizationId, p_work_date: date }],
      ]);
      expect(fakes.rpc.mock.lastCall?.[0]).toBe('read_attendance_v2_self_month_heads');
      expect(JSON.stringify(result.props)).not.toMatch(/selectionHeadVersion|bindingVersion|grantVersion/);
    },
  );
});

describe('same-scope fresh read recovery (#306)', () => {
  it('retains a validated failed month/day without forwarding other query values, then reauthorizes a new GET', async () => {
    const month = '2028-02';
    const sourceDate = '2028-02-29';
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue({ data: admission, error: null });
    render(await SelfAttendancePage({ searchParams: Promise.resolve({ month, sourceDate, staffId: unrelated }) }));
    expect(screen.getByRole('alert').textContent).toContain('勤怠・申請を読み込めませんでした。');
    const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
    expect(refresh.getAttribute('action')).toBe('/app/attendance-v2/me');
    expect(refresh.method).toBe('get');
    const data = Object.fromEntries(new FormData(refresh)) as Record<string, string>;
    expect(data).toEqual({ month, sourceDate });
    expect(screen.queryByText('0時間0分')).toBeNull();
    cleanup();
    fakes.rpc.mockReset();
    fakes.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(SelfAttendancePage({ searchParams: Promise.resolve(data) })).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('own leave view through the existing native month read boundary (#299)', () => {
  afterEach(() => { window.history.replaceState(null, '', '/'); });
  const leaveProps = () => ({ searchParams: Promise.resolve({
    month: '2028-02', view: 'leave', organizationId: unrelated, staffId: unrelated, userId: unrelated,
    sourceDate: '2028-02-15',
  }) });
  const records = [
    { kind: 'leave', status: 'approved', attendanceEffect: { state: 'pending' }, submittedAt: '2028-02-12T08:00:00Z' },
    { kind: 'leave', status: 'returned', responseDueAt: '2028-02-27T23:01:00Z', submittedAt: '2028-02-10T08:00:00Z' },
    { kind: 'leave', status: 'pending', submittedAt: '2028-02-14T08:00:00Z' },
    { kind: 'leave', status: 'returned', responseDueAt: null, submittedAt: '2028-02-11T08:00:00Z' },
    { kind: 'leave', status: 'returned', responseDueAt: '2028-02-26T23:01:00Z', submittedAt: '2028-02-09T08:00:00Z' },
    { kind: 'leave', status: 'rejected', submittedAt: '2028-02-15T08:00:00Z' },
    { kind: 'expense', status: 'approved', submittedAt: '2028-02-16T08:00:00Z' },
  ] as const;
  const leaveSnapshot: SelfAttendanceSourceSnapshot = {
    ...snapshot,
    applications: { ...snapshot.applications, rows: [
      ...snapshot.applications.rows,
      ...records.map((entry, index) => ({
        ...entry, scope, sourceKey: 'f0000001-0000-4000-8000-' + (100 + index).toString().padStart(12, '0'),
      })),
    ] },
  };

  it('uses the normal session-context, snapshot and fresh head exactly once and projects only own leave status', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot: leaveSnapshot }, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    const result = await SelfAttendancePage(leaveProps());
    const { container } = render(result);
    expect(screen.getByRole('heading', { name: '自分の休暇申請' })).toBeTruthy();
    expect(screen.getByText('確認待ち 1件')).toBeTruthy();
    expect(screen.getByText('差戻し・要対応 3件')).toBeTruthy();
    expect(screen.getByText('承認済み 1件')).toBeTruthy();
    expect(screen.getByText('不承認 1件')).toBeTruthy();
    expect(screen.getByRole('link', { name: '休暇の申請・残数' }).getAttribute('href')).toBe('/app/attendance-v2/me/leave');
    expect(screen.getByText(/対応期限は申請手続きの期限であり/)).toBeTruthy();
    expect(screen.getByText('勤怠への反映待ち')).toBeTruthy();
    expect(screen.queryByText(/勤怠訂正|経費|勤務予定・変更|表示中の勤怠に反映済み/)).toBeNull();
    const times = [...container.querySelectorAll('time')].map(element => element.dateTime);
    expect(times.indexOf('2028-02-26T23:01:00Z')).toBeLessThan(times.indexOf('2028-02-27T23:01:00Z'));
    expect(screen.getByText('申請対応期限：未設定')).toBeTruthy();
    expect(screen.getByRole('link', { name: '前の月' }).getAttribute('href')).toBe('/app/attendance-v2/me?view=leave&month=2028-01');
    expect(screen.getByRole('link', { name: 'マイ勤怠へ戻る' }).getAttribute('href')).toBe('/app/attendance-v2/me?month=2028-02');
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([
      'read_attendance_v2_self_context', 'read_attendance_v2_self_month_snapshot', 'read_attendance_v2_self_month_heads',
    ]);
    const projected = JSON.stringify(result.props);
    for (const id of [organizationId, staffId, actorId, sessionId, applicationId, shiftId, currentRevisions.applications, unrelated]) {
      expect(projected).not.toContain(id);
    }
    expect(projected).not.toContain('correction');
    expect(projected).not.toContain('expense');
    expect(projected).not.toContain('upcoming');
    expect(JSON.stringify(fakes.rpc.mock.calls)).not.toContain(unrelated);
  });

  it('filters admitted leave rows in place, retaining deadline order without another read or mutation', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot: leaveSnapshot }, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    render(await SelfAttendancePage(leaveProps()));
    const select = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const rows = () => within(screen.getByRole('list', { name: '表示中の休暇申請' })).getAllByRole('listitem');
    expect(rows()).toHaveLength(6);
    select('差戻し・要対応 3件');
    expect(rows().map(row => row.querySelectorAll('time')[1]?.dateTime)).toEqual([
      '2028-02-26T23:01:00Z', '2028-02-27T23:01:00Z', undefined,
    ]);
    select('承認済みのうち勤怠反映待ち 1件');
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('勤怠への反映待ち');
    expect(screen.queryByText(/申請対応期限：/)).toBeNull();
    select('不承認 1件');
    expect(rows()[0].textContent).toContain('不承認');
    select('すべて 6件');
    expect(rows()).toHaveLength(6);
    expect(screen.getByRole('link', { name: '休暇の申請・残数' }).getAttribute('href')).toBe('/app/attendance-v2/me/leave');
    expect(fakes.rpc).toHaveBeenCalledTimes(3);
  });

  it('separates elapsed deadlines from equal and unset deadlines at snapshot time', async () => {
    const capturedAt = '2028-02-27T23:01:00Z';
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot: { ...leaveSnapshot, capturedAt } }, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    render(await SelfAttendancePage(leaveProps()));
    expect(screen.getByText(/取得時点で対応期限を過ぎています/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '差戻しのうち取得時点で期限経過 1件' }));
    expect(screen.getByRole('listitem').querySelectorAll('time')[1].dateTime).toBe('2028-02-26T23:01:00Z');
    expect(window.location.hash).toBe('#leave-overdue');
    fireEvent.click(screen.getByRole('button', { name: '差戻しのうち期限未設定 1件' }));
    expect(screen.getByRole('listitem').textContent).toContain('申請対応期限：未設定');
    expect(screen.queryByText(/取得時点で対応期限を過ぎています/)).toBeNull();
    expect(fakes.rpc).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole('button', { name: 'すべて 6件' }));
  });

  it('keeps only the display filter in the fragment across month links and fresh reads', async () => {
    const load = async () => {
      fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
        .mockResolvedValueOnce({ data: { facts, snapshot: leaveSnapshot }, error: null })
        .mockResolvedValueOnce({ data: facts, error: null });
      return render(await SelfAttendancePage(leaveProps()));
    };
    window.history.replaceState(null, '', '/app/attendance-v2/me?view=leave&month=2028-02#leave-returned-extra');
    const first = await load();
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByRole('link', { name: '今月' }).getAttribute('href')).toBe('/app/attendance-v2/me?view=leave');
    fireEvent.click(screen.getByRole('button', { name: '差戻し・要対応 3件' }));
    expect(window.location.hash).toBe('#leave-returned');
    expect(screen.getByRole('link', { name: '次の月' }).getAttribute('href')).toBe('/app/attendance-v2/me?view=leave&month=2028-03#leave-returned');
    const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
    expect(refresh.getAttribute('action')).toBe('/app/attendance-v2/me#leave-returned');
    expect(Object.fromEntries(new FormData(refresh))).toEqual({ month: '2028-02', view: 'leave' });
    first.unmount();
    await load();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '差戻し・要対応 3件' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'すべて 6件' }));
    expect(window.location.hash).toBe('');
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    expect(fakes.rpc).toHaveBeenCalledTimes(6);
    expect(JSON.stringify(fakes.rpc.mock.calls)).not.toContain('leave-returned');
  });

  it('shows zero leave request counts only from a complete authorized snapshot', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot }, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    render(await SelfAttendancePage(leaveProps()));
    expect(screen.getByText('対象月の確認済み一覧に休暇申請はありません。')).toBeTruthy();
    expect(screen.getByText('承認済み 0件')).toBeTruthy();
    const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
    expect(Object.fromEntries(new FormData(refresh))).toEqual({ month: '2028-02', view: 'leave' });
    expect(screen.getByRole('link', { name: '休暇の申請・残数' }).getAttribute('href')).toBe('/app/attendance-v2/me/leave');
  });

  it('does not display zero or deadlines when the native snapshot is unavailable', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValue({ data: admission, error: null });
    render(await SelfAttendancePage(leaveProps()));
    expect(screen.getByText(/休暇申請の状況を確認できませんでした/)).toBeTruthy();
    expect(screen.queryByText(/0件|申請対応期限：/)).toBeNull();
    const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
    expect(refresh.getAttribute('action')).toBe('/app/attendance-v2/me');
    expect(refresh.method).toBe('get');
    expect(Object.fromEntries(new FormData(refresh))).toEqual({ month: '2028-02', view: 'leave' });
  });

  it('renders a newly approved application only after a fresh same-month snapshot and matching head', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot: leaveSnapshot }, error: null })
      .mockResolvedValueOnce({ data: facts, error: null });
    const { rerender } = render(await SelfAttendancePage(leaveProps()));
    expect(screen.getByText('確認待ち 1件')).toBeTruthy();
    expect(screen.getByText('承認済み 1件')).toBeTruthy();
    const refresh = screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
    const data = Object.fromEntries(new FormData(refresh)) as Record<string, string>;
    fireEvent.click(screen.getByRole('button', { name: '確認待ち 1件' }));
    const revision = 'f0000001-0000-4000-8000-000000000099';
    const updated = { ...facts, headVersion: 68, snapshotVersion: 50,
      currentRevisions: { ...currentRevisions, applications: revision } };
    const updatedSnapshot: SelfAttendanceSourceSnapshot = {
      ...leaveSnapshot, applications: { revision, rows: leaveSnapshot.applications.rows.map(row =>
        row.kind === 'leave' && row.status === 'pending' ? { ...row, status: 'approved' as const } : row) },
    };
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts: updated, snapshot: updatedSnapshot }, error: null })
      .mockResolvedValueOnce({ data: updated, error: null });
    rerender(await SelfAttendancePage({ searchParams: Promise.resolve(data) }));
    expect(screen.getByText('確認待ち 0件')).toBeTruthy();
    expect(screen.getByText('承認済み 2件')).toBeTruthy();
    expect(screen.getByText(/該当する申請がないため、すべて表示/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'すべて 6件' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '承認済みのうち勤怠反映待ち 1件' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('確認待ち 1件')).toBeNull();
    expect(screen.getByRole('link', { name: '休暇の申請・残数' }).getAttribute('href')).toBe('/app/attendance-v2/me/leave');
    expect(fakes.rpc).toHaveBeenCalledTimes(6);
  });

  it('fails closed when the application revision or head moves during the read', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: admission, error: null })
      .mockResolvedValueOnce({ data: { facts, snapshot: leaveSnapshot }, error: null })
      .mockResolvedValueOnce({ data: { ...facts, headVersion: facts.headVersion + 1 }, error: null });
    await expect(SelfAttendancePage(leaveProps())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledTimes(3);
  });

  it('stays OFF without consulting session or database', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(SelfAttendancePage(leaveProps())).rejects.toThrow('synthetic_not_found');
    expect(fakes.auth).not.toHaveBeenCalled();
    expect(fakes.rpc).not.toHaveBeenCalled();
  });
});
