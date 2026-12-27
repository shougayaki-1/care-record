import type { SchedulePlan } from '@/features/attendance-v2/schedule/versionedScheduleContract';

type Span = SchedulePlan['intervals'][number];

// The reader validates sorted, non-overlapping, day-relative intervals.
// Compare coverage, so an extra boundary inside a shift is not a time change.
function difference(source: readonly Span[], covered: readonly Span[]) {
  const result: Span[] = [];
  const append = (startSecond: number, endSecond: number) => {
    const last = result.at(-1);
    if (last?.endSecond === startSecond) last.endSecond = endSecond;
    else result.push({ startSecond, endSecond });
  };
  let index = 0;
  for (const span of source) {
    let cursor = span.startSecond;
    while (index < covered.length && covered[index].startSecond < span.endSecond) {
      const other = covered[index];
      if (cursor < other.startSecond) append(cursor, other.startSecond);
      cursor = Math.max(cursor, other.endSecond);
      if (other.endSecond > span.endSecond) break;
      index++;
    }
    if (cursor < span.endSecond) append(cursor, span.endSecond);
  }
  return result;
}

export function confirmedPlanChanges(first: SchedulePlan, latest: SchedulePlan) {
  const added = difference(latest.intervals, first.intervals);
  const removed = difference(first.intervals, latest.intervals);
  return { added, removed, changed: first.kind !== latest.kind || added.length > 0 || removed.length > 0 };
}
