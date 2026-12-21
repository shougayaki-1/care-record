import { compareSyntheticOrdinaryOvertime } from './overtime-v2-synthetic';
import { assessSyntheticWeeklySourceCoverage, type CoverageWindow, type SourceReceipt } from './weekly-source-coverage';

type WeekInput = Omit<Parameters<typeof compareSyntheticOrdinaryOvertime>[0], 'coverage' | 'startSecond'>;
type Feed = Readonly<{ receipt: SourceReceipt; work: WeekInput }>;
const WEEK_SECONDS = 7 * 86_400;

/** Offline #280 comparison of an already normalized, explicitly anchored week.
 * Calculate the whole week first; return only candidate intervals in the display range.
 * No data fetching, calendar policy, snapshot verification, or record export.
 */
export function compareSyntheticWeeklyOvertimeForDisplay(
  startSecond: number,
  display: CoverageWindow,
  feeds: Readonly<{ plan: Feed; actual: Feed }>,
) {
  const required = { startSecond, endSecond: startSecond + WEEK_SECONDS };
  const coverage = assessSyntheticWeeklySourceCoverage(required, {
    plan: feeds.plan.receipt, actual: feeds.actual.receipt,
  });
  const compare = (feed: Feed, source: typeof coverage.plan) => {
    if (!Number.isSafeInteger(display.startSecond) || !Number.isSafeInteger(display.endSecond)
      || display.startSecond >= display.endSecond) {
      return { status: 'incomplete', reason: 'display-window' } as const;
    }
    if (source.status === 'incomplete') return source;
    const result = compareSyntheticOrdinaryOvertime({ ...feed.work, startSecond, coverage: 'complete' });
    if (result.status === 'incomplete') return result;
    const intervals = result.ordinaryOvertimeCandidate.intervals.flatMap((span) => {
      const startSecond = Math.max(span.startSecond, display.startSecond);
      const endSecond = Math.min(span.endSecond, display.endSecond);
      return startSecond < endSecond ? [{ startSecond, endSecond }] : [];
    });
    return { status: 'comparison-only', intervals,
      seconds: intervals.reduce((total, span) => total + span.endSecond - span.startSecond, 0) } as const;
  };
  return { plan: compare(feeds.plan, coverage.plan), actual: compare(feeds.actual, coverage.actual) };
}
