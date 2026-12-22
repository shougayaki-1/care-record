/** #283 offline comparison of pre-normalized eligible work and explicitly confirmed breaks.
 * It processes exactly one synthetic worker's data. It is not a source adapter,
 * attendance calculation for production, determination of statutory attribution, or payroll export.
 */
import { splitSyntheticJstBoundaries, type SyntheticWeekStartsOn } from './overtime-jst-boundaries';
import { measureAttributedSyntheticOvertime, type SyntheticSpan } from './overtime-v2-synthetic';

export type SyntheticDutyPart = SyntheticSpan & Readonly<{
  dutyId: string;
  dutyStartSecond: number;
  kind: 'work' | 'confirmed-break';
}>;

type Input = Readonly<{
  coverage: 'complete' | 'incomplete';
  window: SyntheticSpan;
  parts: readonly SyntheticDutyPart[];
  weekStartsOn: SyntheticWeekStartsOn;
  nightWindow: Readonly<{ startHour: number; endHour: number }>;
  dailyLimitSeconds: number;
  weeklyLimitSeconds: number;
}>;
type CalendarPart = GeneratorYield<ReturnType<typeof splitSyntheticJstBoundaries>>;
type GeneratorYield<T> = T extends Generator<infer Value, unknown> ? Value : never;
type DutyCalendarPart = CalendarPart & Readonly<{
  dutyId: string;
  kind: SyntheticDutyPart['kind'];
  workdayStartSecond: number;
  startedWeekStartSecond: number;
}>;
type MonthResult = {
  year: number;
  month: number;
  workedSeconds: number;
  dailySeconds: number;
  nightSeconds: number;
  confirmedBreakSeconds: number;
  startedWeekAdditionalSeconds: number;
  calendarWeekAdditionalSeconds: number;
};

function isValidSpan({ startSecond, endSecond }: SyntheticSpan) {
  return Number.isSafeInteger(startSecond) && Number.isSafeInteger(endSecond) && startSecond < endSecond;
}

function jstAt(startSecond: number, options: Pick<Input, 'weekStartsOn' | 'nightWindow'>) {
  const first = splitSyntheticJstBoundaries({ startSecond, endSecond: startSecond + 1 }, options).next();
  if (first.done) throw new RangeError('Expected a calendar part');
  return first.value;
}

/** Sum the intersection with canonical parts in physical time order. */
function overlapReader(intervals: readonly SyntheticSpan[]) {
  let position = 0;
  return ({ startSecond, endSecond }: SyntheticSpan) => {
    while (position < intervals.length && intervals[position].endSecond <= startSecond) position++;
    let seconds = 0;
    for (let i = position; i < intervals.length && intervals[i].startSecond < endSecond; i++) {
      seconds += Math.min(endSecond, intervals[i].endSecond) - Math.max(startSecond, intervals[i].startSecond);
    }
    return seconds;
  };
}

/** The fixture must declare complete, whole JST weeks for both candidates and include the beginning
 * and all sections of each duty. An unknown gap does not become a confirmed break.
 */
