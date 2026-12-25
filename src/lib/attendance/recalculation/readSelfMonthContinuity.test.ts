import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceV2SelfMonthFacts } from '@/features/attendance-v2/actual-source/selfMonthRead';
import { readSelfMonthContinuity } from './readSelfMonthContinuity';

const mock = vi.hoisted(() => ({ user: vi.fn(), create: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mock.user, createSessionClient: mock.create }));

const id = (n: number) => `a4550000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [org, actorId, staffId, otherId] = [1, 2, 3, 4].map(id);
const period = { startDate: '2026-12-01', endDate: '2026-12-31' };
const context = { organizationId: org, actorId, staffId, mode: 'formal', projection: 'current', modeVersion: 52, grantVersion: 61 } as const;
const facts = {
  actorId, scope: { tenantId: org, organizationId: org, staffId }, mode: 'formal', projection: 'current',
  modeVersion: 52, grantVersion: 61, headVersion: 63, snapshotVersion: 62, period,
  currentRevisions: { attendance: id(21), shifts: id(22), applications: id(23) },
} as const satisfies AttendanceV2SelfMonthFacts;
const input = { context, period, previouslyRead: facts };

function expected(selfMonthDisplay: string) {
  return { selfMonthDisplay, formalRecalculation: 'not-attested' };
}

describe('persisted self-month read continuity', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mock.user.mockResolvedValue({ id: actorId });
    mock.create.mockResolvedValue({ rpc: mock.rpc });
    mock.rpc.mockResolvedValue({ data: facts, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('does not inspect input on default OFF', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', undefined);
    const trap = { ...input, get previouslyRead(): typeof facts { throw new Error('must not inspect'); } };
    await expect(readSelfMonthContinuity(trap)).resolves.toEqual(expected('disabled'));
    expect(mock.user).not.toHaveBeenCalled();
  });

  it('actually reaches the nonmutating head RPC with the bound native session', async () => {
    await expect(readSelfMonthContinuity(input)).resolves.toEqual(expected('unchanged'));
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_month_heads', {
      p_organization_id: org, p_start_date: period.startDate, p_end_date: period.endDate,
      p_mode_version: 52, p_grant_version: 61,
    });
  });

  it.each([
    undefined, { ...facts, actorId: otherId }, { ...facts, scope: { ...facts.scope, staffId: otherId } },
    { ...facts, grantVersion: 1 }, { ...facts, modeVersion: 1 },
    { ...facts, period: { ...period, startDate: '2026-12-02' } },
  ])('never uses an absent or out-of-scope prior read: %j', async previouslyRead => {
    await expect(readSelfMonthContinuity({ ...input, previouslyRead })).resolves.toEqual(expected('held'));
    expect(mock.user).not.toHaveBeenCalled();
  });

  it.each([
    { headVersion: 70 }, { snapshotVersion: 67 },
    { currentRevisions: { ...facts.currentRevisions, attendance: otherId } },
    { currentRevisions: { ...facts.currentRevisions, shifts: otherId } },
    { currentRevisions: { ...facts.currentRevisions, applications: otherId } },
  ])('invalidates same-value display with replaced independently read evidence: %j', async extra => {
    mock.rpc.mockResolvedValue({ data: { ...facts, ...extra }, error: null });
    await expect(readSelfMonthContinuity(input)).resolves.toEqual(expected('stale'));
  });

  it.each([null, { ...facts, mode: 'normal-stop' }, { ...facts, grantVersion: 70 }, { ...facts, scope: { ...facts.scope, tenantId: otherId } }])
  ('does not infer history or why a scoped read became unavailable: %j', async data => {
    mock.rpc.mockResolvedValue({ data, error: null });
    await expect(readSelfMonthContinuity(input)).resolves.toEqual(expected('held'));
  });

  it('will not read after the authenticated actor changes', async () => {
    mock.user.mockResolvedValue({ id: otherId });
    await expect(readSelfMonthContinuity(input)).resolves.toEqual(expected('held'));
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('holds on a mode change while the read is in flight even with a matching SQL result', async () => {
    mock.rpc.mockImplementation(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { data:facts, error:null };
    });
    await expect(readSelfMonthContinuity(input)).resolves.toEqual(expected('disabled'));
  });

  it('detaches mutable old facts before making the independent read', async () => {
    const prior = { ...facts, headVersion: 63 };
    mock.user.mockImplementation(async () => {
      prior.headVersion = 70;
      return { id: actorId };
    });
    mock.rpc.mockResolvedValue({ data: { ...facts, headVersion: 70 }, error: null });
    await expect(readSelfMonthContinuity({ ...input, previouslyRead: prior })).resolves.toEqual(expected('stale'));
  });
});
