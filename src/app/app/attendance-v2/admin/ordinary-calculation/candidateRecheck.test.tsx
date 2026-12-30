// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requiredOrdinaryWindow, type OrdinaryCalculationFrame } from '@/features/attendance-v2/ordinary-calculation/calculateOrdinaryCandidate';
import { payrollCategories } from '@/features/attendance-v2/ordinary-payroll-candidate/calculateOrdinaryPayrollCandidate';
import { readActionResult } from '@/utils/actionResult';
import { renderCloseCase } from '../closing/closeCasesRoute';
import TimePage from './[caseId]/page';
import AmountPage from '../ordinary-payroll-candidate/[caseId]/page';

const api = vi.hoisted(() => ({ workspace: vi.fn(), rpc: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: api.workspace }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: api.rpc }) }));

const id = (n: number) => '45500000-0000-4000-8000-' + String(n).padStart(12, '0');
const workspace = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const caseId = id(4), periodStart = '2027-03-01', periodEndExclusive = '2027-04-01';
const expiresAt = '2099-01-01T00:00:00Z', pin = 'a'.repeat(64);
const timeRpc = 'read_attendance_v2_ordinary_calculation_case';
const amountRpc = 'read_attendance_v2_ordinary_payroll_candidate_case';
const ticketRpc = 'read_attendance_v2_month_close_case';
const enabled = 'CARE_RECORD_ATTENDANCE_V2_ENABLED';
const timeFlag = 'CARE_RECORD_ATTENDANCE_V2_ORDINARY_CALCULATION_ENABLED';
const amountFlag = 'CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED';
const expectedTime = { href: '/app/attendance-v2/admin/ordinary-calculation/' + caseId };
const expectedAmount = { href: '/app/attendance-v2/admin/ordinary-payroll-candidate/' + caseId };
const held = { status: 'held', caseId, periodStart, periodEndExclusive, expiresAt };
const timeHeld = { ...held, reason: 'actual', framePin: pin };
const amountHeld = { ...held, reason: 'actual', valuePin: pin };
let time: unknown, amount: unknown, ticket: unknown;
const page = () => TimePage({ params: Promise.resolve({ caseId }) });
const rpcNames = () => api.rpc.mock.calls.map(call => call[0]);