export function compareSyntheticDutyBoundaries(input: Input) {
  const incomplete = (reason: 'coverage' | 'window' | 'thresholds' | 'work-intervals' | 'duty' | 'calendar') =>
    ({ status: 'incomplete', reason } as const);
  if (input.coverage !== 'complete') return incomplete('coverage');
  if (!isValidSpan(input.window)) return incomplete('window');
  if (![input.dailyLimitSeconds, input.weeklyLimitSeconds].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    return incomplete('thresholds');
  }

  try {
    const first = jstAt(input.window.startSecond, input);
    // Validate the inclusive first second of the following week too, but do not count it.
    const end = jstAt(input.window.endSecond, input);
    if (first.calendarWeekStartSecond !== input.window.startSecond
      || end.calendarWeekStartSecond !== input.window.endSecond) return incomplete('window');
  } catch (error) {
    if (error instanceof RangeError) return incomplete('calendar');
    throw error;
  }

  const duties = new Map<string, { startSecond: number; workday: number; startedWeek: number }>();
  const parts: SyntheticDutyPart[] = [];
  const sorted = [...input.parts].sort((a, b) => a.startSecond - b.startSecond);
  for (const part of sorted) {
    if (!isValidSpan(part) || part.startSecond < input.window.startSecond || part.endSecond > input.window.endSecond
      || (part.kind !== 'work' && part.kind !== 'confirmed-break')) return incomplete('work-intervals');
    if (typeof part.dutyId !== 'string' || !part.dutyId.trim()) return incomplete('duty');
    const previous = parts.at(-1);
    if (previous && previous.endSecond > part.startSecond) return incomplete('work-intervals');

    let duty = duties.get(part.dutyId);
    if (!duty) {
      if (part.startSecond !== part.dutyStartSecond || part.kind !== 'work') return incomplete('duty');
      const calendar = jstAt(part.dutyStartSecond, input);
      duty = { startSecond: part.dutyStartSecond, workday: calendar.calendarDayStartSecond,
        startedWeek: calendar.calendarWeekStartSecond };
      duties.set(part.dutyId, duty);
    }
    if (duty.startSecond !== part.dutyStartSecond) return incomplete('duty');
    if (previous?.endSecond === part.startSecond && previous.dutyId === part.dutyId && previous.kind === part.kind) {
      parts[parts.length - 1] = { ...previous, endSecond: part.endSecond };
    } else parts.push(part);
  }

  const dutyParts: DutyCalendarPart[] = parts.flatMap((part) => {
    const duty = duties.get(part.dutyId)!;
    return [...splitSyntheticJstBoundaries(part, input)].map((calendarPart) => ({
      ...calendarPart, dutyId: part.dutyId, kind: part.kind, workdayStartSecond: duty.workday,
      startedWeekStartSecond: duty.startedWeek,
    }));
  });
  const work = dutyParts.filter((part) => part.kind === 'work');
  const compare = <T extends 'comparison-started-week' | 'comparison-calendar-week'>(ruleId: T) => {
    const workedByWeek = new Map<number, number>();
    const attributed = work.map((part) => {
      const comparisonWeekStartSecond = ruleId === 'comparison-started-week'
        ? part.startedWeekStartSecond : part.calendarWeekStartSecond;
      const previous = workedByWeek.get(comparisonWeekStartSecond) ?? 0;
      workedByWeek.set(comparisonWeekStartSecond, previous + part.endSecond - part.startSecond);
      return { ...part, comparisonWeekStartSecond };
    });
    return { ruleId, ...measureAttributedSyntheticOvertime(attributed, input.dailyLimitSeconds, input.weeklyLimitSeconds),
      workedByWeek: [...workedByWeek.entries()].sort(([a], [b]) => a - b)
        .map(([weekStartSecond, seconds]) => ({ weekStartSecond, seconds })) };
  };

  const startedWeek = compare('comparison-started-week');
  const calendarWeek = compare('comparison-calendar-week');
  const daily = overlapReader(startedWeek.daily.intervals); // Same daily attribution in both candidates.
  const startedAdditional = overlapReader(startedWeek.additionalWeekly.intervals);
  const calendarAdditional = overlapReader(calendarWeek.additionalWeekly.intervals);
  const months = new Map<string, MonthResult>();
  for (const part of dutyParts) {
    const key = `${part.calendarYear}:${part.calendarMonth}`;
    const month = months.get(key) ?? {
      year: part.calendarYear, month: part.calendarMonth, workedSeconds: 0, dailySeconds: 0,
      nightSeconds: 0, confirmedBreakSeconds: 0, startedWeekAdditionalSeconds: 0, calendarWeekAdditionalSeconds: 0,
    };
    months.set(key, month);
    const seconds = part.endSecond - part.startSecond;
    if (part.kind === 'confirmed-break') month.confirmedBreakSeconds += seconds;
    else {
      month.workedSeconds += seconds;
      if (part.isNight) month.nightSeconds += seconds;
      month.dailySeconds += daily(part);
      month.startedWeekAdditionalSeconds += startedAdditional(part);
      month.calendarWeekAdditionalSeconds += calendarAdditional(part);
    }
  }
  return { status: 'comparison-only' as const, dutyParts, startedWeek, calendarWeek, months: [...months.values()] };
}
