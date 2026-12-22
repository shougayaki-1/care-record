import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAttendanceV2SelfContext } from './selfReadContext';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  session: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/utils/supabase/auth', () => ({
  createSessionClient: mocks.session,
  getAuthedUser: mocks.auth,
}));

const organizationId = '31000000-0000-4000-8000-000000000001';
const actorId = '31000000-0000-4000-8000-000000000002';
const staffId = '31000000-0000-4000-8000-000000000003';
const otherId = '31000000-0000-4000-8000-000000000004';
const current = { organizationId, projection: 'current' } as const;
const own = { ...current, actorId, staffId, mode: 'formal', modeVersion: 2, grantVersion: 3 } as const;
const unavailable = { status: 'unavailable' };

describe('readAttendanceV2SelfContext', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ id: actorId, sessionId: 'synthetic-session' });
    mocks.session.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ data: own, error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, 'false', '1', 'TRUE'])('treats %s as OFF before inspecting the inputs or reaching auth', async (flag) => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', flag);
    const unreadable = { ...current, get organizationId(): string { throw new Error('must not inspect'); } };
    await expect(readAttendanceV2SelfContext(unreadable)).resolves.toEqual(unavailable);
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reads admission context from the authenticated session, not a supplied identity', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    await expect(readAttendanceV2SelfContext(current)).resolves.toEqual({ status: 'available-context', ...own });
    expect(mocks.auth).toHaveBeenCalledOnce();
    expect(mocks.session).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_context',
      { p_organization_id: organizationId, p_projection: 'current' });
    await expect(readAttendanceV2SelfContext({ ...current, actorId, staffId } as typeof current))
      .resolves.toEqual(unavailable);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null, { ...own, organizationId: otherId }, { ...own, actorId: otherId }, { ...own, staffId: '' },
    { ...own, mode: 'off' }, { ...own, mode: 'emergency-stop' }, { ...own, mode: 'comparison' },
    { ...own, mode: 'normal-stop' }, { ...own, projection: 'historical' },
    { ...own, modeVersion: 0 }, { ...own, grantVersion: Number.MAX_SAFE_INTEGER + 1 },
    { ...own, unexpectedPayroll: 10 },
  ])('does not expose data for unproved, mismatched or unavailable facts (%j)', async (data) => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mocks.rpc.mockResolvedValue({ data, error: null });
    await expect(readAttendanceV2SelfContext(current)).resolves.toEqual(unavailable);
  });

  it('defaults unavailable with a missing schema, denied session, or a thrown read', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mocks.auth.mockRejectedValueOnce(new Error('synthetic revoked authentication'));
    await expect(readAttendanceV2SelfContext(current)).resolves.toEqual(unavailable);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValueOnce({ data: own, error: { message: 'synthetic internal failure' } });
    await expect(readAttendanceV2SelfContext(current)).resolves.toEqual(unavailable);
    mocks.rpc.mockRejectedValueOnce(new Error('synthetic read failure'));
    await expect(readAttendanceV2SelfContext(current)).resolves.toEqual(unavailable);
  });

  it.each([
    ['comparison', 'comparison'], ['formal', 'historical'], ['normal-stop', 'historical'],
  ] as const)('only returns the exact supported requested projection %s / %s', async (mode, projection) => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    mocks.rpc.mockResolvedValue({ data: { ...own, mode, projection }, error: null });
    await expect(readAttendanceV2SelfContext({ organizationId, projection })).resolves.toEqual(
      { status: 'available-context', ...own, mode, projection });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_context',
      { p_organization_id: organizationId, p_projection: projection });
  });

  it('does not let an async caller change the admitted scope after authentication starts', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    const mutable = { ...current, organizationId };
    mocks.auth.mockImplementationOnce(async () => {
      mutable.organizationId = otherId;
      return { id: actorId, sessionId: 'synthetic-session' };
    });
    await expect(readAttendanceV2SelfContext(mutable)).resolves.toEqual({ status: 'available-context', ...own });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('read_attendance_v2_self_context',
      { p_organization_id: organizationId, p_projection: 'current' });
  });
});
