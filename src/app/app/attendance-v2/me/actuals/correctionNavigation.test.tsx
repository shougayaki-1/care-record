// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Actuals from './page';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), workspace: vi.fn(), enabled: vi.fn(), visit: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.enabled }));
vi.mock('@/features/attendance-v2/visit-duty/visitDutyPorts', () => ({ readVisitDutyNavigation: mocks.visit }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: vi.fn() }));
vi.mock('../readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: mocks.workspace }));
afterEach(cleanup);

const workspace = {
  actorId: '31000000-0000-4000-8000-000000000001', organizationId: '31000000-0000-4000-8000-000000000002',
  sessionId: '31000000-0000-4000-8000-000000000003',
};
const month = '2028-02';
const date = month + '-29';
const admission = { month, modeVersion: 4, grantVersion: 18 };
const startSecond = Date.parse(date + 'T18:00:00+09:00') / 1000;
const receipt = {
  status: 'ready', state: 'remanded', workDate: date, caseId: '31000000-0000-4000-8000-000000000004',
  sourceRevision: 11, version: 21, modeVersion: 4, policyVersion: 8, scope: { grantVersion: 12, bindingVersion: 13 },
  previousApprovedSeconds: 7200, proposedSeconds: 3600,
  intervals: [{ kind: 'work', startSecond, endSecond: startSecond + 3600 }],
  reason: '合成の差戻し理由', canSubmit: true, canWithdraw: false, canReview: false, workerLabel: null,
};
const pending = { ...receipt, state: 'pending', canSubmit: false, canWithdraw: true };
const selected = { date, state: 'remanded', previousApprovedSeconds: 7200 };
const query = { searchParams: Promise.resolve({ month, date }) };
const corrections = () => mocks.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_manual_revision');

function provide(day: object, response: unknown, selectedDate: string | null = date) {
  mocks.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === 'read_attendance_v2_self_verified_actuals_admission') {
      return { data: args.p_period_start === month + '-01' ? admission : null };
    }
    if (name === 'read_attendance_v2_self_verified_actuals') {
      return { data: {
        status: 'available', month, asOf: date, selectedDate, days: [
          ...Array.from({ length: 28 }, (_, i) => ({
            date: month + '-' + String(i + 1).padStart(2, '0'), state: 'confirmed-nonwork', seconds: 0,
          })), day,
        ],
      } };
    }
    if (name === 'read_attendance_v2_manual_revision') return { data: response };
    throw Error('unexpected read');
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.mockResolvedValue(workspace);
  mocks.enabled.mockReturnValue(true);
});

it.each([
  [selected, receipt, '差戻しを確認して訂正する'],
  [{ ...selected, state: 'pending', seconds: 3600 }, pending, 'この日の訂正申請を確認する'],
] as const)('links the exact admitted day to its own correction without the receipt (%s)', async (day, response, label) => {
  provide(day, response);
  const page = await Actuals(query);
  render(page);
  expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe('/app/attendance-v2/me/manual/2028-02-29/revision');
  expect(corrections()).toEqual(Array(2).fill(['read_attendance_v2_manual_revision', {
    p_organization_id: workspace.organizationId, p_work_date: date,
  }]));
  expect(mocks.visit).not.toHaveBeenCalled();
  for (const secret of [workspace.sessionId, receipt.reason, receipt.caseId, 'intervals', 'grantVersion']) {
    expect(JSON.stringify(page.props)).not.toContain(secret);
  }
});

it('keeps the month without the link when the correction is not available or has changed', async () => {
  for (const response of [null, pending, { ...receipt, canSubmit: false, heldForReseal: true },
    { ...receipt, modeVersion: 5 }, { ...receipt, previousApprovedSeconds: 7100 }, { ...receipt, workDate: '2028-02-28' }]) {
    provide(selected, response);
    const page = await Actuals(query);
    expect(page.props.correctionDate).toBeUndefined();
    expect(page.props.result.selectedDate).toBe(date);
  }
  provide({ ...selected, state: 'pending', seconds: 3599 }, pending);
  expect((await Actuals(query)).props.correctionDate).toBeUndefined();
});

it('does not probe the whole month, a verified day, or an inactive feature', async () => {
  provide(selected, receipt, null);
  await Actuals({ searchParams: Promise.resolve({ month }) });
  provide({ date, state: 'verified-work', seconds: 7200 }, receipt);
  await Actuals(query);
  mocks.enabled.mockReturnValue(false);
  await expect(Actuals(query)).rejects.toThrow('not found');
  expect(corrections()).toHaveLength(0);
});

it('stops before reading corrections when the authenticated session changes', async () => {
  provide(selected, receipt);
  const other = { ...workspace, sessionId: '31000000-0000-4000-8000-000000000005' };
  mocks.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
    .mockResolvedValueOnce(other);
  await expect(Actuals(query)).rejects.toThrow('not found');
  expect(corrections()).toHaveLength(0);
});

it.each([1, 2])('rejects a transient session mismatch after correction read %i even if the original session returns', async count => {
  provide(selected, receipt);
  for (let i = 0; i < 3 + count; i++) mocks.workspace.mockResolvedValueOnce(workspace);
  mocks.workspace.mockResolvedValueOnce({ ...workspace, sessionId: '31000000-0000-4000-8000-000000000005' });
  await expect(Actuals(query)).rejects.toThrow('not found');
  expect(corrections()).toHaveLength(count);
});

it('keeps the authorized month but hides navigation when only the correction version changed', async () => {
  provide(selected, receipt);
  const read = mocks.rpc.getMockImplementation()!;
  mocks.rpc.mockImplementation(async (name, args) => {
    if (name === 'read_attendance_v2_manual_revision' && corrections().length === 2) {
      return { data: { ...receipt, version: receipt.version + 1 } };
    }
    return read(name, args);
  });
  const page = await Actuals(query);
  expect(page.props.correctionDate).toBeUndefined();
  expect(page.props.result.selectedDate).toBe(date);
  expect(corrections()).toHaveLength(2);
});
