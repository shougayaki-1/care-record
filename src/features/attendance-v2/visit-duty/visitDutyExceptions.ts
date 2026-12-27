import { visitDutySourceCovered, type VisitDutySpan } from './visitDutyContract';
import type { VisitDutyVisibleRecord, VisitDutyVisibleSource } from './visitDutyWeb';

/** Read-only explanation of the current, already admitted daily snapshot.
 * This is not a durable exception ledger, a work classifier, or a new approval
 * rule. No interval is inferred to be work/rest; no amounts are calculated. */
export type VisitDutyExceptionCode =
  | 'source-partial' | 'not-submitted' | 'source-changed' | 'returned'
  | 'attestation-incomplete' | 'gap' | 'overlap' | 'boundary' | 'source-conflict'
  | 'confirmation-unavailable';
export type VisitDutyException = Readonly<{
  code: VisitDutyExceptionCode;
  spans?: readonly VisitDutySpan[];
}>;

/** Find holes and multiply covered ranges inside the supplied timeline.
 * No inference before/after it, no use of inferred visit gaps. */
export function visitDutyDiscontinuities(rows: readonly VisitDutySpan[]) {
  const edges = [...new Set(rows.flatMap(r => [r.startSecond, r.endSecond]))].sort((a, b) => a - b);
  const gap: VisitDutySpan[] = [], overlap: VisitDutySpan[] = [];
  for (let i = 1; i < edges.length; i++) {
    const startSecond = edges[i - 1], endSecond = edges[i];
    const count = rows.filter(r => r.startSecond <= startSecond && r.endSecond >= endSecond).length;
    const target = count === 0 ? gap : count > 1 ? overlap : null;
    if (!target) continue;
    const previous = target.at(-1);
    if (previous?.endSecond === startSecond) target[target.length - 1] = { startSecond: previous.startSecond, endSecond };
    else target.push({ startSecond, endSecond });
  }
  return { gap, overlap };
}

export function explainVisitDutyExceptions(source: VisitDutyVisibleSource, current: VisitDutyVisibleRecord | null): readonly VisitDutyException[] {
  const issues: VisitDutyException[] = [];
  if (source.status === 'partial') issues.push({ code: 'source-partial' });
  if (!current) return [...issues, { code: 'not-submitted' }];
  if (current.status === 'stale') issues.push({ code: 'source-changed' });
  if (current.status === 'returned') issues.push({ code: 'returned' });
  if (!current.complete) issues.push({ code: 'attestation-incomplete' });

  if (current.kind === 'work') {
    const { gap, overlap } = visitDutyDiscontinuities(current.intervals);
    if (gap.length) issues.push({ code: 'gap', spans: gap });
    if (overlap.length) issues.push({ code: 'overlap', spans: overlap });
    const first = current.intervals[0], last = current.intervals.at(-1);
    if (first?.kind !== 'work' || last?.kind !== 'work' || first?.startSecond === 0 || last?.endSecond === 86400) {
      issues.push({ code: 'boundary' });
    }
  }

  // A positive contradiction is visible even for a partial source. Conversely,
  // only compare complete coherent declarations against an observed source:
  // incomplete/overlapping data cannot prove a missing service range.
  if (current.kind === 'no-work' && source.intervals.length > 0) {
    issues.push({ code: 'source-conflict' });
  } else if (source.status === 'observed' && current.complete && !issues.some(({ code }) =>
    code === 'gap' || code === 'overlap' || code === 'boundary' || code === 'source-changed')
    && !visitDutySourceCovered(source, current)) {
    issues.push({ code: 'source-conflict' });
  }
  if (current.status === 'pending' && !current.eligibleForConfirmation && issues.length === 0) {
    issues.push({ code: 'confirmation-unavailable' });
  }
  return issues;
}
