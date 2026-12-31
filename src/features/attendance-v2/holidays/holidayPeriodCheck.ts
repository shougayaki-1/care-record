import {
  calendarDate, calendarHead, calendarInput, calendarRange, confirmedStatutory, rangeDays,
  type CalendarDay, type CalendarHead, type CalendarRange,
} from './holidayCalendarContract';

export type PeriodKind = 'week' | 'four-weeks' | 'premium' | 'payroll';
export type HolidayPeriod = CalendarRange & { kind: PeriodKind };
type CheckedDay = {
  day: string;
  statutory: boolean;
  // Null only for an explicitly separate proposal.
  version: number | null;
};
type Problem = 'coverage' | 'unconfirmed' | 'conflict' | 'adjustment' | 'schedule' | 'range';
type Check = { status: 'held'; reason: Problem } | {
  status: 'comparison'; count: number; days: CheckedDay[]; shortfall: number | null;
};

export function restWindow(kind: PeriodKind, from: string, until = ''): HolidayPeriod | null {
  if (!calendarDate.safeParse(from).success) return null;
  const stop = new Date(from);
  if (kind === 'week' || kind === 'four-weeks') {
    stop.setUTCDate(stop.getUTCDate() + (kind === 'week' ? 7 : 28));
    until = stop.toISOString().slice(0, 10);
  } else if (kind === 'premium') {
    // Same explicitly selected start days as the ordinary rule contract.
    if (stop.getUTCDate() > 28) return null;
    stop.setUTCMonth(stop.getUTCMonth() + 1);
    until = stop.toISOString().slice(0, 10);
  } else if (kind !== 'payroll') return null;
  return calendarRange.safeParse({ from, until }).success ? { kind, from, until } : null;
}

function count(period: HolidayPeriod, get: (day: string) => CheckedDay | Problem): Check {
  const { kind, from, until } = period;
  if (restWindow(kind, from, until)?.until !== until) return { status: 'held', reason: 'range' };
  const days: CheckedDay[] = [];
  for (const date of rangeDays({ from, until })) {
    const result = get(date);
    if (typeof result === 'string') return { status: 'held', reason: result };
    days.push(result);
  }
  const n = days.filter(d => d.statutory).length;
  const target = kind === 'week' ? 1 : kind === 'four-weeks' ? 4 : null;
  return { status: 'comparison', count: n, days, shortfall: target === null ? null : Math.max(0, target - n) };
}

/** Compare only dates already admitted to the selected calendar. The partner
 * in a transfer is a dependency even when it lies outside this check. */
export function checkConfirmedHolidays(period: HolidayPeriod, heads: readonly CalendarHead[], scheduleCurrent: boolean): Check {
  const byDate = new Map<string, CalendarHead[]>();
  for (const row of heads) byDate.set(row.day, [...(byDate.get(row.day) ?? []), row]);
  function source(day: string): Problem | { row: CalendarDay; head: CalendarHead } {
    const dates = byDate.get(day);
    if (!dates) return 'coverage';
    if (dates.length !== 1) return 'conflict';
    const parsed = calendarHead.safeParse(dates[0]);
    if (!parsed.success) return 'conflict';
    if (!parsed.data.row) return 'unconfirmed';
    if (parsed.data.row.basis === 'shift_designation' && !scheduleCurrent) return 'schedule';
    return { row: parsed.data.row, head: parsed.data };
  }

  return count(period, day => {
    const here = source(day);
    if (typeof here === 'string') return here;
    const { row, head } = here;
    const adj = head.adjustment;
    if (adj) {
      if (!('originalDay' in adj)) return 'adjustment';
      const original = adj.role === 'original';
      const partner = source(original ? adj.replacementDay : adj.originalDay);
      if (typeof partner === 'string') return 'adjustment';
      const other = partner.head.adjustment;
      if (!other || !('originalDay' in other) || other.role === adj.role
        || other.originalDay !== adj.originalDay || other.replacementDay !== adj.replacementDay
        || other.kind !== adj.kind || other.evidenceRef !== adj.evidenceRef || other.decidedAt !== adj.decidedAt
        || !(original ? row : partner.row).statutoryHoliday) return 'adjustment';
      const replacement = original ? partner.row : row;
      if (adj.kind === 'predesignated_substitute' ? replacement.statutoryHoliday || replacement.scheduledHoliday
        : adj.originalDay >= adj.replacementDay) return 'adjustment';
    }
    return { day, statutory: confirmedStatutory(row, adj), version: head.version };
  });
}

/** Keep proposed changes isolated from the confirmed result and all writes. */
export function checkProposedHolidays(period: HolidayPeriod, input: unknown, scheduleCurrent: boolean): Check {
  const parsed = calendarInput.safeParse(input);
  if (!parsed.success) return { status: 'held', reason: 'unconfirmed' };
  const { days, adjustments } = parsed.data;
  const byDate = new Map(days.map(d => [d.day, d]));
  return count(period, day => {
    const row = byDate.get(day);
    if (!row) return 'coverage';
    const adjustment = adjustments.find(a => a.originalDay === day || a.replacementDay === day);
    if (!scheduleCurrent && (row.basis === 'shift_designation' || (adjustment
      && [adjustment.originalDay, adjustment.replacementDay].some(d => byDate.get(d)?.basis === 'shift_designation')))) {
      return 'schedule';
    }
    const statutory = confirmedStatutory(row, adjustment ? {
      kind: adjustment.kind, role: adjustment.originalDay === day ? 'original' : 'replacement',
    } : null);
    return { day, statutory, version: null };
  });
}
