import { contiguousDuty, internalQuantityMatches,maxVisitDutyIntervals, type VisitDutyDeclaration, type VisitDutyInterval, type VisitDutySpan } from './visitDutyContract';
import type { VisitDutyVisibleRecord, VisitDutyVisibleSource } from './visitDutyWeb';

/** Subtract sorted, possibly overlapping half-open spans. The caller chooses
 * whether adjacent target rows must keep their category boundaries. */
function uncoveredVisitDutySpans(target: VisitDutySpan, cover: readonly VisitDutySpan[]): VisitDutySpan[] {
  const result: VisitDutySpan[] = [];
  let cursor = target.startSecond;
  for (const { startSecond, endSecond } of cover) {
    if (startSecond >= target.endSecond) break;
    if (startSecond > cursor) result.push({ startSecond: cursor, endSecond: startSecond });
    cursor = Math.max(cursor, endSecond);
    if (cursor >= target.endSecond) break;
  }
  if (cursor < target.endSecond) result.push({ startSecond: cursor, endSecond: target.endSecond });
  return result;
}

// Caller checks the applicable declaration or confirmed source before comparison.
// Keep category boundaries even when two work intervals touch.
export function workOutsideVisitSpans(intervals: readonly VisitDutyInterval[], visits: readonly VisitDutySpan[]) {
  return intervals.flatMap(interval => interval.kind === 'work'
    ? uncoveredVisitDutySpans(interval, visits).map(span => ({ ...interval, ...span })) : []);
}

// Both source and declaration contracts guarantee ascending starts.
// Retain only clock boundaries and count a repeated observation once.
function union(rows: readonly VisitDutySpan[]) {
  const result: VisitDutySpan[] = [];
  for (const { startSecond, endSecond } of rows) {
    const last = result.at(-1);
    if (last && startSecond <= last.endSecond) last.endSecond = Math.max(last.endSecond, endSecond);
    else result.push({ startSecond, endSecond });
  }
  return result;
}

/** Explain the two directions of an existing visitDutySourceCovered mismatch.
 * Never infer that missing observations prove missing work or a break. */
export function visitDutyConflictDetails(
  source: VisitDutyVisibleSource,
  declaration: VisitDutyDeclaration & Partial<Pick<VisitDutyVisibleRecord, 'status'>>,
) {
  if (source.status !== 'observed' || !declaration.complete || declaration.status === 'stale') return null;
  const rows = declaration.intervals;
  if (declaration.kind === 'work' && (!contiguousDuty(rows) ||
      rows[0].startSecond === 0 || rows.at(-1)?.endSecond === 86400)) return null;
  const visits = union(source.intervals);
  const work = rows.filter(row => row.kind === 'work');
  const service = union(rows.filter(row => row.category === 'service'));
  const outsideWork = visits.flatMap(visit => uncoveredVisitDutySpans(visit, work));
  const outsideVisits = service.flatMap(row => uncoveredVisitDutySpans(row, visits));
  return outsideWork.length || outsideVisits.length ? { outsideWork, outsideVisits } : null;
}

// Preserve both original observations for review. Only the editable draft
// removes overlap. A gap stays empty and a discrepancy requires a breakdown.
export function initialDutyFromRecords(source: VisitDutyVisibleSource): VisitDutyInterval[] {
  if (source.status !== 'observed' || !source.internal?.length ||
      source.internal.some(r => !internalQuantityMatches(r.endSecond-r.startSecond,r.declaredSeconds))) return [];
  const visits = union(source.intervals);
  const internal = union([...source.internal].sort((a, b) => a.startSecond - b.startSecond));
  const draft: VisitDutyInterval[] = [
    ...visits.map(span => ({ ...span, kind: 'work' as const, category: 'service' as const })),
    ...internal.flatMap(span => uncoveredVisitDutySpans(span, visits))
      .map(span => ({ ...span, kind: 'work' as const, category: 'internal' as const })),
  ].sort((a, b) => a.startSecond - b.startSecond);
  return draft.length <= maxVisitDutyIntervals ? draft : [];
}
