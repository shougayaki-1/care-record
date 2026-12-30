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
const statusRpc = 'read_attendance_v2_own_month_progress';
const contextRpc = 'read_attendance_v2_self_context';
const dashboard = { organizationId, actorId, staffId: 'a2910000-0000-4000-8000-000000000004',
  mode: 'formal', projection: 'current', modeVersion: proof.modeVersion, grantVersion: 9001 };
const previous = { ...proof, month: '2026-05', grantVersion: 7340 };
const next = { ...proof, month: '2026-07', grantVersion: 7370 };
const reply = (data: unknown) => ({ data, error: null });
const props = (search: Record<string, string | string[] | undefined> = { month }) => ({ searchParams: Promise.resolve(search) });
function results(view: unknown, after: unknown = proof, neighbors: unknown[] = [previous, next], contexts: unknown[] = [dashboard, dashboard]) {
  for (const data of [proof, view, ...neighbors, ...contexts, after]) fakes.rpc.mockResolvedValueOnce(reply(data));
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
    expect(screen.getByRole('link', { name: '同じ月のマイ勤怠へ戻る' }).getAttribute('href'))
      .toBe(`/app/attendance-v2/me?month=${month}`);
    expect(screen.getByRole('link', { name: '前の月' }).getAttribute('href')).toBe('/app/attendance-v2/me/month-closure?month=2026-05');
    expect(screen.getByRole('link', { name: '次の月' }).getAttribute('href')).toBe('/app/attendance-v2/me/month-closure?month=2026-07');
    expect(screen.getByText(/給与や請求の確定を示しません/)).toBeTruthy();
    for (const hidden of [actorId, sessionId, organizationId, String(proof.modeVersion), String(proof.grantVersion), '0時間']) {
      expect(container.innerHTML).not.toContain(hidden);
    }
    const scope = { p_organization_id: organizationId, p_period_start: month + '-01' };
    expect(fakes.rpc.mock.calls).toEqual([
      [admissionRpc, scope], [statusRpc, { ...scope, p_mode_version: proof.modeVersion, p_grant_version: proof.grantVersion }],
      [admissionRpc, { ...scope, p_period_start: '2026-05-01' }],
      [admissionRpc, { ...scope, p_period_start: '2026-07-01' }],
      [contextRpc, { p_organization_id: organizationId, p_projection: 'current' }],
      [contextRpc, { p_organization_id: organizationId, p_projection: 'current' }],
      [admissionRpc, scope],
    ]);
  });

  it.each([null, next, { ...previous, modeVersion: 7012 }, { ...previous, extra: true }])(
    'hides just the previous link without exact independent month admission: %j', async prior => {
      results({ month, state: 'current' }, proof, [prior, next]);
      render(await OwnMonthClosurePage(props()));
      expect(screen.queryByRole('link', { name: '前の月' })).toBeNull();
      expect(screen.getByRole('link', { name: '次の月' })).toBeTruthy();
    });

  it('keeps the current status and allowed previous link on a failed next-month read and no dashboard', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(proof)).mockResolvedValueOnce(reply({ month, state: 'current' }))
      .mockResolvedValueOnce(reply(previous)).mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValueOnce(reply(null)).mockResolvedValueOnce(reply(proof));
    render(await OwnMonthClosurePage(props()));
    expect(screen.getByRole('heading', { name: '現在の勤怠の締めを確認できました' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '前の月' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '次の月' })).toBeNull();
    expect(screen.queryByRole('link', { name: '同じ月のマイ勤怠へ戻る' })).toBeNull();
    expect(screen.getByRole('link', { name: '同じ月の実働を開く' })).toBeTruthy();
  });

  it.each([
    [{ ...dashboard, modeVersion: 7012 }],
    [dashboard, { ...dashboard, grantVersion: 9002 }],
    [dashboard, { ...dashboard, staffId: 'a2910000-0000-4000-8000-000000000009' }],
  ])('requires a stable independent current dashboard grant', async (...contexts) => {
    results({ month, state: 'current' }, proof, [null, null], contexts);
    render(await OwnMonthClosurePage(props()));
    expect(screen.queryByRole('link', { name: '同じ月のマイ勤怠へ戻る' })).toBeNull();
    expect(screen.getByRole('link', { name: '再読み込み' })).toBeTruthy();
  });

  it.each([['1000-01', '1000-02-01'], ['9999-11', '9999-10-01']])(
    'only probes representable months at %s', async (selected, neighbor) => {
      const current = { ...proof, month: selected };
      for (const data of [current, { month: selected, state: 'unavailable' }, null, null, current]) {
        fakes.rpc.mockResolvedValueOnce(reply(data));
      }
      render(await OwnMonthClosurePage(props({ month: selected })));
      expect(fakes.rpc.mock.calls.filter(([name]) => name === admissionRpc).map(([, p]) => p.p_period_start))
        .toEqual([selected + '-01', neighbor, selected + '-01']);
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
    for (const data of [proof, { month, state: 'current' }, previous, next, dashboard, dashboard]) {
      fakes.rpc.mockResolvedValueOnce(reply(data));
    }
    fakes.rpc.mockImplementationOnce(async () => {
      fakes.actor.mockResolvedValueOnce({ id: actorId, sessionId: 'a2910000-0000-4000-8000-000000000009' });
      return reply(proof);
    });
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc).toHaveBeenLastCalledWith(admissionRpc, { p_organization_id: organizationId, p_period_start: month + '-01' });
  });

  it('does not reuse a private status after a transient workspace change during dashboard navigation', async () => {
    results({ month, state: 'current' });
    for (let i = 0; i < 3; i++) fakes.profile.mockResolvedValueOnce(reply({ last_organization_id: organizationId }));
    fakes.profile.mockResolvedValueOnce(reply({ last_organization_id: 'a2910000-0000-4000-8000-000000000009' }));
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.filter(([name]) => name === contextRpc)).toHaveLength(1);
  });

  it.each([
    ['queued', '再計算を待っています'], ['running', '再計算しています'], ['failed', '再計算に失敗'],
    ['changed', '情報が変わった'], ['conflict', '計算範囲が重なって'], ['incomplete', '根拠を照合できない'],
    ['candidate', '再計算候補ができました'], ['retry', '再試行を待って'], ['busy', '更新中'],
  ])('keeps the original seal visible and separates the %s state', async (recalculation, text) => {
    results({ month, state: 'current', recalculation });
    render(await OwnMonthClosurePage(props()));
    expect(screen.getByText('現在の勤怠の締めを確認できました')).toBeTruthy();
    const description = screen.getByRole('status', { name: '対象月の再計算' }).textContent;
    expect(description).toContain(text);
    expect(description).toContain('締め記録は保存されています');
    expect(description).not.toMatch(/給与|金額|支給|権限|0時間/);
  });

  it('distinguishes an unavailable transport from missing attendance, after the final admission', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(proof)).mockResolvedValueOnce({ data: null, error: { message: 'private' } });
    for (const data of [previous, next, dashboard, dashboard, proof]) fakes.rpc.mockResolvedValueOnce(reply(data));
    const { container } = render(await OwnMonthClosurePage(props()));
    expect(screen.getByText(/締め情報を取得できませんでした/)).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/private|0時間|締めを確認できました/);
  });

  it('discards both observations on a change of grant', async () => {
    results({ month, state: 'current', recalculation: 'failed' }, { ...proof, grantVersion: 9033 });
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
  });

  it('does not call the status endpoint if no exact full-month permission was issued', async () => {
    fakes.rpc.mockResolvedValueOnce(reply(null));
    await expect(OwnMonthClosurePage(props())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([admissionRpc]);
  });
});
