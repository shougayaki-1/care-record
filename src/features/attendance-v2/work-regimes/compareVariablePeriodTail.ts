export type VariablePeriodSpan = Readonly<{ startSecond: number; endSecond: number }>;
export type PreclassifiedVariableWork = VariablePeriodSpan & Readonly<{
  classification: 'remaining' | 'daily' | 'additional-weekly';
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

export function fullJstMonthDays({ startSecond, endSecond }: VariablePeriodSpan) {
  if (![startSecond, endSecond].every(Number.isSafeInteger) || startSecond >= endSecond) return null;
  const start = new Date((startSecond + JST_SECONDS) * 1_000);
  if (start.getUTCDate() !== 1 || start.getUTCHours() !== 0 || start.getUTCMinutes() !== 0
    || start.getUTCSeconds() !== 0 || start.getUTCMilliseconds() !== 0) return null;
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + 1);
  if (end.getTime() / 1_000 - JST_SECONDS !== endSecond) return null;
  return (endSecond - startSecond) / DAY_SECONDS;
}

/** Additional-period arithmetic only. A verified caller supplies already exclusive,
 * normalized physical D/U/remaining intervals and a separately approved weekly limit.
 * This is not a D/U classifier, evidence validator, formal allocation or payroll decision.
 */
export function compareVariablePeriodTail(input: Readonly<{
  window: VariablePeriodSpan;
  weeklyLimitSeconds: number;
  work: readonly PreclassifiedVariableWork[];
}>) {
  const incomplete = (reason: 'window' | 'threshold' | 'work') => ({ status: 'incomplete', reason } as const);
  const days = fullJstMonthDays(input.window);
  if (!days) return incomplete('window');
  if (!Number.isSafeInteger(input.weeklyLimitSeconds) || input.weeklyLimitSeconds <= 0
    || input.weeklyLimitSeconds > DAY_SECONDS * WEEK_DAYS) return incomplete('threshold');

  const capNumeratorSeconds = input.weeklyLimitSeconds * days;
  if (!Array.isArray(input.work) || input.work.some(part => !part || typeof part !== 'object')) return incomplete('work');
  const work: PreclassifiedVariableWork[] = [...input.work];
  work.sort((a, b) => a.startSecond - b.startSecond);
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
