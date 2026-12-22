// #303: a read-only trace of independently approved whole-yen lines.
// The future authenticated adapter owns authorization, canonical item identities,
// the authoritative snapshot inventory, prior approvals, and policy interpretation.
const categories = {
  'wage-allowance': ['role', 'qualification', 'visit', 'cancellation', 'retention', 'vehicle', 'commute', 'custom'],
  expense: ['visit-travel', 'parking', 'commute', 'actual-cost'],
} as const;

type Classification = {
  [Kind in keyof typeof categories]: Readonly<{ kind: Kind; category: (typeof categories)[Kind][number] }>
}[keyof typeof categories];

type ReadPin = Readonly<{
  organizationId: string;
  employerId: string;
  subjectId: string;
  periodId: string;
  periodRevision: string;
  sourceSnapshot: string;
  approvalSnapshot: string;
  policyRevision: string;
}>;

type Line = Classification & Readonly<{
  recordId: string;
  recordRevision: string;
  // Canonical identity of this economic item, shared across submission paths and classifications.
  // Multiple distinct items (e.g. travel and parking) can refer to the same trip.
  itemId: string;
  sourceRef: string;
  sourceRevision: string;
  yen: number;
}>;
type Approval = Readonly<{ pin: ReadPin; approvalLineId: string; approvalRevision: string; line: Line }>;
type InputRow = Readonly<{ pin: ReadPin; line: Line; approval: Approval | null }>;

export type ApprovedAllocationAnchor = Readonly<{ pin: ReadPin; recordIds: readonly string[] }>;
export type ApprovedAllocationEvidence = Readonly<{
  pin: ReadPin;
  coverage: 'complete' | 'incomplete';
  rows: readonly InputRow[];
}>;

type TracedLine = Line & Readonly<{ approvalLineId: string; approvalRevision: string }>;
type Totals = Readonly<{ lines: readonly TracedLine[]; yen: number }>;
type Reason =
  | 'snapshot-mismatch'
  | 'incomplete-inventory'
  | 'unproved-line'
  | 'conflicting-record'
  | 'duplicate-item'
  | 'duplicate-approval-line'
  | 'unsafe-total';

type Trace =
  | Readonly<{ status: 'held'; reason: Reason }>
  | Readonly<{ status: 'traced'; wageAllowances: Totals; expenses: Totals }>;

const pinKeys = [
  'organizationId', 'employerId', 'subjectId', 'periodId', 'periodRevision',
  'sourceSnapshot', 'approvalSnapshot', 'policyRevision',
] as const;
const lineKeys = [
  'recordId', 'recordRevision', 'itemId', 'sourceRef', 'sourceRevision', 'kind', 'category', 'yen',
] as const;
const held = (reason: Reason): Trace => ({ status: 'held', reason });

function isKey(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

function samePin(expected: ReadPin, actual: ReadPin): boolean {
  return pinKeys.every(key => expected[key] === actual[key]);
}

function sameLine(a: Line, b: Line): boolean {
  return lineKeys.every(key => a[key] === b[key]);
}

function validLine(line: Line): boolean {
  const allowed: readonly string[] =
    line.kind === 'wage-allowance' ? categories['wage-allowance'] : line.kind === 'expense' ? categories.expense : [];
  return allowed.includes(line.category) && Number.isSafeInteger(line.yen) && line.yen >= 0
    && [line.recordId, line.recordRevision, line.itemId, line.sourceRef, line.sourceRevision].every(isKey);
}

function copyTracedLine(line: Line, approval: Approval): TracedLine {
  const { recordId, recordRevision, itemId, sourceRef, sourceRevision, yen } = line;
  const { approvalLineId, approvalRevision } = approval;
  const base = { recordId, recordRevision, itemId, sourceRef, sourceRevision, yen, approvalLineId, approvalRevision };
  return line.kind === 'wage-allowance'
    ? { ...base, kind: line.kind, category: line.category }
    : { ...base, kind: line.kind, category: line.category };
}

export function traceApprovedAllocations(
  anchor: ApprovedAllocationAnchor,
  evidence: ApprovedAllocationEvidence | null,
): Trace {
  if (evidence === null || !pinKeys.every(key => isKey(anchor.pin[key])) || !samePin(anchor.pin, evidence.pin)) {
    return held('snapshot-mismatch');
  }
  const expectedIds = new Set(anchor.recordIds);
  if (evidence.coverage !== 'complete' || expectedIds.size !== anchor.recordIds.length
      || !anchor.recordIds.every(isKey)) return held('incomplete-inventory');

  const records = new Map<string, TracedLine>();
  const items = new Set<string>();
  const approvalLines = new Set<string>();
  for (const row of evidence.rows) {
    const { line, approval } = row;
    if (!expectedIds.has(line.recordId)) return held('incomplete-inventory');
    if (!samePin(anchor.pin, row.pin) || (approval !== null && !samePin(anchor.pin, approval.pin))) {
      return held('snapshot-mismatch');
    }
    if (approval === null || !validLine(line) || !isKey(approval.approvalLineId) || !isKey(approval.approvalRevision)
        || !sameLine(line, approval.line)) return held('unproved-line');

    const existing = records.get(line.recordId);
    if (existing !== undefined) {
      // An identical retry is harmless; competing versions or approval lines are not.
      if (!sameLine(existing, line) || existing.approvalLineId !== approval.approvalLineId
          || existing.approvalRevision !== approval.approvalRevision) return held('conflicting-record');
      continue;
    }
    if (items.has(line.itemId)) return held('duplicate-item');
    if (approvalLines.has(approval.approvalLineId)) return held('duplicate-approval-line');
    items.add(line.itemId);
    approvalLines.add(approval.approvalLineId);
    records.set(line.recordId, copyTracedLine(line, approval));
  }
  if (records.size !== expectedIds.size) return held('incomplete-inventory');

  const wageLines: TracedLine[] = [];
  const expenseLines: TracedLine[] = [];
  let wageYen = 0;
  let expenseYen = 0;
  const ordered = [...records.values()].sort((a, b) => a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0);
  for (const line of ordered) {
    if (line.kind === 'wage-allowance') {
      wageYen += line.yen;
      wageLines.push(line);
    } else {
      expenseYen += line.yen;
      expenseLines.push(line);
    }
  }
  if (!Number.isSafeInteger(wageYen) || !Number.isSafeInteger(expenseYen)) return held('unsafe-total');

  return {
    status: 'traced',
    wageAllowances: { lines: wageLines, yen: wageYen },
    expenses: { lines: expenseLines, yen: expenseYen },
  };
}
