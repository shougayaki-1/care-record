/**
 * Issue #241 synthetic comparison only. No application or payroll code calls this.
 * Inputs must already represent one worker, one complete ordinary week, and
 * non-overlapping eligible work with breaks/holidays removed. Time attribution,
 * source coverage, identity, and institution rules must be settled upstream.
 */

import {
  measureAttributedOvertime as measureAttributedSyntheticOvertime,
  type AttributedOvertimeSpan as AttributedSyntheticSpan,
  type OrdinaryOvertimeComparison as SyntheticComparison,
  type OvertimeSpan as SyntheticSpan,
} from '../../src/features/attendance-v2/comparison-service/kernels/attributedOvertime';

export { measureAttributedSyntheticOvertime, type AttributedSyntheticSpan, type SyntheticSpan };

const DAY_SECONDS = 86_400;
const WEEK_DAYS = 7;

type SyntheticDay = Readonly<{ startSecond: number; work: readonly SyntheticSpan[] }>;
type SyntheticWeek = Readonly<{
  startSecond: number;
  days: readonly SyntheticDay[];
  coverage: 'complete' | 'incomplete';
  dailyLimitSeconds: number;
  weeklyLimitSeconds: number;
}>;
/** Arithmetic over normalized, synthetic half-open whole-second intervals. */
export function compareSyntheticOrdinaryOvertime(input: SyntheticWeek): SyntheticComparison {
  if (input.coverage !== 'complete') return { status: 'incomplete', reason: 'coverage' };
  const { startSecond, dailyLimitSeconds, weeklyLimitSeconds } = input;
  if (![dailyLimitSeconds, weeklyLimitSeconds].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    return { status: 'incomplete', reason: 'thresholds' };
  }
  if (!Number.isSafeInteger(startSecond) || !Number.isSafeInteger(startSecond + WEEK_DAYS * DAY_SECONDS)) {
    return { status: 'incomplete', reason: 'day-boundaries' };
  }
  const days = [...input.days].sort((a, b) => a.startSecond - b.startSecond);
  if (days.length !== WEEK_DAYS || days.some((day, i) => day.startSecond !== startSecond + i * DAY_SECONDS)) {
    return { status: 'incomplete', reason: 'day-boundaries' };
  }

  const work: AttributedSyntheticSpan[] = [];
  for (const day of days) {
    const dayWork = [...day.work];
    if (dayWork.some((span) =>
      !Number.isSafeInteger(span.startSecond) || !Number.isSafeInteger(span.endSecond)
      || span.startSecond < day.startSecond || span.endSecond > day.startSecond + DAY_SECONDS
      || span.startSecond >= span.endSecond
    )) return { status: 'incomplete', reason: 'work-intervals' };
    dayWork.sort((a, b) => a.startSecond - b.startSecond);
    let previousEnd = day.startSecond;
    for (const span of dayWork) {
      if (span.startSecond < previousEnd) return { status: 'incomplete', reason: 'work-intervals' };
      previousEnd = span.endSecond;
      work.push({ ...span, workdayStartSecond: day.startSecond, comparisonWeekStartSecond: startSecond });
    }
  }
  return measureAttributedSyntheticOvertime(work, dailyLimitSeconds, weeklyLimitSeconds);
}
