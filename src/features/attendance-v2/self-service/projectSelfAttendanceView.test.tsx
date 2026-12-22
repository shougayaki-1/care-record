// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SelfAttendanceDashboard } from './SelfAttendanceDashboard';
import { projectSelfAttendanceView, type SelfAttendanceProjectionInput } from './projectSelfAttendanceView';

afterEach(cleanup);

const scope = { tenantId: 'fixture-tenant', organizationId: 'fixture-office', staffId: 'fixture-worker' };
const request = { scope, period: { startDate: '2028-02-01', endDate: '2028-02-29' } };
const capturedAt = '2028-03-01T07:00:01+09:00';
const currentRevisions = { attendance: 'fixture-actual-2', shifts: 'fixture-plans-3', applications: 'fixture-requests-4' };
const decision = { ...request, actorScope: scope, currentRevisions, state: 'authorized_self_read' } as const;
const shift = {
  scope, sourceKey: 'fixture-shift-internal',
  startAt: capturedAt, endAt: '2028-03-01T12:00:00+09:00', state: 'changed',
} as const;
const correction = {
  scope, sourceKey: 'fixture-correction-internal', kind: 'correction', status: 'approved', submittedAt: '2028-02-29T14:00:00Z',
  attendanceEffect: { state: 'included', revision: currentRevisions.attendance },
} as const;
const snapshot = {
  ...request, complete: true, capturedAt,
  attendance: { revision: currentRevisions.attendance, summary: { state: 'current', workedSeconds: 0, overtimeSeconds: null } },
  shifts: { revision: currentRevisions.shifts, rows: [shift] },
  applications: { revision: currentRevisions.applications, rows: [correction] },
} as const;
const input = { currentReadEnabled: true, request, decision, snapshot } satisfies SelfAttendanceProjectionInput;
const unavailable = { state: 'unavailable' };

describe('#306 scoped self-attendance projection, synthetic only', () => {
  it('returns the neutral OFF result before reading authority or source evidence', () => {
    expect(projectSelfAttendanceView({
      request,
      get decision(): never { throw new Error('must not inspect evidence while OFF'); },
      get snapshot(): never { throw new Error('must not inspect sources while OFF'); },
    })).toEqual(unavailable);
  });

  it.each([
    { state: 'denied' } as const,
    { ...decision, actorScope: { ...scope, staffId: 'other-worker' } },
    { ...decision, scope: { ...scope, organizationId: 'other-office' } },
    { ...decision, actorScope: { ...scope, tenantId: 'other-tenant' } },
    { ...decision, period: { ...request.period, endDate: '2028-03-01' } },
  ])('does not inspect sources for unrelated or denied actor evidence %#', (unrelatedDecision) => {
    expect(projectSelfAttendanceView({
      currentReadEnabled: true, request, decision: unrelatedDecision,
      get snapshot(): never { throw new Error('must not inspect source rows without a matching verified self read'); },
    })).toEqual(unavailable);
  });

  it.each(['attendance', 'shifts', 'applications'] as const)('holds the whole view when %s evidence is stale', (source) => {
    expect(projectSelfAttendanceView({
      ...input, decision: { ...decision, currentRevisions: { ...currentRevisions, [source]: 'fresh-source-version' } },
    })).toEqual(unavailable);
  });

  it('rejects incomplete, misbound or impossible-period evidence rather than returning empty/old sections', () => {
    const invalidPeriod = { ...request.period, endDate: '2028-02-30' };
    for (const candidate of [
      { ...input, snapshot: { ...snapshot, complete: false } },
      { ...input, snapshot: { ...snapshot, scope: { ...scope, organizationId: 'old-office' } } },
      { ...input, snapshot: { ...snapshot, period: { ...request.period, endDate: '2028-03-01' } } },
      {
        ...input, request: { ...request, period: invalidPeriod },
        decision: { ...decision, period: invalidPeriod },
        snapshot: { ...snapshot, period: invalidPeriod },
      },
    ]) expect(projectSelfAttendanceView(candidate)).toEqual(unavailable);
  });

  it('invalidates mixed scopes or duplicate rows without leaking the otherwise valid rows', () => {
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, shifts: { ...snapshot.shifts, rows: [shift, shift] },
    } })).toEqual(unavailable);
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, applications: { ...snapshot.applications, rows: [
        correction, { ...correction, sourceKey: 'other-request', scope: { ...scope, staffId: 'other-worker' } },
      ] },
    } })).toEqual(unavailable);
  });

  it('rejects impossible timestamps, reversed shifts or invalid numeric summaries', () => {
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, capturedAt: '2028-02-30T07:00:01+09:00',
    } })).toEqual(unavailable);
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, shifts: { ...snapshot.shifts, rows: [{ ...shift, endAt: shift.startAt }] },
    } })).toEqual(unavailable);
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, attendance: { ...snapshot.attendance, summary: { ...snapshot.attendance.summary, workedSeconds: -1 } },
    } })).toEqual(unavailable);
  });

  it('renders only allowlisted data through the dashboard, preserving zero, unknown and confirmed reflection', () => {
    const observedShift = { ...shift, clientName: 'not-projected' };
    const observedCorrection = { ...correction, expenseCents: 123456, privateComment: 'not-projected' };
    const view = projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot,
      shifts: { ...snapshot.shifts, rows: [observedShift] },
      applications: { ...snapshot.applications, rows: [observedCorrection] },
    } });
    expect(JSON.stringify(view)).not.toMatch(/fixture-|not-projected|123456|clientName|expenseCents/);
    render(<SelfAttendanceDashboard view={view} />);
    const actual = within(screen.getByRole('region', { name: '確認済みの勤怠' }));
    expect(actual.getByText('0時間0分')).toBeTruthy();
    expect(actual.getByText('未確認')).toBeTruthy();
    expect(screen.getByText('表示中の勤怠に反映済み')).toBeTruthy();
    expect(screen.getByText(/変更あり/)).toBeTruthy();
  });

  it('never claims stale reflection and keeps expense approval separate from attendance', () => {
    const view = projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot,
      attendance: { ...snapshot.attendance, summary: { state: 'updating' } },
      applications: { ...snapshot.applications, rows: [
        correction,
        { ...correction, sourceKey: 'fixture-expense', kind: 'expense' },
        {
          kind: 'leave', status: 'returned', scope, sourceKey: 'fixture-leave',
          submittedAt: capturedAt, responseDueAt: null,
        },
      ] },
    } });
    render(<SelfAttendanceDashboard view={view} />);
    expect(screen.queryByText('表示中の勤怠に反映済み')).toBeNull();
    expect(screen.getByText('表示中の勤怠への反映は未確認')).toBeTruthy();
    expect(screen.getByText('経費：承認済み').closest('li')?.textContent).not.toContain('反映');
    expect(screen.getByText('対応期限：未設定')).toBeTruthy();
  });

  it('allows a complete, explicitly empty snapshot without treating an unavailable snapshot as empty', () => {
    expect(projectSelfAttendanceView({ ...input, snapshot: undefined })).toEqual(unavailable);
    expect(projectSelfAttendanceView({ ...input, snapshot: {
      ...snapshot, shifts: { ...snapshot.shifts, rows: [] }, applications: { ...snapshot.applications, rows: [] },
    } })).toMatchObject({ state: 'ready', upcoming: [], applications: [] });
  });
});
