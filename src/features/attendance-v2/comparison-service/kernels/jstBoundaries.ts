/** Absolute Unix seconds in fixed present-day JST. No work attribution or payroll choice. */
import type { OvertimeSpan } from './attributedOvertime';

export type WeekStartsOn = 0 | 1 | 2 | 3 | 4 | 5 | 6; // Sunday = 0
type NightWindow = Readonly<{ startHour: number; endHour: number }>;
type Calendar = Readonly<{
  calendarDayStartSecond: number;
  calendarWeekStartSecond: number;
  calendarYear: number;
  calendarMonth: number; // 1–12
}>;
type CalendarPart = OvertimeSpan & Calendar & Readonly<{ isNight: boolean }>;

const HOUR_SECONDS = 3_600;
const DAY_SECONDS = 24 * HOUR_SECONDS;
const JST_OFFSET_SECONDS = 9 * HOUR_SECONDS;
// Keep shifted Date values and any adjacent week boundaries within the Date range.
const SECOND_LIMIT = 8_640_000_000_000 - 7 * DAY_SECONDS;

function calendarAt(second: number, weekStartsOn: WeekStartsOn): Calendar {
  const day = Math.floor((second + JST_OFFSET_SECONDS) / DAY_SECONDS);
  const calendarDayStartSecond = day * DAY_SECONDS - JST_OFFSET_SECONDS;
  const utcAsJst = new Date(day * DAY_SECONDS * 1_000);
  const dayOffset = (utcAsJst.getUTCDay() - weekStartsOn + 7) % 7;
  return {
    calendarDayStartSecond,
    calendarWeekStartSecond: calendarDayStartSecond - dayOffset * DAY_SECONDS,
    calendarYear: utcAsJst.getUTCFullYear(),
    calendarMonth: utcAsJst.getUTCMonth() + 1,
  };
}

/**
 * Yield exact half-open pieces split at JST midnight and at either night boundary.
 * Workday provenance must be carried separately: JST midnight isn't the start of a workday.
 */
export function* splitJstBoundaries(
  { startSecond, endSecond }: OvertimeSpan,
  { weekStartsOn, nightWindow }: Readonly<{
    weekStartsOn: WeekStartsOn;
    nightWindow: NightWindow;
  }>,
): Generator<CalendarPart, void> {
  if (![startSecond, endSecond].every(n => Number.isSafeInteger(n) && Math.abs(n) <= SECOND_LIMIT)
    || startSecond >= endSecond) throw new RangeError('Expected a non-empty whole-second span');
  if (!Number.isInteger(weekStartsOn) || weekStartsOn < 0 || weekStartsOn > 6) {
    throw new RangeError('Expected an explicit week start from 0 (Sunday) to 6 (Saturday)');
  }
  const { startHour, endHour } = nightWindow;
  if (![startHour, endHour].every(h => Number.isInteger(h) && h >= 0 && h < 24)
    || startHour === endHour) throw new RangeError('Expected distinct hours in the night window');

  for (let cursor = startSecond; cursor < endSecond;) {
    const calendar = calendarAt(cursor, weekStartsOn);
    const midnight = calendar.calendarDayStartSecond;
    const nightStart = midnight + startHour * HOUR_SECONDS;
    const nightEnd = midnight + endHour * HOUR_SECONDS;
    const isNight = nightStart < nightEnd
      ? cursor >= nightStart && cursor < nightEnd
      : cursor >= nightStart || cursor < nightEnd;
    let end = Math.min(endSecond, midnight + DAY_SECONDS);
    if (nightStart > cursor) end = Math.min(end, nightStart);
    if (nightEnd > cursor) end = Math.min(end, nightEnd);
    yield { startSecond: cursor, endSecond: end, ...calendar, isNight };
    cursor = end;
  }
}
