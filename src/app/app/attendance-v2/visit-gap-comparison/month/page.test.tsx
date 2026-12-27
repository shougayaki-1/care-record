// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveSelfAttendanceMonth } from '../../me/selfAttendanceMonth';
import OwnVisitMonthPage from './page';
import { parseVisitMonth } from './visitMonth';

const db = vi.hoisted(() => ({ workspace: vi.fn(), rpc: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not-found'); } }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: db.rpc }) }));
vi.mock('../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: db.workspace }));

const now = new Date('2028-02-29T15:00:00Z');
const asOf = '2028-03-01';
const month = resolveSelfAttendanceMonth('2028-02', now)!;
const params = { month: month.month };
const scope = {
  organizationId: '00000000-0000-4000-8000-000000000001',
  actorId: '00000000-0000-4000-8000-000000000002',
  sessionId: 'synthetic-session',
};
const admission = { ...params, modeVersion: 3, grantVersion: 12 };
const admissionRpc = 'read_attendance_v2_self_verified_actuals_admission';
const monthRpc = 'read_attendance_v2_own_visit_month';
const page = (input: Record<string, string | string[] | undefined> = params) =>
  OwnVisitMonthPage({ searchParams: Promise.resolve(input) });
const blanks = Array.from({ length: 29 }, (_, i) =>
  ({ date: '2028-02-' + String(i + 1).padStart(2, '0'), state: 'unavailable' }));
const raw = { status: 'ready', month: month.month, asOf, days: blanks };
const totals = { workSeconds: null, visitSeconds: null, previousConfirmedSeconds: null };
const scenarios = [
  { ...totals, state: 'confirmed', workSeconds: 4501, visitSeconds: 3600 },
  { ...totals, state: 'pending', workSeconds: 3600, visitSeconds: 3000, previousConfirmedSeconds: 7200 },
  { ...totals, state: 'pending', previousConfirmedSeconds: 7200 },
  { ...totals, state: 'nonwork', workSeconds: 0 },
  { ...totals, state: 'confirmed', workSeconds: 1200, previousConfirmedSeconds: 0 },
  { ...totals, state: 'returned', previousConfirmedSeconds: 4200 },
  { ...totals, state: 'stale', visitSeconds: 600 },
  { ...totals, state: 'undeclared', visitSeconds: 900 },
  { ...totals, state: 'recheck' },
  { ...totals, state: 'incomplete' },
];
const selected = { ...raw, days: blanks.map((d, i) => ({ ...d, ...scenarios[i] })) };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  db.workspace.mockResolvedValue(scope);
  db.rpc.mockImplementation(async name => {
    if (name === admissionRpc) return { data: admission };
    if (name === monthRpc) return { data: selected };
    throw new Error('unexpected RPC');
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('monthly comparison of authorized visit-duty days', () => {
  it('uses only the latest completed work once, keeps former approvals separate and compares the matching subset', () => {
    expect(parseVisitMonth(selected, month, asOf)).toMatchObject({
      confirmed: { days: 3, seconds: 5701 },
      provisional: { days: 4, seconds: 9301 },
      compared: { days: 1, visitSeconds: 3600, outsideSeconds: 901 },
    });
    expect(parseVisitMonth(raw, month, asOf)).toMatchObject({ confirmed: null, provisional: null, compared: null });
    const first = (row: object) => ({ ...raw, days: [{ ...blanks[0], ...row }, ...blanks.slice(1)] });
    expect(parseVisitMonth(first(scenarios[2]), month, asOf)).toMatchObject({ confirmed: null, provisional: null });
    expect(parseVisitMonth(first(scenarios[3]), month, asOf)).toMatchObject({ confirmed: { days: 1, seconds: 0 } });
  });

  it('rejects missing dates, changed clocks, conflicting totals, leaked identifiers and hidden states', () => {
    for (const invalid of [
      { ...raw, days: blanks.slice(1) }, { ...raw, days: [blanks[1], ...blanks.slice(1)] },
      { ...raw, asOf: '2028-02-29' }, { ...raw, month: '2027-02' }, { ...raw, actorId: scope.actorId },
      ...[
        { state: 'not-ended' }, { state: 'unavailable', ...totals },
        { ...scenarios[0], workSeconds: 0 }, { ...scenarios[0], visitSeconds: 5000 },
        { ...scenarios[1], workSeconds: 2000 }, { ...scenarios[2], visitSeconds: 1 },
        { ...scenarios[3], visitSeconds: 1 }, { ...scenarios[5], workSeconds: 3600 },
        { ...scenarios[6], previousConfirmedSeconds: 3600 }, { ...scenarios[7], sourcePin: 'private' },
      ].map(row => ({ ...raw, days: [{ ...blanks[0], ...row }, ...blanks.slice(1)] })),
    ]) expect(parseVisitMonth(invalid, month, asOf)).toBeNull();
    const current = { ...raw, asOf: '2028-02-29', days: [...blanks.slice(0, -1), { ...blanks[28], state: 'not-ended' }] };
    expect(parseVisitMonth(current, month, current.asOf)).toBeTruthy();
  });

  it('requests one bounded provider with exact month pins and routes visible dates to independent daily checks', async () => {
    render(await page());
    const args = { p_organization_id: scope.organizationId, p_period_start: '2028-02-01' };
    expect(db.rpc.mock.calls).toEqual([
      [admissionRpc, args],
      [monthRpc, { ...args, p_mode_version: 3, p_grant_version: 12 }],
      [admissionRpc, args],
    ]);
    expect(screen.getByText(/確認済み実働\s*1時間35分1秒（3日）/)).toBeTruthy();
    expect(screen.getByText(/暫定値\s*2時間35分1秒（4日）/)).toBeTruthy();
    expect(screen.getByText(/提供時間帯以外の確認済み勤務\s*0時間15分1秒/)).toBeTruthy();
    expect(screen.getByText(/訂正による増減（暫定）\s*1時間0分減少/)).toBeTruthy();
    expect(screen.getByText(/訂正による増減（独立確認済み）\s*0時間20分増加/)).toBeTruthy();
    expect(screen.getAllByText(/訂正による増減/)).toHaveLength(2);
    expect(screen.getByText('非勤務を申告中です。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '2028-02-06の訪問勤務の内容を確認' }).getAttribute('href'))
      .toBe('/app/attendance-v2/me/visit-duty?date=2028-02-06');
    expect(screen.getByRole('link', { name: '2028-02-08の提供時間帯を照合' }).getAttribute('href'))
      .toBe('/app/attendance-v2/visit-gap-comparison?month=2028-02&date=2028-02-08');
    expect(screen.queryByRole('link', { name: /2028-02-29/ })).toBeNull();
    for (const id of Object.values(scope)) expect(document.body.innerHTML).not.toContain(id);
  });

  it('rejects OFF and malformed or repeated query fields before reading any workspace', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(page()).rejects.toThrow('not-found');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    for (const input of [{}, { month: '9999-12' }, { month: [month.month] }, { ...params, actorId: scope.actorId },
      { ...params, date: '2028-02-29' }, { ...params, grantVersion: '12' }]) await expect(page(input)).rejects.toThrow('not-found');
    expect(db.workspace).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('does not query the provider without admission or on transient loss of browser identity', async () => {
    db.workspace.mockResolvedValueOnce(null);
    await expect(page()).rejects.toThrow('not-found');
    db.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, sessionId: 'different' });
    await expect(page()).rejects.toThrow('not-found');
    for (const data of [null, { ...admission, month: '2028-03' }, { ...admission, grantVersion: 0 }]) {
      db.rpc.mockResolvedValueOnce({ data });
      await expect(page()).rejects.toThrow('not-found');
    }
    expect(db.rpc.mock.calls.every(([name]) => name === admissionRpc)).toBe(true);
  });

  it('withdraws the page on revocation, changed authority or workspace after obtaining the month', async () => {
    for (const data of [null, { ...admission, modeVersion: 4 }, { ...admission, grantVersion: 13 }]) {
      db.rpc.mockResolvedValueOnce({ data: admission }).mockResolvedValueOnce({ data: selected }).mockResolvedValueOnce({ data });
      await expect(page()).rejects.toThrow('not-found');
    }
    db.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, actorId: scope.organizationId });
    await expect(page()).rejects.toThrow('not-found');
  });

  it('does not leak a provider error or reuse values across a JST date change', async () => {
    for (const value of [
      () => ({ data: selected, error: { message: 'sensitive' } }),
      () => { throw new Error('sensitive'); },
      () => { vi.setSystemTime(new Date('2028-03-01T15:00:00Z')); return { data: selected }; },
    ]) {
      db.rpc.mockResolvedValueOnce({ data: admission }).mockImplementationOnce(value);
      const { unmount } = render(await page());
      expect(screen.getByRole('alert').textContent).toContain('取得できません');
      expect(screen.queryByText('訪問勤務の小計')).toBeNull();
      expect(document.body.innerHTML).not.toContain('sensitive');
      unmount();
    }
  });
});
