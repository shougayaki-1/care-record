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
const { workDate, approvalVersion, oldSeconds, newSeconds, ...scope } = ticket;
const changes = [
  { workDate, approvalVersion, oldSeconds, newSeconds },
  { workDate: '2026-06-30', approvalVersion: 17, oldSeconds: 0, newSeconds: 3600 },
];
function multiReads(count: number) {
  for (let i = 0; i < count; i++) db.rpc.mockResolvedValueOnce({ data: { ...scope, changes } });
}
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

it('confirms the whole month once and keeps every native approval reference off the display and form', async () => {
  multiReads(6);
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected an admitted ticket');
  expect(page.view).toEqual({
    periodStart: ticket.periodStart, officeLabel: ticket.officeLabel, workerLabel: ticket.workerLabel,
    canReauthenticateWithPassword: true, changes: [
      { workDate, oldSeconds, newSeconds }, { workDate: '2026-06-30', oldSeconds: 0, newSeconds: 3600 },
    ],
  });
  for (const key of ['changes', 'approvalVersion', 'workDate', 'pin', 'reason']) {
    const partial = form();
    partial.append(key, workDate);
    expect(await reopenAttendanceMonth(page.pin, 'idle', partial)).toBe('held');
  }
  expect(db.reauthenticate).not.toHaveBeenCalled();
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('reopened');
  expect(db.reauthenticate).toHaveBeenCalledExactlyOnceWith('synthetic', {
    organizationId: workspace.organizationId, decisionId: ticket.decisionId, reviewId: caseId,
  });
  expect(db.rpc.mock.calls).toEqual([
    ...Array(6).fill([read, { p_organization_id: workspace.organizationId, p_case_id: caseId }]),
    [confirm, { p_organization_id: workspace.organizationId, p_case_id: caseId, p_decision_id: ticket.decisionId,
      p_expected_pin: ticket.pin, p_proof: token, p_reason: reason }],
  ]);
});

it('holds the decision if reduced to one day or if only the last approval changed while reauthenticating', async () => {
  multiReads(2);
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected an admitted ticket');
  // The original single-day reply is valid in isolation and has the same first day.
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('held');
  expect(db.reauthenticate).not.toHaveBeenCalled();
  multiReads(3);
  db.rpc.mockResolvedValueOnce({ data: { ...scope, changes: [changes[0], { ...changes[1], approvalVersion: 18 }] } });
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('held');
  expect(db.reauthenticate).toHaveBeenCalledOnce();
  expect(db.rpc.mock.calls.every(([name]) => name === read)).toBe(true);
});

it.each([1, 2])('binds all %i approved recovery days to the new decision and returns a distinct receipt', async count => {
  const recovery = { ...scope, recovery: true, changes: changes.slice(0, count) };
  db.rpc.mockImplementation(async name => name === read ? { data: recovery }
    : { data: { status: 'recovered', referenceId: recovery.decisionId } });
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected a recovery');
  expect(page.view).toMatchObject({ recovery: true, changes: recovery.changes.map(c => ({
    workDate: c.workDate, oldSeconds: c.oldSeconds, newSeconds: c.newSeconds,
  })) });
  expect(JSON.stringify(page.view)).not.toContain('approvalVersion');
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('recovered');
  expect(db.rpc).toHaveBeenLastCalledWith(confirm, expect.objectContaining({ p_decision_id: recovery.decisionId }));
});

it.each([{ status: 'reopened', referenceId: id(6) }, { status: 'recovered', referenceId: id(6) }])(
  'does not attribute a different result to a recovery', async receipt => {
    db.rpc.mockImplementation(async name => name === read ? { data: { ...scope, changes, recovery: true } } : { data: receipt });
    const page = await prepareMonthReopen(caseId);
    if (page?.status !== 'ready') throw Error('expected a recovery');
    expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('unknown');
  });

it('requires a new review when the recovery generation changes even if the totals stay the same', async () => {
  const recovery = { ...scope, changes, recovery: true };
  db.rpc.mockResolvedValue({ data: recovery });
  const page = await prepareMonthReopen(caseId);
  if (page?.status !== 'ready') throw Error('expected a recovery');
  db.reauthenticate.mockImplementationOnce(async () => {
    db.rpc.mockResolvedValue({ data: { ...recovery, decisionId: id(12), pin: 'c'.repeat(64) } });
    return { token };
  });
  expect(await reopenAttendanceMonth(page.pin, 'idle', form())).toBe('held');
  expect(db.rpc.mock.calls.every(([name]) => name === read)).toBe(true);
});
