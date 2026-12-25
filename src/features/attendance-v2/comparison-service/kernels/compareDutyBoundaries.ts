/** Comparison only: pre-normalized eligible work, complete JST weeks and confirmed breaks. */
import { splitJstBoundaries, type WeekStartsOn } from './jstBoundaries';
import { measureAttributedOvertime, type OvertimeSpan } from './attributedOvertime';

export type DutyPart = OvertimeSpan & Readonly<{
  dutyId: string;
  dutyStartSecond: number;
  kind: 'work' | 'confirmed-break';
}>;

type HolidayKind = 'statutory_holiday' | 'scheduled_holiday' | 'workday';

type Input = Readonly<{
  coverage: 'complete' | 'incomplete';
  window: OvertimeSpan;
  parts: readonly DutyPart[];
  weekStartsOn: WeekStartsOn;
  nightWindow: Readonly<{ startHour: number; endHour: number }>;
  dailyLimitSeconds: number;
  weeklyLimitSeconds: number;
  // Optional for legacy synthetic callers. Production comparison requires an
  // approved, scope/version-bound classifier and treats unknown dates as held.
  classifyHolidayOnJstDay?: (midnightSecond: number) => HolidayKind | null;
}>;
type CalendarPart = GeneratorYield<ReturnType<typeof splitJstBoundaries>>;
type GeneratorYield<T> = T extends Generator<infer Value, unknown> ? Value : never;
type DutyCalendarPart = CalendarPart & Readonly<{
  dutyId: string;
  kind: DutyPart['kind'];
  workdayStartSecond: number;
  startedWeekStartSecond: number;
  holidayKind?: HolidayKind;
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

function isValidSpan({ startSecond, endSecond }: OvertimeSpan) {
  return Number.isSafeInteger(startSecond) && Number.isSafeInteger(endSecond) && startSecond < endSecond;
}

function jstAt(startSecond: number, options: Pick<Input, 'weekStartsOn' | 'nightWindow'>) {
  const first = splitJstBoundaries({ startSecond, endSecond: startSecond + 1 }, options).next();
  if (first.done) throw new RangeError('Expected a calendar part');
  return first.value;
}

/** Sum the intersection with canonical parts in physical time order. */
function overlapReader(intervals: readonly OvertimeSpan[]) {
  let position = 0;
  return ({ startSecond, endSecond }: OvertimeSpan) => {
    while (position < intervals.length && intervals[position].endSecond <= startSecond) position++;
    let seconds = 0;
    for (let i = position; i < intervals.length && intervals[i].startSecond < endSecond; i++) {
      seconds += Math.min(endSecond, intervals[i].endSecond) - Math.max(startSecond, intervals[i].startSecond);
    }
    return seconds;
  };
}

/** Measures on physical time, independent of either overtime-attribution candidate. */
function physicalDuration(parts: readonly DutyCalendarPart[], include: (part: DutyCalendarPart) => boolean) {
  const intervals: OvertimeSpan[] = [];
  let seconds = 0;
  for (const part of parts) {
    if (!include(part)) continue;
    const { startSecond, endSecond } = part;
    const previous = intervals.at(-1);
    if (previous?.endSecond === startSecond) {
      intervals[intervals.length - 1] = { startSecond: previous.startSecond, endSecond };
    } else {
      intervals.push({ startSecond, endSecond });
    }
    seconds += endSecond - startSecond;
  }
  return { seconds, intervals };
}

/** The caller must establish complete, whole JST weeks for both candidates and include the beginning
 * and all sections of each duty. An unknown gap does not become a confirmed break.
 */
export function compareDutyBoundaries(input: Input) {
  const incomplete = (reason: 'coverage' | 'window' | 'thresholds' | 'work-intervals' | 'duty' | 'calendar' | 'holiday-calendar') =>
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
  const parts: DutyPart[] = [];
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

  const dutyParts: DutyCalendarPart[] = [];
  const holidayByDay = new Map<number, HolidayKind>();
  for (const part of parts) {
    const duty = duties.get(part.dutyId)!;
    for (const calendarPart of splitJstBoundaries(part, input)) {
      const item = {
        ...calendarPart, dutyId: part.dutyId, kind: part.kind, workdayStartSecond: duty.workday,
        startedWeekStartSecond: duty.startedWeek,
      };
      if (part.kind !== 'work' || !input.classifyHolidayOnJstDay) {
        dutyParts.push(item);
        continue;
      }
      const day = calendarPart.calendarDayStartSecond;
      let holidayKind = holidayByDay.get(day);
      if (holidayKind === undefined) {
        const found = input.classifyHolidayOnJstDay(day);
        if (found !== 'statutory_holiday' && found !== 'scheduled_holiday' && found !== 'workday') {
          return incomplete('holiday-calendar');
        }
        holidayKind = found;
        holidayByDay.set(day, holidayKind);
      }
      dutyParts.push({ ...item, holidayKind });
    }
  }
  const work = dutyParts.filter((part) => part.kind === 'work');
  // H never consumes the ordinary D/W/U thresholds. A scheduled holiday is
  // still eligible for ordinary comparison. N overlays both without changing either.
  const ordinary = work.filter(part => part.holidayKind !== 'statutory_holiday');
  const holidays = input.classifyHolidayOnJstDay ? {
    status: 'comparison-only' as const,
    statutory: physicalDuration(work, part => part.holidayKind === 'statutory_holiday'),
    scheduled: physicalDuration(work, part => part.holidayKind === 'scheduled_holiday'),
    statutoryNightOverlap: physicalDuration(work, part => part.holidayKind === 'statutory_holiday' && part.isNight),
  } : { status: 'not-classified' as const };
  const compare = <T extends 'comparison-started-week' | 'comparison-calendar-week'>(ruleId: T) => {
    const workedByWeek = new Map<number, number>();
    const attributed = ordinary.map((part) => {
      const comparisonWeekStartSecond = ruleId === 'comparison-started-week'
        ? part.startedWeekStartSecond : part.calendarWeekStartSecond;
      const previous = workedByWeek.get(comparisonWeekStartSecond) ?? 0;
      workedByWeek.set(comparisonWeekStartSecond, previous + part.endSecond - part.startSecond);
      return { ...part, comparisonWeekStartSecond };
    });
    return { ruleId, ...measureAttributedOvertime(attributed, input.dailyLimitSeconds, input.weeklyLimitSeconds),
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
  return { status: 'comparison-only' as const, dutyParts, startedWeek, calendarWeek, months: [...months.values()],
    worked: physicalDuration(work, () => true), night: physicalDuration(work, part => part.isNight), holidays };
}
