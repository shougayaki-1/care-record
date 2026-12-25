// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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

  it('uses both actual day-adapter reads but shows no V1 evidence, hours or zero in the authenticated view', async () => {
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
      .mockResolvedValueOnce({ data: day, error: null })
      .mockResolvedValueOnce({ data: null, error: null }) // independent verified-month navigation denied
      .mockResolvedValueOnce({ data: facts, error: null });
    const result = await SelfAttendancePage({ searchParams: Promise.resolve({ month: '2028-02', sourceDate: date, staffId: unrelated }) });
    render(result);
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
