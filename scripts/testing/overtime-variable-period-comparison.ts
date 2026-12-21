/** #295: synthetic additional-period comparison only. The fixture must supply a
 * preconfirmed schedule and physical intervals already exclusively classified
 * as daily, additional weekly, or remaining. This neither establishes a legal
 * threshold nor normalizes input, selects a regime, or calculates payroll.
 */
import type { SyntheticSpan } from './overtime-v2-synthetic';

export type PreclassifiedSyntheticWork = SyntheticSpan & Readonly<{
  classification: 'remaining' | 'daily' | 'additional-weekly';
}>;

type Input = Readonly<{
  regime: 'one-month-variable' | 'ordinary';
  schedule: 'preconfirmed-synthetic' | 'unconfirmed';
  coverage: 'complete-synthetic' | 'incomplete';
  window: SyntheticSpan;
  weeklyLimitSeconds: number;
  work: readonly PreclassifiedSyntheticWork[];
}>;
type ComparisonTail = Readonly<{
  startSecond: number;
  /** A synthetic end-of-period allocation may begin at a fraction of one second. */
  startFractionSevenths: number;
  endSecond: number;
}>;

const JST_SECONDS = 9 * 3_600;
const DAY_SECONDS = 86_400;
const WEEK_DAYS = 7;

function fullJstMonthDays({ startSecond, endSecond }: SyntheticSpan) {
  if (![startSecond, endSecond].every(Number.isSafeInteger) || startSecond >= endSecond) return null;
  const start = new Date((startSecond + JST_SECONDS) * 1_000);
  if (start.getUTCDate() !== 1 || start.getUTCHours() !== 0 || start.getUTCMinutes() !== 0
    || start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) return null;
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + 1);
  if (end.getTime() / 1_000 - JST_SECONDS !== endSecond) return null;
  return (endSecond - startSecond) / DAY_SECONDS;
}

/** Exact seventh-second comparisons preserve the entire documented synthetic cap. */
export function compareSyntheticVariablePeriod(input: Input) {
  const incomplete = (reason: 'regime' | 'schedule' | 'coverage' | 'window' | 'threshold' | 'work') =>
    ({ status: 'incomplete', reason } as const);
  if (input.regime !== 'one-month-variable') return incomplete('regime');
  if (input.schedule !== 'preconfirmed-synthetic') return incomplete('schedule');
  if (input.coverage !== 'complete-synthetic') return incomplete('coverage');
  const days = fullJstMonthDays(input.window);
  if (!days) return incomplete('window');
  if (!Number.isSafeInteger(input.weeklyLimitSeconds) || input.weeklyLimitSeconds <= 0
    || input.weeklyLimitSeconds > DAY_SECONDS * WEEK_DAYS) return incomplete('threshold');

  const capNumeratorSeconds = input.weeklyLimitSeconds * days;
  const work = [...input.work].sort((a, b) => a.startSecond - b.startSecond);
  const tailComparison: ComparisonTail[] = [];
  let previousEnd = input.window.startSecond;
  let workedSeconds = 0;
  let excludedDailySeconds = 0;
  let excludedAdditionalWeeklySeconds = 0;
  let eligibleSeconds = 0;
  for (const { startSecond, endSecond, classification } of work) {
    if (!Number.isSafeInteger(startSecond) || !Number.isSafeInteger(endSecond)
      || startSecond >= endSecond || startSecond < previousEnd || endSecond > input.window.endSecond) {
      return incomplete('work');
    }
    previousEnd = endSecond;
    const length = endSecond - startSecond;
    workedSeconds += length;
    if (classification === 'daily') excludedDailySeconds += length;
    else if (classification === 'additional-weekly') excludedAdditionalWeeklySeconds += length;
    else if (classification === 'remaining') {
      const beforeCap = Math.max(0, capNumeratorSeconds - eligibleSeconds * WEEK_DAYS);
      if (beforeCap < length * WEEK_DAYS) {
        const tailStart = startSecond + Math.floor(beforeCap / WEEK_DAYS);
        const fraction = beforeCap % WEEK_DAYS;
        const previous = tailComparison.at(-1);
        if (previous?.endSecond === tailStart && fraction === 0) {
          tailComparison[tailComparison.length - 1] = { ...previous, endSecond };
        } else tailComparison.push({ startSecond: tailStart, startFractionSevenths: fraction, endSecond });
      }
      eligibleSeconds += length;
    } else return incomplete('work');
  }

  return {
    status: 'comparison-only' as const, ruleId: 'comparison-variable-period-tail' as const,
    workedSeconds, excludedDailySeconds, excludedAdditionalWeeklySeconds, eligibleSeconds,
    periodCap: { numeratorSeconds: capNumeratorSeconds, denominator: WEEK_DAYS },
    additionalPeriod: { numeratorSeconds: Math.max(0, eligibleSeconds * WEEK_DAYS - capNumeratorSeconds),
      denominator: WEEK_DAYS },
    tailComparison,
  };
}
