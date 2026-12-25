import { calendarRange, type CalendarRange } from '@/features/attendance-v2/holidays/holidayCalendarContract';

type Query = {
  month?: string | string[];
  from?: string | string[];
  until?: string | string[];
};

/** Both selectors feed the same authorized, half-open civil date read.
 * Never turn malformed, repeated or mixed input into the default range. */
export function parseHolidayCalendarRangeQuery(query: Query | undefined): CalendarRange | null | undefined {
  if (!query || (query.month === undefined && query.from === undefined && query.until === undefined)) return undefined;
  if (query.month !== undefined) {
    if (query.from !== undefined || query.until !== undefined || typeof query.month !== 'string') return null;
    if (query.month.length !== 7 || !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/u.test(query.month) || query.month > '9999-11') return null;
    const [year, month] = query.month.split('-').map(Number);
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
    return { from: query.month+'-01', until: next };
  }
  const parsed = calendarRange.safeParse({ from: query.from, until: query.until });
  return parsed.success ? parsed.data : null;
}
