import 'server-only';
import type { CandidateReceipt, CheckPayrollAssignments, OrdinaryPayrollCandidateCase, PayrollCandidatePage } from './ordinaryPayrollCandidateReader';
import type { AssignmentGuard } from './payrollVerificationInbox';
import type { StatementAction, StatementDetail } from './statement';

export type PayrollPeriod = Readonly<{ start: string; end: string }>;
type Directory = Readonly<{
  cases: readonly OrdinaryPayrollCandidateCase[];
  previousCaseId: string | null;
  nextCaseId: string | null;
}>;
type StatementRead = Readonly<{
  binding: { caseId: string; workspace: string; deadline: number };
  detail: StatementDetail;
  action: Pick<StatementAction, 'stage' | 'progress'>;
}>;
type HeldReason = Extract<CandidateReceipt['view'], { status: 'held' }>['reason'];
type Evidence = { kind: 'held'; reason: HeldReason } |
  { kind: 'comparison' | 'calculated' | 'shortfall' | 'fractional' | 'unavailable' };
export type PeriodRow = OrdinaryPayrollCandidateCase & Readonly<{
  evidence: Evidence;
  statement: (PayrollPeriod & Pick<StatementAction, 'stage' | 'progress'>) | null;
}>;
type Ports = Readonly<{
  enabled(): boolean;
  statementsEnabled(): boolean;
  list(page: PayrollCandidatePage, check: CheckPayrollAssignments): Promise<Directory | null>;
  candidate(id: string, guard: AssignmentGuard): Promise<CandidateReceipt | null>;
  statement(id: string, guard: AssignmentGuard): Promise<StatementRead | null>;
}>;
export type PayrollPeriodDirectory = Omit<Directory, 'cases'> & { rows: readonly PeriodRow[] };

const limit = 4;
const slice = <T>(values: readonly T[], backwards: boolean) => backwards ? values.slice(-limit) : values.slice(0, limit);

function summarize(view: CandidateReceipt['view']): Evidence {
  if (view.status === 'held') return { kind: 'held', reason: view.reason };
  if (view.status === 'internal-comparison') return { kind: 'comparison' };
  if (view.reviewState === 'shortfall-held') return { kind: 'shortfall' };
  if (view.finalGrossYen === undefined &&
      BigInt(view.proposedGross.numeratorYen) % BigInt(view.proposedGross.denominator) !== BigInt(0)) return { kind: 'fractional' };
  return { kind: 'calculated' };
}

// Explicitly requested four-row view. The existing directory read brackets
// these independent authorized reads; no amount, grants or pins reach the UI.
// A calendar calculation key is never relabelled as a payroll period.
export async function readPayrollPeriodDirectory(p: Ports, page: PayrollCandidatePage): Promise<PayrollPeriodDirectory | null> {
  if (!p.enabled() || page.direction === 'entry') return null;
  const backwards = page.direction === 'before';
  const observations = new Map<string, { candidate: CandidateReceipt | null; statement: StatementRead | null }>();
  let checked = false;
  try {
    const directory = await p.list(page, async ({ caseIds, workspace, deadline }) => {
      let active = true;
      const guard: AssignmentGuard = observed => {
        if (observed !== workspace || deadline <= Date.now() || !p.enabled()) active = false;
        return active;
      };
      const ids = slice(caseIds, backwards);
      for (const id of ids) {
        if (!guard(workspace)) return;
        const candidate = await p.candidate(id, guard);
        if (!guard(workspace) || (candidate && (candidate.workspace !== workspace || candidate.caseId !== id))) return;
        const statement = p.statementsEnabled() ? await p.statement(id, guard) : null;
        if (!guard(workspace) || (statement && (statement.binding.workspace !== workspace || statement.binding.caseId !== id))) return;
        observations.set(id, { candidate, statement });
      }
      checked = guard(workspace);
    });
    if (!checked || !directory || !p.enabled()) return null;
    const cards = slice(directory.cases, backwards);
    if (!cards.length) return null;
    const rows = cards.map(card => {
      const observed = observations.get(card.caseId);
      const candidate = observed?.candidate;
      const statement = observed?.statement;
      // Both case reads can become unavailable independently. Never treat
      // an unavailable read, or an ordinary-calculation hold, as zero pay.
      const evidence: Evidence = candidate && candidate.deadline > Date.now() &&
        candidate.view.periodStart === card.periodStart && candidate.view.periodEndExclusive === card.periodEndExclusive
        ? summarize(candidate.view) : { kind: 'unavailable' };
      // A statement covering the linked calendar close key can begin in
      // the preceding month (e.g. Nov 16 – Dec 16 for a December key).
      const detail = statement && p.statementsEnabled() && statement.binding.deadline > Date.now() &&
        statement.detail.start <= card.periodStart && card.periodStart < statement.detail.end && statement.detail.end <= card.periodEndExclusive
        ? statement.detail : null;
      return { ...card, evidence, statement: detail && statement
        ? { start: detail.start, end: detail.end, stage: statement.action.stage, progress: statement.action.progress } : null };
    });
    const truncated = directory.cases.length > limit;
    return {
      rows,
      previousCaseId: (backwards && truncated) || directory.previousCaseId ? cards[0].caseId : null,
      nextCaseId: (!backwards && truncated) || directory.nextCaseId ? cards[cards.length - 1].caseId : null,
    };
  } catch { return null; }
}
