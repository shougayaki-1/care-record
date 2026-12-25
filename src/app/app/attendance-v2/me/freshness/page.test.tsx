// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SelfAttendanceFreshnessPage, { dynamic } from './page';

const fakes = vi.hoisted(() => ({
  auth: vi.fn(), session: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), profile: vi.fn(), rpc: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: fakes.auth, createSessionClient: fakes.session }));
vi.mock('next/navigation', () => ({ notFound: fakes.notFound }));

const id = (n: number) => `f4550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [organizationId, actorId, staffId, otherWorkspace, attendance, shifts, applications] = [1, 2, 3, 4, 5, 6, 7].map(id);
const startDate = '2028-02-01', endDate = '2028-02-29';
const context = { organizationId, actorId, staffId, mode: 'formal', projection: 'current', modeVersion: 26, grantVersion: 44 };
const facts = {
  actorId, scope: { tenantId: organizationId, organizationId, staffId },
  mode: context.mode, projection: context.projection, modeVersion: context.modeVersion, grantVersion: context.grantVersion,
  period: { startDate, endDate }, headVersion: 35, snapshotVersion: 31,
  currentRevisions: { attendance, shifts, applications },
};
const request = {
  p_organization_id: organizationId, p_start_date: startDate, p_end_date: endDate,
  p_mode_version: context.modeVersion, p_grant_version: context.grantVersion,
};
const input = (x: Record<string, string | string[] | undefined> = { month: '2028-02' }) => ({
  searchParams: Promise.resolve(x),
});
const reply = (data: unknown) => ({ data, error: null });

function admitAndVerify(baseline: unknown, next: unknown, latest: unknown = context) {
  fakes.rpc.mockResolvedValueOnce(reply(context)).mockResolvedValueOnce(reply(baseline))
    .mockResolvedValueOnce(reply(next)).mockResolvedValueOnce(reply(latest));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  fakes.auth.mockResolvedValue({ id: actorId, sessionId: 'synthetic-session-only' });
  fakes.session.mockResolvedValue({ from: fakes.from, rpc: fakes.rpc });
  fakes.from.mockReturnValue({ select: fakes.select });
  fakes.select.mockReturnValue({ eq: fakes.eq });
  fakes.eq.mockReturnValue({ maybeSingle: fakes.profile });
  fakes.profile.mockResolvedValue(reply({ last_organization_id: organizationId }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('native self-month freshness route', () => {
  it('is request-dynamic and does not even start URL, profile or data reads when OFF', async () => {
    expect(dynamic).toBe('force-dynamic');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    const props = { get searchParams(): ReturnType<typeof input>['searchParams'] {
      throw new Error('route read input while disabled');
    } };
    await expect(SelfAttendanceFreshnessPage(props)).rejects.toThrow('synthetic_not_found');
    expect(fakes.auth).not.toHaveBeenCalled();
    expect(fakes.session).not.toHaveBeenCalled();
    expect(fakes.rpc).not.toHaveBeenCalled();
  });

  it.each([{ month: '2028-02', staffId: id(9) }, { month: ['2028-02', '2028-03'] }, { month: '2028-13' }])(
    'rejects any non-month parameter or invalid month before starting auth', async query => {
      await expect(SelfAttendanceFreshnessPage(input(query))).rejects.toThrow('synthetic_not_found');
      expect(fakes.auth).not.toHaveBeenCalled();
    },
  );

  it('compares two scoped heads with active admission bracketing the comparison, without reading any month contents', async () => {
    admitAndVerify(facts, facts);
    const { container } = render(await SelfAttendanceFreshnessPage(input()));
    expect(screen.getByRole('heading', { name: '対象月：2028年2月' })).toBeTruthy();
    expect(screen.getByText('確認中に表示元の変更はありませんでした。')).toBeTruthy();
    expect(screen.getByText('実働の承認状況や給与の確定を示すものではありません。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '再読み込み' }).getAttribute('href'))
      .toBe('/app/attendance-v2/me/freshness?month=2028-02');
    expect(screen.getByRole('link', { name: 'マイ勤怠を開く' }).getAttribute('href'))
      .toBe('/app/attendance-v2/me?month=2028-02');
    for (const identifier of [organizationId, actorId, staffId, attendance, shifts, applications]) {
      expect(container.innerHTML).not.toContain(identifier);
    }
    expect(fakes.rpc.mock.calls).toEqual([
      ['read_attendance_v2_self_context', { p_organization_id: organizationId, p_projection: 'current' }],
      ['read_attendance_v2_self_month_heads', request],
      ['read_attendance_v2_self_month_heads', request],
      ['read_attendance_v2_self_context', { p_organization_id: organizationId, p_projection: 'current' }],
    ]);
    expect(fakes.from.mock.calls).toEqual([['profiles'], ['profiles']]);
    expect(fakes.eq.mock.calls).toEqual([['id', actorId], ['id', actorId]]);
  });

  it.each([{ headVersion: 36 }, { currentRevisions: { ...facts.currentRevisions, applications: id(8) } }])(
    'requests a refresh on a real source-version change, not an approval/recalculation claim', async delta => {
      admitAndVerify(facts, { ...facts, ...delta });
      render(await SelfAttendanceFreshnessPage(input()));
      expect(screen.getByText('確認中に表示元が更新されました。再読み込みして確認してください。')).toBeTruthy();
      expect(screen.queryByText(/再計算を実行中|確定済み|0時間/)).toBeNull();
    },
  );

  it('does not treat the missing baseline as an empty month or an unchanged head and still rechecks auth', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(context)).mockResolvedValueOnce(reply(null)).mockResolvedValueOnce(reply(context));
    render(await SelfAttendanceFreshnessPage(input()));
    expect(screen.getByText('現在、表示元の状態を確認できません。')).toBeTruthy();
    expect(fakes.rpc.mock.calls.map(([fn]) => fn)).toEqual([
      'read_attendance_v2_self_context', 'read_attendance_v2_self_month_heads', 'read_attendance_v2_self_context',
    ]);
  });

  it('does not mistake unavailable or differently scoped fresh facts for a status success', async () => {
    admitAndVerify(facts, { ...facts, scope: { ...facts.scope, organizationId: otherWorkspace } });
    render(await SelfAttendanceFreshnessPage(input()));
    expect(screen.getByText('現在、表示元の状態を確認できません。')).toBeTruthy();
    expect(screen.queryByText(/変更はありません|更新されました/)).toBeNull();
  });

  it.each([null, { ...context, mode: 'normal-stop' }, { ...context, grantVersion: 45 }, { ...context, staffId: id(9) }])(
    'hides the result when final admission stops or changes', async latest => {
      admitAndVerify(facts, facts, latest);
      await expect(SelfAttendanceFreshnessPage(input())).rejects.toThrow('synthetic_not_found');
      expect(fakes.rpc).toHaveBeenCalledTimes(4);
    },
  );

  it('hides a previously authorized result after the saved workspace changes mid-request', async () => {
    admitAndVerify(facts, facts);
    fakes.profile.mockResolvedValueOnce(reply({ last_organization_id: organizationId }))
      .mockResolvedValueOnce(reply({ last_organization_id: otherWorkspace }));
    await expect(SelfAttendanceFreshnessPage(input())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledTimes(3);
  });

  it('does not initiate a final lookup after the runtime switch turns OFF during the fresh read', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(context)).mockResolvedValueOnce(reply(facts)).mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return reply(facts);
    });
    await expect(SelfAttendanceFreshnessPage(input())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledTimes(3);
    expect(fakes.profile).toHaveBeenCalledTimes(1);
  });

  it('never attempts a head read without an explicit current grant', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(null));
    await expect(SelfAttendanceFreshnessPage(input())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_context',
      { p_organization_id: organizationId, p_projection: 'current' });
  });
});
