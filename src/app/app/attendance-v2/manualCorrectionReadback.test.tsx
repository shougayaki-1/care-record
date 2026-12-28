// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OwnCorrection from './me/manual/[workDate]/revision/page';
import ReviewCorrection from './initial-reviews/[caseId]/revision/page';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), permitted: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.permitted }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: vi.fn() }));
vi.mock('./me/readSelfAttendanceWorkspace', () => ({
  readSelfAttendanceActiveWorkspace: async () => ({ organizationId: 'org', actorId: 'actor', sessionId: 'session' }),
}));
vi.mock('./me/manual/ownDayReturn', () => ({
  readOwnManualDayReturn: async () => ({ state: 'unavailable' }),
  readOwnActualsDayReturn: async () => ({ state: 'unavailable' }),
}));

const workDate = '2028-02-29';
const caseId = '31100000-0000-4000-8000-000000000001';
const startSecond = Date.parse(workDate + 'T18:00:00+09:00') / 1000;
const receipt = {
  status: 'ready', state: 'pending', workDate, caseId, sourceRevision: 11, version: 21, modeVersion: 7, policyVersion: 8,
  scope: { grantVersion: 12, bindingVersion: 13 }, previousApprovedSeconds: 7200, proposedSeconds: 3600,
  intervals: [{ kind: 'work', startSecond, endSecond: startSecond + 3600 }],
  reason: '勤務終了時刻を訂正', canSubmit: false, canWithdraw: true, canReview: false, workerLabel: null,
};
const reviewer = { ...receipt, scope: { viewGrantVersion: 14, approveGrantVersion: 15 },
  workerLabel: '合成職員', canWithdraw: false, canReview: true };

beforeEach(() => {
  mocks.permitted.mockReset().mockReturnValue(true);
  mocks.rpc.mockReset().mockResolvedValue({ data: receipt, error: null });
});
afterEach(cleanup);

it('displays the exact own submission before withdrawal without accepting a reviewer projection or an inactive route', async () => {
  const props = { params: Promise.resolve({ workDate }) };
  render(await OwnCorrection(props));
  expect(screen.getByText('勤務：18:00:00 ～ 19:00:00')).toBeTruthy();
  expect(screen.getByText('直近承認版との差：1時間0分減少')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
  expect(mocks.rpc).toHaveBeenCalledTimes(4);
  expect(mocks.rpc).toHaveBeenCalledWith('read_attendance_v2_manual_revision', { p_organization_id: 'org', p_work_date: workDate });
  mocks.rpc.mockResolvedValueOnce({ data: reviewer, error: null });
  await expect(OwnCorrection(props)).rejects.toThrow('not found');
  mocks.permitted.mockReturnValue(false);
  mocks.rpc.mockClear();
  await expect(OwnCorrection(props)).rejects.toThrow('not found');
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('rechecks the approved baseline before acting and hides the old comparison when the version changes', async () => {
  mocks.rpc.mockResolvedValue({ data: reviewer, error: null });
  render(await ReviewCorrection({ params: Promise.resolve({ caseId }) }));
  expect(screen.getByText('直近承認版との差：1時間0分減少')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
  mocks.rpc.mockResolvedValueOnce({ data: { ...reviewer, version: 22, previousApprovedSeconds: 5400 }, error: null });
  fireEvent.click(screen.getByRole('button', { name: 'この訂正版を承認' }));
  expect((await screen.findByRole('alert')).textContent).toContain('再送せず');
  expect(screen.queryByText(/直近承認版との差/)).toBeNull();
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(Array(3).fill('read_attendance_v2_manual_revision'));
});

it('requires fresh confirmation when a new review action replaces the same case and visible details', async () => {
  const props = { params: Promise.resolve({ caseId }) };
  mocks.rpc.mockResolvedValue({ data: reviewer, error: null });
  const { rerender } = render(await ReviewCorrection(props));
  fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
  expect(screen.getByRole('button', { name: 'この訂正版を承認' })).toBeTruthy();

  const latest = { ...reviewer, version: 22 };
  mocks.rpc.mockResolvedValue({ data: latest, error: null });
  rerender(await ReviewCorrection(props));
  expect(screen.queryByRole('button', { name: 'この訂正版を承認' })).toBeNull();
  expect(screen.getByRole('button', { name: '承認を確認' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '差し戻しを確認' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '再確認してください' } });
  mocks.rpc.mockResolvedValue({ data: { ...latest, heldForReseal: true, canReview: false }, error: null });
  rerender(await ReviewCorrection(props));
  expect(screen.getByText(/この月は先に提出した訂正の確認か再締めが必要/)).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /承認|差し戻/ })).toBeNull();
  expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(Array(6).fill('read_attendance_v2_manual_revision'));
});

it('does not transfer a withdrawal reason to a new pending version for the same day', async () => {
  const props = { params: Promise.resolve({ workDate }) };
  const { rerender } = render(await OwnCorrection(props));
  fireEvent.click(screen.getByRole('button', { name: '取下げを確認' }));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '旧版への合成理由' } });
  mocks.rpc.mockResolvedValue({ data: { ...receipt, version: 22, proposedSeconds: 5400,
    intervals: [{ ...receipt.intervals[0], endSecond: startSecond + 5400 }] } });
  rerender(await OwnCorrection(props));
  expect(screen.getByText('勤務：18:00:00 ～ 19:30:00')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この訂正申請を取り下げる' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取下げを確認' }));
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  expect((screen.getByRole('button', { name: 'この訂正申請を取り下げる' }) as HTMLButtonElement).disabled).toBe(true);
  expect(mocks.rpc.mock.calls.every(([name]) => name === 'read_attendance_v2_manual_revision')).toBe(true);
});

it('uses the newly read remanded intervals instead of the previous local draft', async () => {
  const props = { params: Promise.resolve({ workDate }) };
  const remanded = { ...receipt, state: 'remanded', canWithdraw: false, canSubmit: true };
  mocks.rpc.mockResolvedValue({ data: remanded });
  const { rerender } = render(await OwnCorrection(props));
  fireEvent.change(screen.getByDisplayValue('19:00:00'), { target: { value: '19:15' } });
  fireEvent.change(screen.getByLabelText(/訂正理由/), { target: { value: '旧版のみ' } });
  mocks.rpc.mockResolvedValue({ data: { ...remanded, version: 22, proposedSeconds: 5400,
    intervals: [{ ...receipt.intervals[0], endSecond: startSecond + 5400 }] } });
  rerender(await OwnCorrection(props));
  expect(screen.getByDisplayValue('19:30:00')).toBeTruthy();
  expect(screen.queryByDisplayValue('旧版のみ')).toBeNull();
  expect(mocks.rpc.mock.calls.every(([name]) => name === 'read_attendance_v2_manual_revision')).toBe(true);
});