// Synthetic native projections only. The 35-day window includes April 1.
// One previously sealed shift is eight hours; no arithmetic or authorization
// is inferred from the held responses.
function restored(workedSeconds = 28800) {
  const { window } = requiredOrdinaryWindow(periodStart, periodEndExclusive, 1, 1)!;
  const days = Array.from({ length: (window.endSecond - window.startSecond) / 86400 },
    (_, i) => new Date((window.startSecond + i * 86400 + 32400) * 1000).toISOString().slice(0, 10));
  const startSecond = Date.parse('2027-03-31T09:00:00+09:00') / 1000;
  const span = { startSecond, endSecond: startSecond + workedSeconds };
  const frame: OrdinaryCalculationFrame = {
    caseId, periodStart, periodEndExclusive, window, framePin: pin, sealVersion: 11, sealedWorkedSeconds: workedSeconds,
    rule: { regime: 'ordinary', ruleVersion: 2, contextVersion: 3, weekStartsOn: 1,
      dailyLimitSeconds: 28800, weeklyLimitSeconds: 144000, nightWindow: { startSecond: 79200, endSecond: 18000 },
      monthlyOvertimePeriod: { startDay: 1 }, crossWeekAllocation: 'unresolved', payrollBoundaryAllocation: 'unresolved' },
    calendar: { scope: { employerId: 'synthetic', workerId: 'synthetic', calendarRevision: pin, ruleRevision: '2', scheduleRevision: pin },
      state: 'approved', days: days.map(dateJst => ({ dateJst, evidenceRef: 'day:' + dateJst, basis: 'fixed_weekday',
        statutoryHoliday: false, scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false })),
      adjustments: [] },
    actualDays: days.map(workDate => workDate === '2027-03-31'
      ? { workDate, sourcePin: pin, sourceKind: 'manual', workedSeconds, explicitNonwork: false,
        duties: [{ dutyId: 'work', dutyVersion: '1:1', span, evidence: [{ reference: 'test', kind: 'confirmed-attendance', ...span }] }] }
      : { workDate, sourcePin: pin, sourceKind: 'confirmed-nonwork', workedSeconds: 0, explicitNonwork: true, duties: [] }),
    externalDays: days.map(workDate => ({ workDate, sourcePin: pin, kind: 'no-external-work' })),
  };
  const money = { sourceKind: 'internal', sourceFamily: 'legacy-manual', hourlyYen: '1600', roundingMode: 'none',
    statutory: payrollCategories.map((category, i) => {
      const rate = [2500, 5000, 3500, 2500][i];
      return { category, requiredBps: rate, proposedBps: rate };
    }), allowances: [], expenses: [] };
  return { time: { status: 'ready', frame, expiresAt }, amount: { status: 'ready', frame, expiresAt, valuePin: pin, money } };
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const name of [enabled, timeFlag, amountFlag]) vi.stubEnv(name, 'true');
  time = timeHeld;
  amount = amountHeld;
  ticket = { status: 'finalized' };
  api.workspace.mockResolvedValue(workspace);
  api.rpc.mockImplementation(async (name: string) => ({
    data: name === timeRpc ? time : name === amountRpc ? amount : name === ticketRpc ? ticket : null,
  }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('explicit same-case candidate checks', () => {
  it('opens the time detail alone, then checks both under separate grants, without passing numbers or proofs', async () => {
    const detail = await page();
    expect(rpcNames()).toEqual([timeRpc, timeRpc]);
    expect(JSON.stringify(detail.props)).not.toMatch(/workspace|deadline|framePin|valuePin|45500000/);
    const read = detail.props.recheckAction;
    api.rpc.mockClear();
    expect(await readActionResult(read({ caseId: id(99) }))).toEqual({ periodStart,
      time: { ...expectedTime, reason: 'actual' }, amount: { ...expectedAmount, state: 'held' } });
    expect(rpcNames()).toEqual([timeRpc, amountRpc, amountRpc, timeRpc]);
    expect(api.rpc.mock.calls.every(([, args]) => args.p_case_id === caseId &&
      args.p_organization_id === workspace.organizationId)).toBe(true);

    const current = restored();
    expect(current.time.frame.actualDays).toHaveLength(35);
    expect(current.time.frame.actualDays.some(d => d.workDate === '2027-04-01')).toBe(true);
    time = current.time;
    amount = { ...amountHeld, reason: 'value' };
    expect(await readActionResult(read())).toEqual({ periodStart, time: expectedTime, amount: { ...expectedAmount, state: 'held' } });
    amount = current.amount;
    expect(await readActionResult(read())).toEqual({ periodStart, time: expectedTime, amount: { ...expectedAmount, state: 'candidate' } });
    amount = { ...current.amount, money: { ...current.amount.money, sourceKind: 'external-confirmed' } };
    expect(await readActionResult(read())).toEqual({ periodStart, time: expectedTime, amount: { ...expectedAmount, state: 'comparison' } });
    expect(rpcNames().every(name => name === timeRpc || name === amountRpc)).toBe(true);
  });

  it('retains the shortfall warning even when the internal amount is only a comparison', async () => {
    const current = restored(32400);
    time = current.time;
    const read = (await page()).props.recheckAction;
    for (const sourceKind of ['internal', 'external-confirmed']) {
      const statutory = current.amount.money.statutory.map(line => ({ ...line, proposedBps: 0 }));
      amount = { ...current.amount, money: { ...current.amount.money, sourceKind, statutory } };
      expect(await readActionResult(read())).toEqual({ periodStart, time: expectedTime,
        amount: { ...expectedAmount, state: sourceKind === 'internal' ? 'candidate' : 'comparison', shortfall: true } });
    }
  });

  it('rejects individually stable receipts from different frames, including different seals and source pins', async () => {
    const current = restored();
    time = current.time;
    const read = (await page()).props.recheckAction;
    for (const change of [{ sealVersion: 12 }, { framePin: 'b'.repeat(64) }, { rule: { ...current.time.frame.rule, ruleVersion: 4 } }]) {
      amount = { ...current.amount, frame: { ...current.time.frame, ...change } };
      api.rpc.mockClear();
      expect(await readActionResult(read())).toBeNull();
      expect(rpcNames()).toEqual([timeRpc, amountRpc, amountRpc, timeRpc]);
    }
    // A rejected payroll observation cannot influence the admitted time view.
    const native = api.rpc.getMockImplementation()!;
    let payrollRead = false;
    api.rpc.mockImplementation(async name => {
      if (name === amountRpc && payrollRead) return { data: { status: 'denied' } };
      if (name === amountRpc) payrollRead = true;
      return native(name);
    });
    expect(await readActionResult(read())).toEqual({ periodStart, time: expectedTime });
  });

  it('does not infer payroll access, and drops the first result if time evidence changes during the independent read', async () => {
    const read = (await page()).props.recheckAction;
    amount = { status: 'denied' };
    expect(await readActionResult(read())).toEqual({ periodStart, time: { ...expectedTime, reason: 'actual' } });
    vi.stubEnv(amountFlag, 'false');
    api.rpc.mockClear();
    expect(await readActionResult(read())).toEqual({ periodStart, time: { ...expectedTime, reason: 'actual' } });
    expect(rpcNames()).toEqual([timeRpc, timeRpc]);
    vi.stubEnv(amountFlag, 'true');
    amount = amountHeld;
    const native = api.rpc.getMockImplementation()!;
    api.rpc.mockImplementation(async name => {
      if (name === amountRpc) time = { ...timeHeld, framePin: 'b'.repeat(64) };
      return native(name);
    });
    expect(await readActionResult(read())).toBeNull();
  });

  it.each([timeFlag, enabled])('discards the check before any calls with %s off', async flag => {
    const read = (await page()).props.recheckAction;
    api.rpc.mockClear();
    api.workspace.mockClear();
    vi.stubEnv(flag, 'false');
    expect(await readActionResult(read())).toBeNull();
    expect(api.rpc).not.toHaveBeenCalled();
    expect(api.workspace).not.toHaveBeenCalled();
  });

  it.each(['organizationId', 'sessionId', 'actorId'])('rejects a changed %s on retry', async field => {
    const read = (await page()).props.recheckAction;
    api.workspace.mockResolvedValueOnce({ ...workspace, [field]: id(8) });
    api.rpc.mockClear();
    expect(await readActionResult(read())).toBeNull();
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it('stops both reads on a transient switch before or during the payroll observation', async () => {
    const read = (await page()).props.recheckAction;
    const native = api.rpc.getMockImplementation()!;
    const other = { ...workspace, sessionId: id(8) };
    api.rpc.mockClear().mockImplementationOnce(async name => {
      api.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(other);
      return native(name);
    });
    expect(await readActionResult(read())).toBeNull();
    expect(rpcNames()).toEqual([timeRpc]);
    api.rpc.mockClear().mockImplementation(async name => {
      if (name === amountRpc) api.workspace.mockResolvedValueOnce(other);
      return native(name);
    });
    expect(await readActionResult(read())).toBeNull();
    expect(rpcNames()).toEqual([timeRpc, amountRpc]);
  });

  it('rejects an expired original admission even if a new receipt would be live', async () => {
    const read = (await page()).props.recheckAction;
    api.rpc.mockClear();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(expiresAt));
    expect(await readActionResult(read())).toBeNull();
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it('rejects a mismatched period, an inconsistent result or lost time access', async () => {
    const read = (await page()).props.recheckAction;
    amount = { ...amountHeld, periodEndExclusive: '2027-05-01' };
    expect(await readActionResult(read())).toBeNull();
    amount = restored().amount;
    expect(await readActionResult(read())).toBeNull();
    for (const change of [{ caseId: id(7) }, { periodStart: '2027-02-01' }, { expiresAt: '2020-01-01T00:00:00Z' }, { status: 'denied' }]) {
      time = { ...timeHeld, ...change };
      api.rpc.mockClear();
      expect(await readActionResult(read())).toBeNull();
      expect(rpcNames()).not.toContain(amountRpc);
    }
  });

  it('replaces the prior time breakdown, then removes links when another read fails', async () => {
    time = restored().time;
    render(await page());
    expect(screen.getByText('確認済み実働と通常の時間外候補')).toBeTruthy();
    time = timeHeld;
    const recheck = () => fireEvent.click(screen.getByRole('button', { name: '候補を再照合' }));
    recheck();
    expect(await screen.findByText(/時間の算定は保留中/)).toBeTruthy();
    expect(screen.queryByText('確認済み実働と通常の時間外候補')).toBeNull();
    expect(screen.getByRole('link', { name: '支給額の詳細を開く' }).getAttribute('href')).toBe(expectedAmount.href);
    time = null;
    recheck();
    expect(await screen.findByText(/現在の候補を確認できません/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /詳細を開く/ })).toBeNull();
    expect(screen.queryByText(/時間の算定は保留中/)).toBeNull();
  });

  it('follows the admitted time-to-amount detail link and displays the same period and supplied time basis', async () => {
    const current=restored();
    time=current.time;
    amount=current.amount;
    render(await page());
    fireEvent.click(screen.getByRole('button',{name:'候補を再照合'}));
    const next=await screen.findByRole('link',{name:'支給額の詳細を開く'});
    expect(next.getAttribute('href')).toBe(expectedAmount.href);
    const nextCaseId=next.getAttribute('href')!.split('/').at(-1)!;
    cleanup();
    api.rpc.mockClear();
    render(await AmountPage({params:Promise.resolve({caseId:nextCaseId})}));
    expect(screen.getByText('対象期間（日本時間）：2027-03-01 から 2027-04-01 の前日まで')).toBeTruthy();
    expect(screen.getByText('基本給算定に使用した確認済み実働')).toBeTruthy();
    expect(screen.getByRole('link',{name:'実働・基本給'}).getAttribute('href')).toBe('#candidate-worked');
    expect(screen.getByRole('link',{name:'法定割増・不足'}).getAttribute('href')).toBe('#candidate-premiums');
    expect(rpcNames()).toEqual([amountRpc,amountRpc]);
  });

  it('only rechecks the originally admitted candidate on a finalized ticket and drops it on reopening', async () => {
    amount = null;
    const closed = await renderCloseCase('month', caseId);
    expect(closed.props.action).toBeUndefined();
    expect(closed.props.navigation.amountHref).toBeUndefined();
    amount = amountHeld;
    api.rpc.mockClear();
    expect(await readActionResult(closed.props.recheckAction())).toEqual({ periodStart, time: { ...expectedTime, reason: 'actual' } });
    expect(rpcNames()).toEqual([ticketRpc, timeRpc, timeRpc, ticketRpc]);
    ticket = { status: 'held' };
    api.rpc.mockClear();
    expect(await readActionResult(closed.props.recheckAction())).toBeNull();
    expect(rpcNames()).toEqual([ticketRpc]);
    expect((await renderCloseCase('month', caseId)).props.recheckAction).toBeUndefined();
  });

  it('checks both original links inside the ticket reread, discarding them if the ticket changes', async () => {
    const closed = await renderCloseCase('month', caseId);
    const native = api.rpc.getMockImplementation()!;
    api.rpc.mockClear().mockImplementation(async name => {
      if (name === amountRpc) ticket = { status: 'held' };
      return native(name);
    });
    expect(await readActionResult(closed.props.recheckAction())).toBeNull();
    expect(rpcNames()).toEqual([ticketRpc, timeRpc, amountRpc, amountRpc, timeRpc, ticketRpc]);
  });

  it('can recheck only payroll from a ticket, and offers no check without either original admission', async () => {
    vi.stubEnv(timeFlag, 'false');
    const closed = await renderCloseCase('month', caseId);
    api.rpc.mockClear();
    expect(await readActionResult(closed.props.recheckAction())).toEqual({ periodStart, amount: { ...expectedAmount, state: 'held' } });
    expect(rpcNames()).toEqual([ticketRpc, amountRpc, amountRpc, ticketRpc]);
    amount = null;
    expect((await renderCloseCase('month', caseId)).props.recheckAction).toBeUndefined();
  });
});
