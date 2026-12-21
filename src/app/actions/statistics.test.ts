import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readActionResult } from '@/utils/actionResult';
import { ExpectedActionError } from '@/utils/errors';
import { toStatisticsSource } from '@/utils/statisticsSource';

const mocks = vi.hoisted(() => ({
  assertPermission: vi.fn(),
  select: vi.fn(),
  scope: vi.fn(),
  from: vi.fn((table: string) => {
    const query = {
      select: (fields: string) => { mocks.select(table, fields); return query; },
      eq: (column: string, value: string) => { mocks.scope(table, column, value); return query; },
      neq: () => query,
      is: () => query,
      in: () => query,
      gte: () => query,
      lte: () => query,
      order: () => query,
      then: (resolve: (data: { data: []; error: null }) => unknown) => resolve({ data: [], error: null }),
    };
    return query;
  }),
}));

vi.mock('@/utils/supabase/auth', () => ({
  assertOrgPermission: mocks.assertPermission,
  createSessionClient: async () => ({ from: mocks.from }),
}));
vi.mock('@/app/actions/internalWork', () => ({
  listInternalWorkRecordsForStatistics: async () => ({ ok: true, data: [] }),
}));

import { getStatisticsData } from './statistics';

const load = () => readActionResult(getStatisticsData('fixture-org', '2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z'));
const selectedReports = () => mocks.select.mock.calls.find(([table]) => table === 'reports')?.[1];

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('staff ID statistics preview read boundary', () => {
  it.each([undefined, 'false', 'TRUE'])('preserves the legacy query/shape without an exact server opt-in (%s)', async value => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', value);
    const result = await load();
    expect(result).not.toHaveProperty('staffIdentityPreviewEnabled');
    expect(selectedReports()).toContain('report_actual_staffs(staff:staffs(name))');
    expect(toStatisticsSource(result).staffIdentityPreviewEnabled).toBe(false);
  });

  it('explicit server opt-in only adds a nested visible staff ID, preserving the org filter', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'true');
    const result = await load();
    expect(toStatisticsSource(result).staffIdentityPreviewEnabled).toBe(true);
    expect(mocks.assertPermission).toHaveBeenCalledWith('fixture-org', 'reports');
    expect(mocks.scope).toHaveBeenCalledWith('reports', 'clients.organization_id', 'fixture-org');
    expect(selectedReports()).toContain('report_actual_staffs(staff:staffs(id, name))');
    expect(selectedReports()).not.toContain('report_actual_staffs(staff_id');
  });

  it('does not get data when the existing organization permission is denied even if enabled', async () => {
    vi.stubEnv('CARE_STAFF_STATISTICS_ID_PREVIEW_ENABLED', 'true');
    mocks.assertPermission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', 'この事業所へのアクセス権がありません'));
    await expect(load()).rejects.toThrow();
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
