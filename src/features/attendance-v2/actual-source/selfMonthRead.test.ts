import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceV2SelfContext } from '../access/selfReadContext';
import { readAttendanceV2SelfMonthHeads, readAttendanceV2SelfMonthSnapshot } from './selfMonthRead';

const mocks = vi.hoisted(() => ({ user: vi.fn(), session: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.user, createSessionClient: mocks.session }));

const id = (n: number) => `a2880000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [organizationId, actorId, staffId, otherId, att, shifts, apps] = [1, 2, 3, 4, 5, 6, 7].map(id);
const scope = { tenantId: organizationId, organizationId, staffId };
const context = {
  organizationId, actorId, staffId, mode: 'formal', projection: 'current', modeVersion: 2, grantVersion: 4,
} as const satisfies AttendanceV2SelfContext;
const period = { startDate: '2026-12-01', endDate: '2026-12-31' };
const facts = {
  scope, period, actorId, mode: 'formal', projection: 'current', modeVersion: 2, grantVersion: 4,
  snapshotVersion: 5, headVersion: 6, currentRevisions: { attendance: att, shifts, applications: apps },
};
const startAt = '2026-11-30T14:30:00.000Z', endAt = '2026-11-30T15:30:00.000Z';
const shift = { sourceKey: id(10), scope, state: 'scheduled', startAt, endAt };
const app = { sourceKey: id(11), scope, kind: 'correction', status: 'returned', submittedAt: startAt, responseDueAt: null };
const snapshot = {
  scope, period, complete: true, capturedAt: '2027-01-01T00:00:00.000Z',
  attendance: { revision: att, summary: { state: 'unavailable' } },
  shifts: { revision: shifts, rows: [shift] },
  applications: { revision: apps, rows: [app] },
};
const unavailable = { status: 'unavailable' };

describe('V2 authenticated self-month source', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mocks.user.mockResolvedValue({ id: actorId });
    mocks.session.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot }, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('starts with OFF before inspecting even input or session', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    const unreadable = { ...context, get organizationId(): string { throw new Error('must not inspect'); } };
    await expect(readAttendanceV2SelfMonthSnapshot(unreadable, period)).resolves.toEqual(unavailable);
    await expect(readAttendanceV2SelfMonthHeads(unreadable, period)).resolves.toEqual(unavailable);
    expect(mocks.user).not.toHaveBeenCalled();
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('starts no database work if runtime stops while the actor is authenticated', async () => {
    mocks.user.mockImplementationOnce(async()=>{
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { id:actorId };
    });
    await expect(readAttendanceV2SelfMonthSnapshot(context,period)).resolves.toEqual(unavailable);
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('does not send a fresh head RPC if runtime stops while connecting a session client', async () => {
    mocks.session.mockImplementationOnce(async()=>{
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { rpc:mocks.rpc };
    });
    await expect(readAttendanceV2SelfMonthHeads(context,period)).resolves.toEqual(unavailable);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    [readAttendanceV2SelfMonthSnapshot,{ facts,snapshot }],
    [readAttendanceV2SelfMonthHeads,facts],
  ] as const)('does not return a valid delayed receipt after a runtime stop', async (read, data) => {
    mocks.rpc.mockImplementationOnce(async()=>{
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { data,error:null };
    });
    await expect(read(context,period)).resolves.toEqual(unavailable);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('preserves an exact scoped receipt, cross-month shift, and returned application despite held attendance', async () => {
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual({ status: 'available', facts, snapshot });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_month_snapshot', {
      p_organization_id: organizationId, p_start_date: period.startDate, p_end_date: period.endDate,
      p_mode_version: 2, p_grant_version: 4,
    });
  });

  it.each([
    { state: 'current', workedSeconds: 7200, overtimeSeconds: 0 },
    { state: 'current', workedSeconds: null, overtimeSeconds: null },
    { state: 'unavailable', workedSeconds: 0 },
    { state: 'updating', overtimeSeconds: 0 },
  ])('holds stale or amount-bearing attendance replies: %j', async summary => {
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot: {
      ...snapshot, attendance: { revision: att, summary },
    } }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual(unavailable);
  });

  const approved = { sourceKey: id(12), scope, kind: 'correction', status: 'approved', submittedAt: startAt };
  it('preserves explicit pending and updating without claiming that an approved application is reflected', async () => {
    const observed = {
      ...snapshot, attendance: { revision: att, summary: { state: 'updating' } },
      applications: { revision: apps, rows: [app, approved,
        { ...approved, sourceKey: id(13), attendanceEffect: { state: 'pending' } }] },
    };
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot: observed }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual({
      status: 'available', facts, snapshot: observed,
    });
  });

  it('holds a stale legacy included envelope even on a genuinely approved correction', async () => {
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot: {
      ...snapshot, applications: { revision: apps, rows: [{
        ...approved, attendanceEffect: { state: 'included', revision: att },
      }] },
    } }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual(unavailable);
  });

  it('re-authenticates for heads and preserves an independently advanced head version', async () => {
    await readAttendanceV2SelfMonthSnapshot(context, period);
    mocks.rpc.mockResolvedValue({ data: { ...facts, headVersion: 20 }, error: null });
    await expect(readAttendanceV2SelfMonthHeads(context, period)).resolves.toEqual({
      status: 'available', facts: { ...facts, headVersion: 20 },
    });
    expect(mocks.user).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenLastCalledWith('read_attendance_v2_self_month_heads', {
      p_organization_id: organizationId, p_start_date: period.startDate, p_end_date: period.endDate,
      p_mode_version: 2, p_grant_version: 4,
    });
  });

  it.each([
    [context, { ...period, endDate: '2026-12-30' }], [context, { ...period, startDate: '2026-12-02' }],
    [context, { startDate: '2026-02-01', endDate: '2026-02-29' }],
    [{ ...context, mode: 'normal-stop', projection: 'historical' }, period],
    [{ ...context, mode: 'comparison', projection: 'comparison' }, period],
  ] as const)('rejects a non-current or non-full-JST-month selection before session', async (ctx, selected) => {
    await expect(readAttendanceV2SelfMonthSnapshot(ctx, selected)).resolves.toEqual(unavailable);
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it('rechecks signed-in actor and never forwards a different actor or unavailability cause', async () => {
    mocks.user.mockResolvedValueOnce({ id: otherId });
    await expect(readAttendanceV2SelfMonthHeads(context, period)).resolves.toEqual(unavailable);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: facts, error: { message: 'synthetic diagnostic' } });
    await expect(readAttendanceV2SelfMonthHeads(context, period)).resolves.toEqual(unavailable);
  });

  it.each([
    { actorId: otherId }, { scope: { ...scope, tenantId: otherId } },
    { scope: { ...scope, organizationId: otherId } }, { scope: { ...scope, staffId: otherId } },
    { period: { ...period, endDate: '2026-12-29' } }, { modeVersion: 1 }, { grantVersion: 3 },
    { headVersion: 0 }, { snapshotVersion: Number.MAX_SAFE_INTEGER + 1 }, { mode: 'emergency-stop' },
  ])('rejects the entire read on an invalid receipt %j', async override => {
    mocks.rpc.mockResolvedValue({ data: { facts: { ...facts, ...override }, snapshot }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual(unavailable);
  });

  it.each([
    { complete: false }, { scope: { ...scope, staffId: otherId } },
    { attendance: { ...snapshot.attendance, revision: otherId } },
    { shifts: { revision: shifts, rows: [shift, shift] } },
    { shifts: { revision: shifts, rows: [{ ...shift, startAt: '2026-11-30T14:59:00.000Z', endAt: '2026-11-30T15:00:00.000Z' }] } },
    { shifts: { revision: shifts, rows: [{ ...shift, scope: { ...scope, tenantId: otherId } }] } },
    { applications: { revision: apps, rows: [{ ...app, kind: 'expense', status: 'approved', responseDueAt: undefined,
      attendanceEffect: { state: 'included', revision: att } }] } },
    { applications: { revision: apps } },
  ])('does not show partial or foreign children as legitimate empty values %j', async override => {
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot: { ...snapshot, ...override } }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual(unavailable);
  });

  it('allows a source-attested complete empty month without fabricating attendance', async () => {
    const empty = {
      ...snapshot, attendance: { revision: att, summary: { state: 'unavailable' } },
      shifts: { revision: shifts, rows: [] }, applications: { revision: apps, rows: [] },
    };
    mocks.rpc.mockResolvedValue({ data: { facts, snapshot: empty }, error: null });
    await expect(readAttendanceV2SelfMonthSnapshot(context, period)).resolves.toEqual({
      status: 'available', facts, snapshot: empty,
    });
  });
});
