import { describe, it, vi, beforeEach, expect } from 'vitest';
import { readRecalculation, rerunRecalculation } from './attendanceRecalculation';
import { ExpectedActionError } from '@/utils/errors';

const mocks = vi.hoisted(() => ({ assertOrgRole: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({
  assertOrgRole: mocks.assertOrgRole,
  createSessionClient: async () => ({ rpc: mocks.rpc }),
}));
const org = '45510000-0000-4000-a000-000000000001';
const staff = '45510000-0000-4000-a000-000000000002';
const requestId = '45510000-0000-4000-a000-000000000003';
const query = { staff, day: '2026-12-31', effect: 'time' } as const;
const view = {
  enabled: true, failures: [], people: [{ id: staff, name: '職員', archived: false, time: true, payroll: false }],
  periods: [{
    start: '2026-12-31', end: '2027-01-01', checkedAt: '2027-01-01T01:00:00.123456+00:00',
    state: 'current', workedSeconds: 1800, reason: null,
  }],
};

describe('ordinary authorized recalculation actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.assertOrgRole.mockResolvedValue({ role: 'owner' });
    mocks.rpc.mockResolvedValue({ data: view, error: null });
  });
  it('reads the roster without a synthetic staff or service identity', async () => {
    await expect(readRecalculation(org, { ...query, staff: null })).resolves.toEqual({ ok: true, data: view });
    expect(mocks.rpc).toHaveBeenCalledWith('read_attendance_recalculation', {
      p_org: org, p_day: query.day, p_effect: 'time',
    });
  });
  it('carries the request ID through the only mutation and excludes internal fields', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: {
      ...view, periods: [{ ...view.periods[0], pin: 'internal' }], unrelated: 'confidential',
    }, error: null });
    await expect(rerunRecalculation(org, { ...query, requestId })).resolves.toEqual({ ok: true, data: view });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('rerun_attendance_calculation', {
      p_org: org, p_day: query.day, p_staff: staff, p_effect: 'time', p_request: requestId,
    });
  });
  it('requires membership before validating the date or calling a target RPC', async () => {
    mocks.assertOrgRole.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '権限がありません。'));
    await expect(readRecalculation(org, { ...query, day: 'not a date' })).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    await expect(rerunRecalculation(org, { ...query, requestId, day: '2026-02-29' })).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it.each([['42501', 'FORBIDDEN'], ['55000', 'NOT_CONFIGURED'], ['40001', 'VERSION_CONFLICT']])(
    'returns safe feedback for %s without reflecting database details', async (code, expected) => {
      mocks.rpc.mockResolvedValueOnce({ data: null, error: { code, message: 'confidential' } });
      const result = await rerunRecalculation(org, { ...query, requestId });
      expect(result).toMatchObject({ ok: false, error: { code: expected } });
      expect(JSON.stringify(result)).not.toContain('confidential');
    },
  );
});
