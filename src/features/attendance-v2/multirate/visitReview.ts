import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  allocationValueWeb, AllocationValueLineView, ClaimPage, ClaimScopeGuard,
} from '@/app/app/attendance-v2/admin/allocation-value-policy/allocationValueWeb';
import type { MultirateCandidate } from './multirateReader';

const key = z.uuid().regex(/^[a-f0-9-]+$/u);
export const visitReviewQuery = z.strictObject({ after: key.optional(), visit: key.optional(), coverage: z.literal('month').optional() })
  .refine(q => !q.coverage || (!q.visit && !q.after));
export type VisitReviewRequest = Readonly<{
  query: z.infer<typeof visitReviewQuery>;
  enabled: () => boolean;
  reader: Pick<ReturnType<typeof allocationValueWeb>, 'readClaimsInScope' | 'readLineInScope'>;
}>;

type Line = MultirateCandidate['candidate']['lines'][number];
type VisitChoice = Readonly<{ index: number; claimId: string }>;
type VisitComparison = VisitChoice & (Readonly<{
  status: 'ready';
  rateYen: string;
  amount: { numerator: string; denominator: string };
  agrees: boolean;
}> | Readonly<{ status: 'held'; reason: 'source-version' | 'source-selection' | 'policy' | 'quantity' }>);

// Only opaque receipt numbers from the independently authorized page are
// eligible. Never join on labels, line position, or a short display reference.
export type VisitReview = Readonly<{
  after: string | null;
  next: string | null;
  choices: VisitChoice[];
  comparison: VisitComparison | null;
}>;

function eligible(line: Line) {
  return line.sourceOrigin === 'native-visit-claim' && line.quantityOrigin === 'confirmed-native-visit-claim'
    && line.kind === 'allowance' && line.unit === 'visit' && line.quantity === 1 && line.sourceKind === 'calculated'
    && line.rateYen !== null && line.rules.length > 0 && line.selected && line.decision === 'selected';
}

function normalizedRate(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return whole + '.' + fraction.replace(/0+$/u, '');
}

function pageChoices(result: MultirateCandidate, page: ClaimPage, after: string | null) {
  const { caseId, periodFrom, periodUntil, candidate: { lines } } = result;
  if (page.closeCaseId !== caseId || page.periodFrom !== periodFrom || page.periodUntil !== periodUntil
    || page.tasks.some((task, i) => task.claimId <= (i ? page.tasks[i - 1].claimId : after ?? ''))) return null;
  const choices: VisitChoice[] = [];
  for (const task of page.tasks) {
    if (task.kind !== 'allowance' || task.unit !== 'visit') continue;
    // 54002 uses attendance_v2_month_close_hash(x->'sourceRef'), i.e. the
    // full SHA-256 of a JSON string containing the canonical receipt UUID.
    const ref = createHash('sha256').update(JSON.stringify(task.claimId)).digest('hex');
    const index = lines.findIndex(line => line.sourceRef === ref);
    if (index < 0 || lines.some((line, i) => i !== index && line.sourceRef === ref)) continue;
    const line = lines[index];
    if (eligible(line) && line.date === task.workDate && line.label === task.itemLabel) {
      choices.push({ index, claimId: task.claimId });
    }
  }

  return choices;
}

function compare(result: MultirateCandidate, chosen: VisitChoice, claim: AllocationValueLineView): VisitComparison | null {
  const line = result.candidate.lines[chosen.index];
  if (claim.claimId !== chosen.claimId || claim.closeCaseId !== result.caseId
    || claim.periodFrom !== result.periodFrom || claim.periodUntil !== result.periodUntil || claim.workDate !== line.date
    || claim.itemLabel !== line.label || claim.kind !== 'allowance' || claim.unit !== 'visit') return null;
  if (claim.status === 'held') return { ...chosen, status: 'held', reason: claim.reason };
  if (claim.operand !== '1') return { ...chosen, status: 'held', reason: 'quantity' };
  if (claim.unitYen === null || line.rateYen === null) return null;
  const amount = { numerator: claim.amount.numeratorYen, denominator: claim.amount.denominator };
  const agrees = normalizedRate(line.rateYen) === normalizedRate(claim.unitYen)
    && BigInt(amount.numerator) * BigInt(line.exactYen.denominator)
      === BigInt(line.exactYen.numerator) * BigInt(amount.denominator);
  return { ...chosen, status: 'ready', amount, rateYen: claim.unitYen, agrees };
}

type ReviewReceipt = VisitReview & Readonly<{
  deadline: number; chosen: VisitChoice | undefined; detailDeadline: number | undefined;
}>;

export async function readVisitReview(
  result: MultirateCandidate, request: VisitReviewRequest, guard: ClaimScopeGuard,
): Promise<ReviewReceipt | null> {
  const { reader, query, enabled } = request;
  if (!enabled() || !result.candidate.lines.some(eligible)) return null;
  const after = query.after ?? null;
  const selected: { detail?: Awaited<ReturnType<typeof reader.readLineInScope>> } = {};
  async function checkDetail(first: ClaimPage) {
    // Only an ID from the independently authorized page can reach the detail RPC.
    const chosen = pageChoices(result, first, after)?.find(c => c.claimId === query.visit);
    if (chosen && !guard.lost && enabled()) {
      selected.detail = await reader.readLineInScope(result.caseId, chosen.claimId, guard);
    }
  }
  // One #303 page per request. An empty intersection can have a continuation.
  const page = await reader.readClaimsInScope(result.caseId, after, guard, query.visit ? checkDetail : undefined);
  if (!page || guard.lost || !enabled() || page.deadline <= Date.now() || page.workspace !== guard.expectedWorkspace) return null;
  const choices = pageChoices(result, page, after);
  if (!choices) return null;
  const chosen = choices.find(c => c.claimId === query.visit);
  const { detail } = selected;
  return {
    deadline: page.deadline, after, next: page.nextCursor, choices, chosen, detailDeadline: detail?.deadline,
    comparison: chosen && detail ? compare(result, chosen, detail.view) : null,
  };
}

// A denied or expired detail removes that choice only. The surrounding
// page has its own final authorization and can still serve the other visits.
export function currentVisitReview(receipt: ReviewReceipt | null): VisitReview | null {
  if (!receipt || !(receipt.deadline > Date.now())) return null;
  const { after, next, chosen } = receipt;
  const comparison = receipt.detailDeadline && receipt.detailDeadline > Date.now() ? receipt.comparison : null;
  const choices = chosen && !comparison ? receipt.choices.filter(c => c.claimId !== chosen.claimId) : receipt.choices;
  if (chosen && !choices.length && !next) return null;
  return { after, next, choices, comparison };
}
