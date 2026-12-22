// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SelfAttendanceSourceSnapshot } from '@/features/attendance-v2/self-service/projectSelfAttendanceView';
import { createSelfAttendanceRoute } from './createSelfAttendanceRoute';
import type { CurrentSelfAttendanceScope, SelfAttendancePageReads } from './readSelfAttendancePage';

const navigation = vi.hoisted(() => ({
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('next/navigation', () => navigation);
afterEach(() => { cleanup(); navigation.notFound.mockClear(); });

const period = { startDate: '2028-02-01', endDate: '2028-02-29' };
const scope = { tenantId: 'only-tenant', organizationId: 'only-org', staffId: 'only-staff' };
const binding: CurrentSelfAttendanceScope = {
  mode: 'formal', projection: 'current', modeVersion: 12, grantVersion: 3, actorId: 'only-actor', scope,
};
const snapshot: SelfAttendanceSourceSnapshot = {
  scope, period, complete: true, capturedAt: '2028-02-25T08:00:00Z',
  attendance: { revision: 'a-1', summary: { state: 'current', workedSeconds: 3600, overtimeSeconds: 0 } },
  shifts: { revision: 's-1', rows: [] },
  applications: { revision: 'r-1', rows: [] },
};
const query = Promise.resolve({ month: '2028-02', staffId: 'ignored', actorId: 'ignored', organizationId: 'ignored' });

describe('createSelfAttendanceRoute', () => {
  it('takes month only and holds totals without completed approval evidence in the verified-self receipt', async () => {
    const resolveCurrentSelfScope = vi.fn(async () => binding);
    const readScopedPeriod = vi.fn<SelfAttendancePageReads['readScopedPeriod']>(async () => ({ binding, snapshotVersion: 17, headVersion: 44, snapshot }));
    const recheckScopedPeriod = vi.fn<SelfAttendancePageReads['recheckScopedPeriod']>(async () => ({
      binding, period, snapshotVersion: 17, headVersion: 44, currentRevisions: { attendance: 'a-1', shifts: 's-1', applications: 'r-1' },
    }));
    const route = createSelfAttendanceRoute({ resolveCurrentSelfScope, readScopedPeriod, recheckScopedPeriod });
    render(await route({ searchParams: query }));
    expect(readScopedPeriod).toHaveBeenCalledExactlyOnceWith(binding, period);
    expect(recheckScopedPeriod).toHaveBeenCalledExactlyOnceWith(binding, period);
    expect(resolveCurrentSelfScope).toHaveBeenCalledExactlyOnceWith();
    expect(screen.getByRole('heading', { name: 'マイ勤怠' })).toBeTruthy();
    expect(screen.getByText(/必要な承認がすべて完了したことを確認できない/)).toBeTruthy();
    expect(screen.queryByText('1時間0分')).toBeNull();
    expect(screen.queryByText('0時間0分')).toBeNull();
  });

  it('returns Next.js not-found without invoking any source reads when not authorized', async () => {
    const readScopedPeriod = vi.fn();
    const recheckScopedPeriod = vi.fn();
    const route = createSelfAttendanceRoute({ resolveCurrentSelfScope: async () => null, readScopedPeriod, recheckScopedPeriod });
    await expect(route({ searchParams: query })).rejects.toThrow('synthetic_not_found');
    expect(navigation.notFound).toHaveBeenCalledOnce();
    expect(readScopedPeriod).not.toHaveBeenCalled();
    expect(recheckScopedPeriod).not.toHaveBeenCalled();
  });
});
