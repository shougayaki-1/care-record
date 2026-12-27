import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareMonthReopen, reopenAttendanceMonth } from '../../../manualRevisionServer';

const db = vi.hoisted(() => ({ workspace: vi.fn(), reauthenticate: vi.fn(), rpc: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: db.rpc }) }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: db.reauthenticate }));
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: db.workspace }));

const id = (n: number) => '29100000-0000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const caseId = id(4);
const ticket = {
  status: 'ready', workDate: '2026-06-03', approvalVersion: 13, decisionId: id(5),
  oldSeconds: 3600, newSeconds: 0, periodStart: '2026-06-01', officeLabel: '合成事業所', workerLabel: '合成職員',
  reviewId: caseId, headVersion: 7, resultVersion: 8, canReauthenticateWithPassword: true, pin: 'a'.repeat(64),
};
const token = 'b'.repeat(43);
const reason = '合成訪問勤務の再確認';
const read = 'read_attendance_v2_month_reopen';
const confirm = 'confirm_attendance_v2_month_reopen';
const form = () => {
  const value = new FormData();
  value.set('reason', reason);
  value.set('password', 'synthetic');
  return value;
};

beforeEach(() => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  db.workspace.mockResolvedValue(workspace);
  db.reauthenticate.mockResolvedValue({ token });
  db.rpc.mockImplementation(async name => {
    if (name === read) return { data: ticket };
    if (name === confirm) return { data: { status: 'reopened', referenceId: id(6) } };
    throw new Error('unexpected RPC');
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it('binds a confirmed visit correction to non-work to the decision and rechecks before and after the proof', async () => {
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected an admitted ticket');
  expect(page.view).toMatchObject({ oldSeconds: 3600, newSeconds: 0 });
  expect(JSON.stringify(page.view)).not.toContain(ticket.pin);
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('reopened');
  expect(db.reauthenticate).toHaveBeenCalledExactlyOnceWith('synthetic', {
    organizationId: workspace.organizationId, decisionId: ticket.decisionId, reviewId: caseId,
  });
  expect(db.rpc.mock.calls).toEqual([
    ...Array(6).fill([read, { p_organization_id: workspace.organizationId, p_case_id: caseId }]),
    [confirm, { p_organization_id: workspace.organizationId, p_case_id: caseId, p_decision_id: ticket.decisionId,
      p_expected_pin: ticket.pin, p_proof: token, p_reason: reason }],
  ]);
  expect(await reopenAttendanceMonth(page.pin, 'reopened', form())).toBe('held');
  expect(db.reauthenticate).toHaveBeenCalledTimes(1);
});

it('never treats a missing value or a changed decision as the confirmation of non-work', async () => {
  db.rpc.mockResolvedValueOnce({ data: { ...ticket, newSeconds: null } });
  expect(await prepareMonthReopen(caseId)).toBeNull();
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected an admitted ticket');
  db.reauthenticate.mockImplementationOnce(async () => {
    db.rpc.mockResolvedValueOnce({ data: { ...ticket, approvalVersion: 14 } });
    return { token };
  });
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('held');
  expect(db.rpc.mock.calls.every(([name]) => name === read)).toBe(true);
});
