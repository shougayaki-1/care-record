export type OvertimeSpan = Readonly<{ startSecond: number; endSecond: number }>;
type Measure = { seconds: number; intervals: OvertimeSpan[] };
export type OrdinaryOvertimeComparison =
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

function append(intervals: OvertimeSpan[], startSecond: number, endSecond: number) {
  if (startSecond >= endSecond) return;
  const last = intervals.at(-1);
  if (last?.endSecond === startSecond) {
    intervals[intervals.length - 1] = { startSecond: last.startSecond, endSecond };
  } else {
    intervals.push({ startSecond, endSecond });
  }
}

function measure(intervals: OvertimeSpan[]): Measure {
  return {
    seconds: intervals.reduce((seconds, { startSecond, endSecond }) => seconds + (endSecond - startSecond), 0),
    intervals,
  };
}

export type AttributedOvertimeSpan = OvertimeSpan & Readonly<{
  workdayStartSecond: number;
  comparisonWeekStartSecond: number;
}>;

/** Daily portion of one verified work segment, or of a complete day when
 * only the net duration may be disclosed. No week or clock time is inferred. */
export function dailyExcessSeconds(seconds: number, dailyLimitSeconds: number, dayUsed = 0) {
  return seconds - Math.min(seconds, Math.max(0, dailyLimitSeconds - dayUsed));
}

/** Pure arithmetic. Callers must validate thresholds, coverage and ascending, non-overlapping eligible work. */
export function measureAttributedOvertime(
  work: readonly AttributedOvertimeSpan[], dailyLimitSeconds: number, weeklyLimitSeconds: number,
): Extract<OrdinaryOvertimeComparison, { status: 'comparison-only' }> {
  const worked: OvertimeSpan[] = [];
  const daily: OvertimeSpan[] = [];
  const independentWeekly: OvertimeSpan[] = [];
  const dailyWeeklyIntersection: OvertimeSpan[] = [];
  const dailyWeeklyUnion: OvertimeSpan[] = [];
  const additionalWeekly: OvertimeSpan[] = [];
  const ordinaryOvertimeCandidate: OvertimeSpan[] = [];
  const dayWork = new Map<number, number>();
  const weekWork = new Map<number, number>();
  const weekExcludingDaily = new Map<number, number>();

  for (const { startSecond: start, endSecond: end, workdayStartSecond, comparisonWeekStartSecond } of work) {
    const dayUsed = dayWork.get(workdayStartSecond) ?? 0;
    const weekUsed = weekWork.get(comparisonWeekStartSecond) ?? 0;
    const weekReconciled = weekExcludingDaily.get(comparisonWeekStartSecond) ?? 0;
    const length = end - start;
    const dailyStart = end - dailyExcessSeconds(length, dailyLimitSeconds, dayUsed);
    const independentStart = start + Math.min(length, Math.max(0, weeklyLimitSeconds - weekUsed));
    const eligibleLength = dailyStart - start;
    const additionalStart = start + Math.min(eligibleLength, Math.max(0, weeklyLimitSeconds - weekReconciled));
    append(worked, start, end);
    append(daily, dailyStart, end);
    append(independentWeekly, independentStart, end);
    append(dailyWeeklyIntersection, Math.max(dailyStart, independentStart), end);
    append(dailyWeeklyUnion, Math.min(dailyStart, independentStart), end);
    append(additionalWeekly, additionalStart, dailyStart);
    append(ordinaryOvertimeCandidate, additionalStart, dailyStart);
    append(ordinaryOvertimeCandidate, dailyStart, end);
    dayWork.set(workdayStartSecond, dayUsed + length);
    weekWork.set(comparisonWeekStartSecond, weekUsed + length);
    weekExcludingDaily.set(comparisonWeekStartSecond, weekReconciled + eligibleLength);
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
