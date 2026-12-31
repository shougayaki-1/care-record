import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { readPayrollPeriodDirectory } from './payrollPeriodDirectory';
import type { CandidateReceipt, CheckPayrollAssignments, PayrollCandidatePage } from './ordinaryPayrollCandidateReader';
import type { AssignmentGuard } from './payrollVerificationInbox';
import { yenScale, statementDetail } from './statement';

const workspace = 'synthetic-active-workspace';
const deadline = () => Date.now() + 60000;
const makeCard = (i: number) => ({
  caseId: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), workerLabel: '合成職員' + i,
  periodStart: '2027-01-01', periodEndExclusive: '2027-02-01',
});
const cards = Array.from({ length: 8 }, (_, i) => makeCard(i + 1));
const fixture = statementDetail.parse({
  start: '2026-12-16', end: '2027-01-16', calculation: 'ordinary', rounding: 'none',
  seal: 17, worked: 36000, leave: 0, daily: 7200, weekly: 0, over60: 0, gross: 16800,
  lines: [
    { label: '基本給', kind: 'base-pay', day: null, unit: 'hour', quantity: 36000, rate: '1600', supplied: false,
      units: String(BigInt(16000) * yenScale) },
    { label: '時間外', kind: 'statutory-premium', day: null, unit: 'hour', quantity: 7200, rate: '400', supplied: false,
      units: String(BigInt(800) * yenScale) },
  ],
});
function build() {
  const candidate = vi.fn(async (id: string, guard: AssignmentGuard): Promise<CandidateReceipt | null> =>
    guard(workspace) ? ({
      caseId: id, workspace, deadline: deadline(), sealVersion: null,
      view: { status: 'held', reason: 'value', periodStart: '2027-01-01', periodEndExclusive: '2027-02-01' },
    }) : null);
  const statement = vi.fn(async (id: string, guard: AssignmentGuard) => id === cards[0].caseId && guard(workspace) ? ({
    binding: { caseId: id, workspace, deadline: deadline() }, detail: fixture, action: { stage: 'review' as const, progress: 'pending' as const },
  }) : null);
  const ports = {
    enabled: vi.fn(() => true), statementsEnabled: vi.fn(() => true),
    list: vi.fn(async (_: PayrollCandidatePage, check: CheckPayrollAssignments) => {
      await check({ caseIds: cards.map(x => x.caseId), workspace, deadline: deadline() });
      return { cases: cards, previousCaseId: null, nextCaseId: null };
    }),
    candidate, statement,
  };
  return ports;
}
describe('authorized payroll period presentation only', () => {
  it('derives mid-month payroll from the statement, not the calendar calculation key; each unavailable/held row remains isolated', async () => {
    const p = build();
    const result = await readPayrollPeriodDirectory(p, { direction: 'first' });
    expect(result?.rows).toHaveLength(4);
    expect(p.candidate).toHaveBeenCalledTimes(4);
    expect(p.statement).toHaveBeenCalledTimes(4);
    expect(result?.nextCaseId).toBe(cards[3].caseId);
    expect(result?.rows[0].statement).toEqual({
      start: '2026-12-16', end: '2027-01-16', stage: 'review', progress: 'pending',
    });
    expect(result?.rows[1]).toMatchObject({ statement: null, evidence: { kind: 'held', reason: 'value' } });
    expect(JSON.stringify(result)).not.toMatch(/16800|synthetic-active-workspace|deadline|sealVersion/u);
  });
  it('keeps the previous-page edge and never examines hidden directory rows', async () => {
    const p = build();
    const result = await readPayrollPeriodDirectory(p, { direction: 'before', anchorCaseId: makeCard(9).caseId });
    expect(result?.rows.map(x => x.caseId)).toEqual(cards.slice(-4).map(x => x.caseId));
    expect(result?.previousCaseId).toBe(cards[4].caseId);
    expect(p.candidate).toHaveBeenCalledTimes(4);
  });
  it('drops the whole combined read on a different workspace, even if the returned case is unavailable', async () => {
    const p = build();
    p.candidate.mockImplementationOnce(async (_id, guard) => { guard('different-session'); return null; });
    expect(await readPayrollPeriodDirectory(p, { direction: 'first' })).toBeNull();
    expect(p.statement).not.toHaveBeenCalled();
    p.statement.mockImplementationOnce(async (_id, guard) => { guard('different-organization'); return null; });
    expect(await readPayrollPeriodDirectory(p, { direction: 'first' })).toBeNull();
  });
  it('never turns a disabled or mismatched statement period into a calendar period', async () => {
    const p = build();
    p.statementsEnabled.mockReturnValue(false);
    const result = await readPayrollPeriodDirectory(p, { direction: 'first' });
    expect(p.statement).not.toHaveBeenCalled();
    expect(result?.rows.every(x => x.statement === null)).toBe(true);
    p.statementsEnabled.mockReturnValue(true);
    p.statement.mockImplementationOnce(async (id, guard) => guard(workspace) ? ({
      binding: { caseId: id, workspace, deadline: deadline() },
      detail: { ...fixture, start: '2027-01-16', end: '2027-02-16' },
      action: { stage: 'review', progress: 'pending' },
    }) : null);
    const next = await readPayrollPeriodDirectory(p, { direction: 'first' });
    expect(next?.rows[0].statement).toBeNull();
  });
  it('respects the authoritative directory second read discarding all observations', async () => {
    const p = build();
    p.list.mockImplementationOnce(async (_, check) => {
      await check({ caseIds: cards.map(c => c.caseId), workspace, deadline: deadline() });
      return null as never;
    });
    expect(await readPayrollPeriodDirectory(p, { direction: 'first' })).toBeNull();
  });
});
