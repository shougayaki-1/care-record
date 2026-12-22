// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelfAttendanceSourceSnapshot } from '@/features/attendance-v2/self-service/projectSelfAttendanceView';
import SelfAttendancePage, { dynamic } from './page';

const mocks = vi.hoisted(() => ({
  runtimePermitted: vi.fn(), selfContext: vi.fn(), workspace: vi.fn(), snapshot: vi.fn(), heads: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.runtimePermitted }));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({ readAttendanceV2SelfContext: mocks.selfContext }));
vi.mock('@/features/attendance-v2/actual-source/selfMonthRead', () => ({
  readAttendanceV2SelfMonthSnapshot: mocks.snapshot, readAttendanceV2SelfMonthHeads: mocks.heads,
}));
vi.mock('./readSelfAttendanceWorkspace', () => ({ readSelfAttendanceWorkspace: mocks.workspace }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

const period = { startDate: '2028-02-01', endDate: '2028-02-29' };
const scope = { tenantId: 'self-workspace', organizationId: 'self-workspace', staffId: 'self-staff' };
const workspace = { organizationId: scope.organizationId, actorId: 'self-actor' };
const context = {
  ...workspace, staffId: scope.staffId, mode: 'formal', projection: 'current', modeVersion: 19, grantVersion: 12,
};
const currentRevisions = { attendance: 'a-2', shifts: 's-1', applications: 'r-3' };
const facts = {
  actorId: context.actorId, scope, period, mode: 'formal', projection: 'current',
  modeVersion: context.modeVersion, grantVersion: context.grantVersion, snapshotVersion: 85, headVersion: 147, currentRevisions,
};
const snapshot: SelfAttendanceSourceSnapshot = {
  scope, period, complete: true, capturedAt: '2028-02-25T08:00:00Z',
  attendance: { revision: 'a-2', summary: { state: 'current', workedSeconds: 7200, overtimeSeconds: 0 } },
  shifts: { revision: 's-1', rows: [] },
  applications: { revision: 'r-3', rows: [] },
};

const props = { searchParams: Promise.resolve({
  month: '2028-02', organizationId: 'ignored-other-organization', userId: 'ignored-actor', staffId: 'ignored-staff',
}) };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.runtimePermitted.mockReturnValue(true);
  mocks.workspace.mockResolvedValue(workspace);
  mocks.selfContext.mockResolvedValue({ status: 'available-context', ...context });
  mocks.snapshot.mockResolvedValue({ status: 'available', facts, snapshot });
  mocks.heads.mockResolvedValue({ status: 'available', facts });
});
afterEach(cleanup);

describe('native /app/attendance-v2/me server page', () => {
  it('is request-dynamic and denies when supplemental runtime is OFF before workspace, auth gate or data', async () => {
    expect(dynamic).toBe('force-dynamic');
    mocks.runtimePermitted.mockReturnValue(false);
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.selfContext).not.toHaveBeenCalled();
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });

  it('authorizes only the stored verified workspace and passes the exact admitted context to both reads', async () => {
    render(await SelfAttendancePage(props));
    expect(screen.queryByText('2時間0分')).toBeNull();
    expect(screen.getByText(/実働と時間外の表示を保留しています/)).toBeTruthy();
    expect(mocks.selfContext).toHaveBeenCalledExactlyOnceWith({ organizationId: 'self-workspace', projection: 'current' });
    expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith(context, period);
    expect(mocks.heads).toHaveBeenCalledExactlyOnceWith(context, period);
    expect(mocks.workspace).toHaveBeenCalledTimes(2);
  });

  it.each([
    { status: 'unavailable' },
    { status: 'available-context', ...context, actorId: 'a-different-actor' },
    { status: 'available-context', ...context, mode: 'normal-stop' },
    { status: 'available-context', ...context, mode: 'comparison' },
  ])('withholds current read when the live grant, actor, or current formal mode is unavailable', async admission => {
    mocks.selfContext.mockResolvedValue(admission);
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
    expect(mocks.snapshot).not.toHaveBeenCalled();
    expect(mocks.heads).not.toHaveBeenCalled();
  });

  it('withholds a loaded private view after an intervening workspace change', async () => {
    mocks.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, organizationId: 'other' });
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
    expect(mocks.snapshot).toHaveBeenCalledOnce();
    expect(mocks.heads).not.toHaveBeenCalled();
  });

  it('withholds a loaded private view after live permissions or snapshot version change', async () => {
    mocks.heads.mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'available', facts: { ...facts, snapshotVersion: 86 } });
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
    mocks.heads.mockResolvedValueOnce({ status: 'available', facts: { ...facts, headVersion: 148 } });
    await expect(SelfAttendancePage(props)).rejects.toThrow('synthetic_not_found');
  });
});
