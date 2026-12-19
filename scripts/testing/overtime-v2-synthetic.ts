/**
 * Issue #241 synthetic comparison only. No application or payroll code calls this.
 * Inputs must already represent one worker, one complete ordinary week, and
 * non-overlapping eligible work with breaks/holidays removed. Time attribution,
 * source coverage, identity, and institution rules must be settled upstream.
 */

export type SyntheticSpan = Readonly<{ startSecond: number; endSecond: number }>;
type SyntheticDay = Readonly<{ startSecond: number; work: readonly SyntheticSpan[] }>;
type SyntheticWeek = Readonly<{
  startSecond: number;
  days: readonly SyntheticDay[];
  coverage: 'complete' | 'incomplete';
  dailyLimitSeconds: number;
  weeklyLimitSeconds: number;
}>;
type Measure = { seconds: number; intervals: SyntheticSpan[] };
type SyntheticComparison =
  | { status: 'incomplete'; reason: 'coverage' | 'day-boundaries' | 'work-intervals' | 'thresholds' }
  | {
    status: 'comparison-only';
    worked: Measure;
    daily: Measure;
    independentWeekly: Measure;
    dailyWeeklyIntersection: Measure;
    dailyWeeklyUnion: Measure;
    additionalWeekly: Measure;
    ordinaryOvertimeCandidate: Measure;
  };

const DAY_SECONDS = 86_400;
const WEEK_DAYS = 7;

function append(intervals: SyntheticSpan[], startSecond: number, endSecond: number) {
  if (startSecond >= endSecond) return;
  const last = intervals.at(-1);
  if (last?.endSecond === startSecond) {
    intervals[intervals.length - 1] = { startSecond: last.startSecond, endSecond };
  } else {
    intervals.push({ startSecond, endSecond });
  }
}

function measure(intervals: SyntheticSpan[]): Measure {
  return {
    seconds: intervals.reduce((seconds, { startSecond, endSecond }) => seconds + (endSecond - startSecond), 0),
    intervals,
  };
}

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

  const worked: SyntheticSpan[] = [];
  const daily: SyntheticSpan[] = [];
  const independentWeekly: SyntheticSpan[] = [];
  const dailyWeeklyIntersection: SyntheticSpan[] = [];
  const dailyWeeklyUnion: SyntheticSpan[] = [];
  const additionalWeekly: SyntheticSpan[] = [];
  const ordinaryOvertimeCandidate: SyntheticSpan[] = [];
  let weekWork = 0;
  let weekExcludingDaily = 0;

  for (const day of days) {
    const work = [...day.work];
    if (work.some((span) =>
      !Number.isSafeInteger(span.startSecond) || !Number.isSafeInteger(span.endSecond)
      || span.startSecond < day.startSecond || span.endSecond > day.startSecond + DAY_SECONDS
      || span.startSecond >= span.endSecond
    )) return { status: 'incomplete', reason: 'work-intervals' };
    work.sort((a, b) => a.startSecond - b.startSecond);
    let dayWork = 0;
    let previousEnd = day.startSecond;
    for (const { startSecond: start, endSecond: end } of work) {
      // Unresolved overlaps are not guessed (and are never counted twice).
      if (start < previousEnd) return { status: 'incomplete', reason: 'work-intervals' };
      previousEnd = end;
      const length = end - start;
      const dailyStart = start + Math.min(length, Math.max(0, dailyLimitSeconds - dayWork));
      const independentStart = start + Math.min(length, Math.max(0, weeklyLimitSeconds - weekWork));
      const eligibleLength = dailyStart - start;
      const additionalStart = start + Math.min(eligibleLength, Math.max(0, weeklyLimitSeconds - weekExcludingDaily));
      append(worked, start, end);
      append(daily, dailyStart, end);
      append(independentWeekly, independentStart, end);
      append(dailyWeeklyIntersection, Math.max(dailyStart, independentStart), end);
      append(dailyWeeklyUnion, Math.min(dailyStart, independentStart), end);
      append(additionalWeekly, additionalStart, dailyStart);
      append(ordinaryOvertimeCandidate, additionalStart, dailyStart);
      append(ordinaryOvertimeCandidate, dailyStart, end);
      dayWork += length;
      weekWork += length;
      weekExcludingDaily += eligibleLength;
    }
  }

  return {
    status: 'comparison-only',
    worked: measure(worked),
    daily: measure(daily),
    independentWeekly: measure(independentWeekly),
    dailyWeeklyIntersection: measure(dailyWeeklyIntersection),
    dailyWeeklyUnion: measure(dailyWeeklyUnion),
    additionalWeekly: measure(additionalWeekly),
    ordinaryOvertimeCandidate: measure(ordinaryOvertimeCandidate),
  };
}
