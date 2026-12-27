// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectOwnApprovedIntervals } from '@/features/attendance-v2/self-actuals/ownApprovedIntervals';
import type { SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { SelfVerifiedActualsView } from '../actuals/SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';
import OwnApprovedIntervalsPage, { dynamic } from './page';

const f = vi.hoisted(() => ({ rpc: vi.fn(), session: vi.fn(), actor: vi.fn(), profile: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: f.actor, createSessionClient: f.session }));
vi.mock('next/navigation', () => ({ notFound: f.notFound }));

const organizationId = 'a292f000-0000-4000-8000-000000000001';
const actorId = 'a292f000-0000-4000-8000-000000000002';
const sessionId = 'a292f000-0000-4000-8000-000000000003';
const month = '2026-06';
const date = month + '-11';
const grant = { month, modeVersion: 4311, grantVersion: 1538 };
const reply = (data: unknown) => ({ data, error: null });
const admission = 'read_attendance_v2_self_verified_actuals_admission';
const revision = 'read_attendance_v2_manual_revision';
const intervals = 'read_attendance_v2_own_approved_day_intervals';
const input = (query: Record<string, string | string[] | undefined> = { month, date }) => ({ searchParams: Promise.resolve(query) });
const approved = { workDate: date, state: 'approved', workedSeconds: 25200, intervals: [
  { kind: 'work', startSecond: 32400, endSecond: 43200 },
  { kind: 'break', startSecond: 43200, endSecond: 46800 },
  { kind: 'work', startSecond: 46800, endSecond: 61200 },
] };

function fixture(data: unknown, after: unknown = grant) {
  f.rpc.mockResolvedValueOnce(reply(grant)).mockResolvedValueOnce(reply(data));
  if (projectOwnApprovedIntervals(data, date).state === 'approved') f.rpc.mockResolvedValueOnce(reply(null));
  f.rpc.mockResolvedValueOnce(reply(after));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  f.actor.mockResolvedValue({ id: actorId, sessionId });
  f.profile.mockResolvedValue(reply({ last_organization_id: organizationId }));
  f.session.mockResolvedValue({ rpc: f.rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: f.profile }) }) }) });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('approved work and explicit breaks from the existing day entry', () => {
  it('links only from the selected currently approved manual day and reads no RPC before opening it', () => {
    const range = resolveSelfAttendanceMonth(month, new Date());
    if (!range) throw new Error('test month unavailable');
    const pending: SelfVerifiedDay = { date, state: 'pending', seconds: 25200, previousApprovedSeconds: 25200 };
    const renderEntry = (day: SelfVerifiedDay) => <SelfVerifiedActualsView month={range} result={{ days: [day],
      selectedDate: date, verifiedSubtotalSeconds: null, verifiedDayCount: 0, coveredMonth: false }} />;
    const { rerender } = render(renderEntry(pending));
    expect(screen.queryByRole('link', { name: '承認済みの勤務・休憩を確認する' })).toBeNull();
    rerender(renderEntry({ date, state: 'verified-work', seconds: 25200 }));
    expect(screen.getByRole('link', { name: '承認済みの勤務・休憩を確認する' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me/approved-intervals?month=${month}&date=${date}`);
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('checks OFF before any search or auth read', async () => {
    expect(dynamic).toBe('force-dynamic');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(OwnApprovedIntervalsPage({ get searchParams(): never { throw new Error('looked at disabled request'); } }))
      .rejects.toThrow('synthetic_not_found');
    expect(f.actor).not.toHaveBeenCalled();
  });

  it.each([{ month, date: '2026-07-01' }, { month, date: '2026-06-31' }, { month, date, worker: actorId }, { month, date: [date, date] }])(
    'does not admit an invalid or different URL scope: %j', async query => {
      await expect(OwnApprovedIntervalsPage(input(query))).rejects.toThrow('synthetic_not_found');
      expect(f.actor).not.toHaveBeenCalled();
    });

  it('shows the actual approval ranges and exact return date, not keys or inferred times', async () => {
    fixture(approved);
    const { container } = render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByRole('heading', { name: `${date} の区間（日本時間）` })).toBeTruthy();
    for (const line of ['勤務：09:00〜12:00', '休憩：12:00〜13:00', '勤務：13:00〜17:00',
      '承認済みの勤務：7時間0分', '記録された休憩：1時間0分']) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByRole('link', { name: '同じ日の実働に戻る' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me/actuals?month=${month}&date=${date}`);
    for (const key of [organizationId, actorId, sessionId, String(grant.modeVersion), String(grant.grantVersion)]) {
      expect(container.innerHTML).not.toContain(key);
    }
    expect(f.rpc.mock.calls).toEqual([
      [admission, { p_organization_id: organizationId, p_period_start: month + '-01' }],
      [intervals, { p_organization_id: organizationId, p_work_date: date, p_mode_version: grant.modeVersion, p_grant_version: grant.grantVersion }],
      [revision, { p_organization_id: organizationId, p_work_date: date }],
      [admission, { p_organization_id: organizationId, p_period_start: month + '-01' }],
    ]);
    expect(screen.queryByRole('link', { name: 'この日の勤務を訂正する' })).toBeNull();
  });

  const midnight = Date.parse(date + 'T00:00:00+09:00') / 1000;
  const current = {
    status: 'ready', state: 'approved', workDate: date, caseId: '31100000-0000-4000-8000-000000000001',
    sourceRevision: 11, version: 21, modeVersion: grant.modeVersion, policyVersion: 8,
    scope: { grantVersion: 12, bindingVersion: 13 }, previousApprovedSeconds: 25200, proposedSeconds: null,
    intervals: approved.intervals.map(row => ({ ...row, startSecond: midnight + row.startSecond, endSecond: midnight + row.endSecond })),
    reason: null, canSubmit: true, canWithdraw: false, canReview: false, workerLabel: null,
  };
  it.each([
    ['same approved day', current, true],
    ['revision changed', { ...current, version: 22 }, false],
    ['permission lost', null, false],
    ['wrong mode', { ...current, modeVersion: 13 }, false],
    ['read only', { ...current, canSubmit: false }, false],
    ['different intervals with same total', { ...current, intervals: current.intervals.map(row =>
      ({ ...row, startSecond: row.startSecond + 1, endSecond: row.endSecond + 1 })) }, false],
  ] as const)('checks independent correction access for %s', async (name, value, visible) => {
    const first = name === 'revision changed' || name === 'permission lost' ? current : value;
    f.rpc.mockResolvedValueOnce(reply(grant)).mockResolvedValueOnce(reply(approved))
      .mockResolvedValueOnce(reply(first)).mockResolvedValueOnce(reply(value)).mockResolvedValueOnce(reply(grant));
    const { container } = render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByRole('list')).toBeTruthy();
    const link = screen.queryByRole('link', { name: 'この日の勤務を訂正する' });
    if (visible) expect(link?.getAttribute('href')).toBe('/app/attendance-v2/me/manual/' + date + '/revision');
    else expect(link).toBeNull();
    expect(container.innerHTML).not.toContain(current.caseId);
    expect(f.rpc.mock.calls.map(([key]) => key)).toEqual([admission, intervals, revision, revision, admission]);
  });

  it('prints exact nonzero seconds once and the final boundary as 24:00', async () => {
    fixture({ workDate: date, state: 'approved', workedSeconds: 3,
      intervals: [{ kind: 'work', startSecond: 86397, endSecond: 86400 }] });
    render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByText('勤務：23:59:57〜24:00')).toBeTruthy();
    expect(screen.getByText('承認済みの勤務：0時間0分3秒')).toBeTruthy();
    expect(screen.getByText('承認済みの記録に休憩区間は登録されていません。')).toBeTruthy();
    expect(screen.queryByText(/23:59:57:57/)).toBeNull();
  });

  it.each([
    ['not-approved', '承認を待っているため'], ['remanded', '差し戻されたため'],
    ['nonwork', '確認済みの非勤務日'], ['visit-reference', '提供記録を参照する日'],
    ['future', 'この日はまだ到来していません'],
  ])('shows %s without previously approved or proposed times', async (state, label) => {
    fixture({ workDate: date, state });
    render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByRole('alert').textContent).toContain(label);
    expect(screen.queryByRole('link', { name: 'この日の勤務・休憩を読み直す' })).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/承認済みの勤務：|勤務：00:00|実働0時間/)).toBeNull();
  });

  it.each([null, { ...grant, modeVersion: grant.modeVersion + 1 }, { ...grant, grantVersion: grant.grantVersion + 1 }])(
    'rejects a missing or changed final admission even if data was read', async after => {
      fixture(approved, after);
      await expect(OwnApprovedIntervalsPage(input())).rejects.toThrow('synthetic_not_found');
    });

  it('rechecks the exact day after a failed read and discards the previous intervals', async () => {
    fixture(approved);
    const { rerender } = render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByRole('list')).toBeTruthy();

    f.rpc.mockResolvedValueOnce(reply(grant)).mockRejectedValueOnce(new Error('synthetic private detail'))
      .mockResolvedValueOnce(reply(grant));
    rerender(await OwnApprovedIntervalsPage(input()));
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/7時間0分|synthetic private detail/)).toBeNull();
    const retry = screen.getByRole('link', { name: 'この日の勤務・休憩を読み直す' });
    expect(retry.getAttribute('href')).toBe(`/app/attendance-v2/me/approved-intervals?month=${month}&date=${date}`);
    expect(screen.getByRole('link', { name: '同じ日の実働に戻る' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me/actuals?month=${month}&date=${date}`);

    fixture({ workDate: date, state: 'remanded' });
    rerender(await OwnApprovedIntervalsPage(input(Object.fromEntries(new URL(retry.getAttribute('href')!, 'https://example.invalid').searchParams))));
    expect(screen.getByRole('alert').textContent).toContain('差し戻されたため');
    expect(screen.queryByRole('link', { name: 'この日の勤務・休憩を読み直す' })).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(f.rpc.mock.calls.map(([name]) => name)).toEqual([
      admission, intervals, revision, admission, admission, intervals, admission, admission, intervals, admission,
    ]);
  });

  it('does not offer recovery when the final grant changed during a failed read', async () => {
    fixture(null, { ...grant, grantVersion: grant.grantVersion + 1 });
    await expect(OwnApprovedIntervalsPage(input())).rejects.toThrow('synthetic_not_found');
  });

  it('denies publication after the selected workspace moves', async () => {
    fixture(approved);
    f.profile.mockResolvedValueOnce(reply({ last_organization_id: organizationId }))
      .mockResolvedValueOnce(reply({ last_organization_id: organizationId }))
      .mockResolvedValueOnce(reply({ last_organization_id: 'a292f000-0000-4000-8000-000000000009' }));
    await expect(OwnApprovedIntervalsPage(input())).rejects.toThrow('synthetic_not_found');
  });

  it('rejects extra fields from the RPC rather than exposing them', async () => {
    fixture({ ...approved, sourceRevision: 4513 });
    render(await OwnApprovedIntervalsPage(input()));
    expect(screen.getByText(/現在、承認済み区間を確認できません/)).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
