/** #293 offline normalization of known, same-worker evidence for one explicitly
 * bounded synthetic duty. No provenance inference, entitlement, rate selection,
 * threshold calculation, persistence, or production caller.
 */
import type { SyntheticSpan } from './overtime-v2-synthetic';

const kinds = ['confirmed-attendance', 'confirmed-task', 'confirmed-break', 'planned-break'] as const;
type EvidenceKind = typeof kinds[number];
export type SyntheticDutyEvidence = SyntheticSpan & Readonly<{ reference: string; kind: EvidenceKind }>;
type Input = SyntheticSpan & Readonly<{
  dutyId: string;
  coverage: 'complete-synthetic' | 'incomplete';
  evidence: readonly SyntheticDutyEvidence[];
}>;
type Part = SyntheticSpan & Readonly<{
  dutyId: string;
  dutyStartSecond: number;
  kind: 'work' | 'confirmed-break' | 'unknown';
  attendanceReferences: readonly string[];
  activeReferences: readonly string[];
  breakReferences: readonly string[];
  plannedBreakReferences: readonly string[];
}>;

function valid({ startSecond, endSecond }: SyntheticSpan) {
  return [startSecond, endSecond, endSecond - startSecond].every(Number.isSafeInteger) && startSecond < endSecond;
}

/** A confirmed task interrupts a confirmed break; a gap or merely planned break
 * never supplies evidence. An attendance span is itself preconfirmed in this fixture.
 */
export function normalizeSyntheticDuty(input: Input) {
  const incomplete = (reason: 'coverage' | 'duty' | 'evidence' | 'conflicting-reference') =>
    ({ status: 'incomplete', reason } as const);
  if (input.coverage !== 'complete-synthetic') return incomplete('coverage');
  if (!valid(input) || typeof input.dutyId !== 'string' || !input.dutyId.trim()) return incomplete('duty');
  const seen = new Map<string, SyntheticDutyEvidence>();
  const edges = new Map<number, { starts: SyntheticDutyEvidence[]; ends: SyntheticDutyEvidence[] }>();
  function edge(at: number) {
    let event = edges.get(at);
    if (!event) { event = { starts: [], ends: [] }; edges.set(at, event); }
    return event;
  }
  edge(input.startSecond);
  edge(input.endSecond);
  for (const record of input.evidence) {
    if (!valid(record) || record.startSecond < input.startSecond || record.endSecond > input.endSecond
      || !kinds.includes(record.kind) || typeof record.reference !== 'string' || !record.reference.trim()) {
      return incomplete('evidence');
    }
    const previous = seen.get(record.reference);
    if (previous) {
      if (previous.startSecond !== record.startSecond || previous.endSecond !== record.endSecond
        || previous.kind !== record.kind) return incomplete('conflicting-reference');
      continue;
    }
    seen.set(record.reference, record);
    edge(record.startSecond).starts.push(record);
    edge(record.endSecond).ends.push(record);
  }

  const present: Record<EvidenceKind, Set<string>> = {
    'confirmed-attendance': new Set(), 'confirmed-task': new Set(), 'confirmed-break': new Set(), 'planned-break': new Set(),
  };
  const parts: Part[] = [];
  let workedSeconds = 0;
  let confirmedBreakSeconds = 0;
  let unknownSeconds = 0;
  let overlappingTaskSeconds = 0;
  let restInterruptedSeconds = 0;
  let plannedBreakUnconfirmedSeconds = 0;
  const sorted = [...edges.entries()].sort(([a], [b]) => a - b);
  for (let i = 0; i < sorted.length - 1; i++) {
    const [startSecond, { starts, ends }] = sorted[i];
    for (const record of ends) present[record.kind].delete(record.reference);
    for (const record of starts) present[record.kind].add(record.reference);
    const [endSecond] = sorted[i + 1];
    const task = present['confirmed-task'].size;
    const rest = present['confirmed-break'].size;
    const attendance = present['confirmed-attendance'].size;
    const planned = present['planned-break'].size;
    const kind = task > 0 ? 'work' : rest > 0 ? 'confirmed-break' : attendance > 0 ? 'work' : 'unknown';
    const seconds = endSecond - startSecond;
    if (kind === 'work') workedSeconds += seconds;
    else if (kind === 'confirmed-break') confirmedBreakSeconds += seconds;
    else unknownSeconds += seconds;
    if (task > 1) overlappingTaskSeconds += seconds;
    if (task > 0 && rest > 0) restInterruptedSeconds += seconds;
    if (planned > 0 && rest === 0) plannedBreakUnconfirmedSeconds += seconds;
    parts.push({ startSecond, endSecond, dutyId: input.dutyId, dutyStartSecond: input.startSecond, kind,
      attendanceReferences: [...present['confirmed-attendance']].sort(), activeReferences: [...present['confirmed-task']].sort(),
      breakReferences: [...present['confirmed-break']].sort(), plannedBreakReferences: [...present['planned-break']].sort() });
  }

  return { status: 'comparison-only' as const, dutyId: input.dutyId, dutyStartSecond: input.startSecond,
    parts, workedSeconds, confirmedBreakSeconds, unknownSeconds, overlappingTaskSeconds, restInterruptedSeconds,
    plannedBreakUnconfirmedSeconds };
}
