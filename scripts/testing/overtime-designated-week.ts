/**
 * #295, fixtures only. One complete week inside one JST calendar month.
 * Work must already be attributed to the same worker and duty day, with breaks
 * and ineligible holiday work removed. No lookup, payroll or regime selection.
 */
import type { WeekStartsOn } from '../../src/features/attendance-v2/comparison-service/kernels/jstBoundaries';
import type { FinalizedScheduleLedger } from '../../src/features/attendance-v2/schedule/finalizedScheduleLedger';
import type { PreclassifiedSyntheticWork } from './overtime-variable-period-comparison';
import type { SyntheticSpan } from './overtime-v2-synthetic';

type DesignatedDay = Readonly<{
  startSecond: number;
  schedule: 'off' | 'missing' | readonly FinalizedScheduleLedger[];
  work: readonly SyntheticSpan[];
}>;
export type DesignatedWeek = Readonly<{
  regime: 'one-month-variable' | 'ordinary';
  coverage: 'complete-synthetic' | 'incomplete';
  workerId: string;
  sourceRevision: string;
  settingsRevision: string;
  period: Readonly<{ id: string; startMinute: number; endMinute: number }>;
  startSecond: number;
  weekStartsOn: WeekStartsOn;
  dailyLimitSeconds: number;
  weeklyLimitSeconds: number;
  days: readonly DesignatedDay[];
}>;

const DAY = 86_400;
const WEEK = 7 * DAY;
const JST = 9 * 3_600;

function validWindow({ period, startSecond, weekStartsOn }: DesignatedWeek) {
  const start = period.startMinute * 60;
  const end = period.endMinute * 60;
  if (![startSecond, start, end].every(second =>
    Number.isSafeInteger(second) && (second + JST) % DAY === 0)) return false;
  // Match the calendar-month fixture accepted by the period comparison.
  const month = new Date((start + JST) * 1_000);
  if (month.getUTCDate() !== 1) return false;
  month.setUTCMonth(month.getUTCMonth() + 1);
  return month.getTime() / 1_000 - JST === end && start <= startSecond && startSecond + WEEK <= end
    && new Date((startSecond + JST) * 1_000).getUTCDay() === weekStartsOn;
}

// Use only the predesignated snapshot. A later reassignment, adjustment or
// cancellation in .current cannot rewrite the original comparison threshold.
function scheduledSeconds(day: DesignatedDay, input: DesignatedWeek, seen: Set<string>) {
  if (day.schedule === 'off') return 0;
  if (day.schedule === 'missing' || !day.schedule.length) return null;
  const shifts = [...day.schedule].sort((a, b) => a.original.plan.startMinute - b.original.plan.startMinute);
  let previousEnd = day.startSecond / 60;
  let total = 0;
  for (const { shiftId, original } of shifts) {
    const { source, plan } = original;
    if (seen.has(shiftId) || !shiftId.trim() || !original.revision.trim()
      || source.regime !== 'monthly_variable' || !source.advanceDesignationRef?.trim()
      || source.settingsRevision !== input.settingsRevision || source.sourceRevision !== input.sourceRevision
      || source.period.id !== input.period.id || source.period.startMinute !== input.period.startMinute
      || source.period.endMinute !== input.period.endMinute || plan.workerId !== input.workerId
      || ![plan.startMinute, plan.endMinute, plan.minutes, original.publishedAtMinute].every(Number.isSafeInteger)
      || plan.minutes <= 0 || plan.minutes > plan.endMinute - plan.startMinute
      || plan.startMinute < previousEnd || plan.endMinute * 60 > day.startSecond + DAY
      || original.publishedAtMinute >= plan.startMinute) return null;
    seen.add(shiftId);
    previousEnd = plan.endMinute;
    total += plan.minutes * 60; // The finalized ledger already deducts its validated breaks.
  }
  return total;
}

function eligibleWork(day: DesignatedDay) {
  const work = [...day.work].sort((a, b) => a.startSecond - b.startSecond);
  let previousEnd = day.startSecond;
  for (const { startSecond, endSecond } of work) {
    if (!Number.isSafeInteger(startSecond) || !Number.isSafeInteger(endSecond) || startSecond < previousEnd
      || startSecond >= endSecond || endSecond > day.startSecond + DAY) return null;
    previousEnd = endSecond;
  }
  return work;
}

export function classifyDesignatedWeek(input: DesignatedWeek) {
  const incomplete = (reason: 'regime' | 'coverage' | 'window' | 'threshold' | 'schedule' | 'work') =>
    ({ status: 'incomplete', reason } as const);
  if (input.regime !== 'one-month-variable') return incomplete('regime');
  if (input.coverage !== 'complete-synthetic' || input.days.length !== 7) return incomplete('coverage');
  if (!validWindow(input)) return incomplete('window');
  const { dailyLimitSeconds, weeklyLimitSeconds } = input;
  if (!Number.isSafeInteger(dailyLimitSeconds) || dailyLimitSeconds <= 0 || dailyLimitSeconds > DAY
    || !Number.isSafeInteger(weeklyLimitSeconds) || weeklyLimitSeconds <= 0 || weeklyLimitSeconds > WEEK) {
    return incomplete('threshold');
  }
  if (![input.workerId, input.period.id, input.settingsRevision, input.sourceRevision].every(id => id.trim())) {
    return incomplete('schedule');
  }

  const days = [...input.days].sort((a, b) => a.startSecond - b.startSecond);
  const seen = new Set<string>();
  const prepared = [];
  let scheduled = 0;
  for (const [index, day] of days.entries()) {
    if (day.startSecond !== input.startSecond + index * DAY) return incomplete('coverage');
    const planned = scheduledSeconds(day, input, seen);
    if (planned === null) return incomplete('schedule');
    const work = eligibleWork(day);
    if (!work) return incomplete('work');
    scheduled += planned;
    prepared.push({ planned, work });
  }

  let remainingWeek = Math.max(weeklyLimitSeconds, scheduled);
  const work: PreclassifiedSyntheticWork[] = [];
  const append = (startSecond: number, endSecond: number, classification: PreclassifiedSyntheticWork['classification']) => {
    if (startSecond < endSecond) work.push({ startSecond, endSecond, classification });
  };
  let excessScheduledDurationSeconds = 0;
  for (const day of prepared) {
    let remainingDay = Math.max(dailyLimitSeconds, day.planned);
    let worked = 0;
    for (const { startSecond, endSecond } of day.work) {
      const length = endSecond - startSecond;
      const eligible = Math.min(length, remainingDay);
      const regular = Math.min(eligible, remainingWeek);
      append(startSecond, startSecond + regular, 'remaining');
      append(startSecond + regular, startSecond + eligible, 'additional-weekly');
      append(startSecond + eligible, endSecond, 'daily');
      remainingDay -= eligible;
      remainingWeek -= regular;
      worked += length;
    }
    // Duration only. This is neither overtime nor attribution to a specific interval.
    excessScheduledDurationSeconds += Math.max(0, worked - day.planned);
  }
  return { status: 'comparison-only' as const, work, excessScheduledDurationSeconds };
}
