// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelfAttendanceSourceSnapshot } from '@/features/attendance-v2/self-service/projectSelfAttendanceView';
import SelfAttendancePage, { dynamic } from './page';

const mocks = vi.hoisted(() => ({
  runtimePermitted: vi.fn(), selfContext: vi.fn(), workspace: vi.fn(), snapshot: vi.fn(), heads: vi.fn(), sourceDay: vi.fn(), verifiedAdmission: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.runtimePermitted }));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({ readAttendanceV2SelfContext: mocks.selfContext }));
vi.mock('@/features/attendance-v2/actual-source/selfMonthRead', () => ({
  readAttendanceV2SelfMonthSnapshot: mocks.snapshot, readAttendanceV2SelfMonthHeads: mocks.heads,
}));
vi.mock('./actuals/selfVerifiedActualsPorts', () => ({ selfVerifiedActualsPorts: { permitted: mocks.runtimePermitted, readWorkspace: mocks.workspace, readAdmission: mocks.verifiedAdmission } }));
vi.mock('./readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: mocks.workspace }));
vi.mock('@/features/attendance-v2/actual-source/selfActualSourceDay', () => ({
  readAttendanceV2SelfActualSourceDay: mocks.sourceDay,
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

const period = { startDate: '2028-02-01', endDate: '2028-02-29' };
const scope = { tenantId: 'self-workspace', organizationId: 'self-workspace', staffId: 'self-staff' };
const workspace = { organizationId: scope.organizationId, actorId: 'self-actor', sessionId: 'synthetic-workspace-session' };
const context = {
  organizationId: workspace.organizationId, actorId: workspace.actorId, staffId: scope.staffId, mode: 'formal', projection: 'current', modeVersion: 19, grantVersion: 12,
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
  mocks.sourceDay.mockResolvedValue({ status: 'unavailable' });
  mocks.verifiedAdmission.mockResolvedValue(null);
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
    expect(mocks.sourceDay).not.toHaveBeenCalled();
  });

  it('authorizes only the stored verified workspace and passes the exact admitted context to both reads', async () => {
    render(await SelfAttendancePage(props));
    expect(screen.queryByText('2時間0分')).toBeNull();
    expect(screen.getByText(/実働と時間外の表示を保留しています/)).toBeTruthy();
    expect(mocks.selfContext).toHaveBeenCalledExactlyOnceWith({ organizationId: 'self-workspace', projection: 'current' });
    expect(mocks.snapshot).toHaveBeenCalledExactlyOnceWith(context, period);
    expect(mocks.heads).toHaveBeenCalledExactlyOnceWith(context, period);
    expect(mocks.verifiedAdmission).toHaveBeenCalledExactlyOnceWith('self-workspace', '2028-02-01');
    expect(mocks.workspace).toHaveBeenCalledTimes(4);
    expect(mocks.sourceDay).not.toHaveBeenCalled();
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

  const requested = (sourceDate: string | string[]) => ({ searchParams: Promise.resolve({
    month: '2028-02', sourceDate, actorId: 'ignored', organizationId: 'ignored', staffId: 'ignored',
  }) });

  it.each([{ sourceDate: '2028-02-30' }, { sourceDate: '2028-03-01' }, { sourceDate: ['2028-02-01', '2028-02-02'] }])(
    'rejects invalid, out-of-month or duplicate day inputs before any lookup', async ({ sourceDate }) => {
      await expect(SelfAttendancePage(requested(sourceDate))).rejects.toThrow('synthetic_not_found');
      expect(mocks.workspace).not.toHaveBeenCalled();
      expect(mocks.sourceDay).not.toHaveBeenCalled();
    },
  );

  it('checks one explicitly selected JST day for the authenticated subject and does not serialize the comparison receipt', async () => {
    mocks.sourceDay.mockResolvedValueOnce({ status: 'held', reason: 'attendance-approvals-unattested', comparisonOnly: {
      kind: 'v1-care-visits', visits: [{ reportId: 'synthetic-private-report', sourceRevisionId: 'synthetic-private-version',
        approvalBearingRevisionId: 'synthetic-private-approval', startSecond: 5, endSecond: 10 }],
      holdsVisitEvidence: false, completeAttendanceCoverage: false,
    } });
    const element = await SelfAttendancePage(requested('2028-02-29'));
    expect(mocks.sourceDay).toHaveBeenCalledExactlyOnceWith(context, '2028-02-29');
    expect(mocks.heads).toHaveBeenCalledExactlyOnceWith(context, period);
    render(element);
    expect(screen.getByText(/すべての勤務について必要な承認を確認できない/)).toBeTruthy();
    expect(screen.queryByText('0時間0分')).toBeNull();
    const serialized = JSON.stringify(element.props);
    for (const privateValue of ['synthetic-private-report', 'synthetic-private-version', 'synthetic-private-approval', 'synthetic-workspace-session']) {
      expect(serialized).not.toContain(privateValue);
    }
  });

  it('renders a single neutral source message when unconfigured or not observable', async () => {
    mocks.sourceDay.mockResolvedValueOnce({ status: 'held', reason: 'source-selection-unavailable' });
    render(await SelfAttendancePage(requested('2028-02-02')));
    expect(screen.getByText(/勤務の出典をまだ確認できません。事業所の勤怠担当者へ/)).toBeTruthy();
    expect(screen.getByLabelText(/^勤務日（日本時間）/).getAttribute('max')).toBe('2028-02-29');
    expect(screen.queryByRole('link', { name: /給与|他の職員|設定/ })).toBeNull();
    expect(screen.queryByText('0時間0分')).toBeNull();
  });

  it('does not consult the source after a workspace or session change, and does not return the result after grant loss', async () => {
    mocks.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: 'changed' });
    await expect(SelfAttendancePage(requested('2028-02-03'))).rejects.toThrow('synthetic_not_found');
    expect(mocks.sourceDay).not.toHaveBeenCalled();
    mocks.heads.mockResolvedValueOnce({ status: 'unavailable' });
    await expect(SelfAttendancePage(requested('2028-02-03'))).rejects.toThrow('synthetic_not_found');
    expect(mocks.sourceDay).toHaveBeenCalledOnce();
  });

  it('does not return a partial view or start the month recheck after the runtime stops in a day read', async () => {
    mocks.sourceDay.mockImplementationOnce(async () => {
      mocks.runtimePermitted.mockReturnValue(false);
      return { status: 'held', reason: 'attendance-approvals-unattested' };
    });
    await expect(SelfAttendancePage(requested('2028-02-03'))).rejects.toThrow('synthetic_not_found');
    expect(mocks.sourceDay).toHaveBeenCalledOnce();
    expect(mocks.heads).not.toHaveBeenCalled();
  });
});
