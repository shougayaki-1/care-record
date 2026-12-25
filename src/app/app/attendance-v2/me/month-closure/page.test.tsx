// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelfVerifiedActualsView } from '../actuals/SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';
import OwnMonthClosurePage, { dynamic } from './page';

const fakes = vi.hoisted(() => ({
  rpc: vi.fn(), actor: vi.fn(), profile: vi.fn(), db: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: fakes.actor, createSessionClient: fakes.db }));
vi.mock('next/navigation', () => ({ notFound: fakes.notFound }));

const organizationId = 'a2910000-0000-4000-8000-000000000001';
const actorId = 'a2910000-0000-4000-8000-000000000002';
const sessionId = 'a2910000-0000-4000-8000-000000000003';
const month = '2026-06';
const proof = { month, modeVersion: 7011, grantVersion: 9022 };
const admissionRpc = 'read_attendance_v2_self_verified_actuals_admission';
const statusRpc = 'read_attendance_v2_own_month_closure_status';
const reply = (data: unknown) => ({ data, error: null });
const props = (search: Record<string, string | string[] | undefined> = { month }) => ({ searchParams: Promise.resolve(search) });
function results(view: unknown, after: unknown = proof) {
  fakes.rpc.mockResolvedValueOnce(reply(proof)).mockResolvedValueOnce(reply(view)).mockResolvedValueOnce(reply(after));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  fakes.actor.mockResolvedValue({ id: actorId, sessionId });
  fakes.profile.mockResolvedValue(reply({ last_organization_id: organizationId }));
  fakes.db.mockResolvedValue({ rpc: fakes.rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: fakes.profile }) }) }) });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('own month closure from My Attendance', () => {
  it('links from the existing month scope without reading the closure preemptively', () => {
    const requested = resolveSelfAttendanceMonth(month, new Date());
    if (!requested) throw new Error('test month unavailable');
    render(<SelfVerifiedActualsView month={requested} result={{ days: [], selectedDate: null, verifiedDayCount: 0,
      verifiedSubtotalSeconds: null, coveredMonth: false }} />);
    expect(screen.getByRole('link', { name: 'この月の締めの状態を確認する' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me/month-closure?month=${month}`);
    expect(fakes.rpc).not.toHaveBeenCalled();
  });

  it('does not read URL or data while OFF', async () => {
    expect(dynamic).toBe('force-dynamic');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(OwnMonthClosurePage({ get searchParams(): never { throw new Error('parsed a disabled request'); } }))
      .rejects.toThrow('synthetic_not_found');
    expect(fakes.actor).not.toHaveBeenCalled();
    expect(fakes.rpc).not.toHaveBeenCalled();
  });

  it.each([{}, { month: [month, month] }, { month: '2026-13' }, { month, staffId: actorId }, { month, scope: organizationId }])(
    'rejects added scope or invalid month before auth: %j', async search => {
      await expect(OwnMonthClosurePage(props(search))).rejects.toThrow('synthetic_not_found');
      expect(fakes.actor).not.toHaveBeenCalled();
    });

  it.each([
    ['period-in-progress', '対象月が終了する前です'],
    ['not-confirmed', '対象月の締めは確認できていません'],
    ['unavailable', '現在、締めの状態を確認できません'],
    ['retained-unverified', '前回の締め記録はありますが、現在の内容は未確認です'],
    ['reopened', '再締めを待っています'],
    ['current', '現在の勤怠の締めを確認できました'],
  ])('shows a scoped %s message after the exact dedicated read', async (state, label) => {
    results({ month, state });
    const { container } = render(await OwnMonthClosurePage(props()));
    expect(screen.getByRole('heading', { name: label })).toBeTruthy();
    expect(screen.getByRole('link', { name: '同じ月の実働を開く' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me/actuals?month=${month}`);
    expect(screen.getByText(/給与や請求の確定を示しません/)).toBeTruthy();
    for (const hidden of [actorId, sessionId, organizationId, String(proof.modeVersion), String(proof.grantVersion), '0時間']) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    const scope = { p_organization_id: organizationId, p_period_start: month + '-01' };
    expect(fakes.rpc.mock.calls).toEqual([
      [admissionRpc, scope], [statusRpc, { ...scope, p_mode_version: proof.modeVersion, p_grant_version: proof.grantVersion }],
      [admissionRpc, scope],
    ]);
  });

  it.each([null, { month: '2026-07', state: 'current' }, { month, state: 'current', staffId: actorId }, { month, state: 0 }])(
    'does not infer a closure, amount or absence from a malformed result', async view => {
      results(view);
      render(await OwnMonthClosurePage(props()));
      expect(screen.getByText('現在、締めの状態を確認できません')).toBeTruthy();
      expect(screen.queryByText(/締めを確認できました|対象月の締めは確認できていません|0時間/)).toBeNull();
    });

  it.each([null, { ...proof, modeVersion: 7012 }, { ...proof, grantVersion: 9033 }])(
    'hides already obtained data if the final mode or grant is missing or changed', async after => {
      results({ month, state: 'current' }, after);
      await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
    });

  it('hides a previously admitted result if the session changes before the final reply', async () => {
    results({ month, state: 'current' });
    fakes.actor.mockResolvedValueOnce({ id: actorId, sessionId }).mockResolvedValueOnce({ id: actorId, sessionId })
      .mockResolvedValueOnce({ id: actorId, sessionId: 'a2910000-0000-4000-8000-000000000009' });
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
  });

  it('does not call the status endpoint if no exact full-month permission was issued', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(null));
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([admissionRpc]);
  });
});
