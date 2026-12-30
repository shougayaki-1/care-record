import { ownDayLinks } from './ownMonthPresentation';
import { resolveSelfAttendanceSourceDay, type SelfAttendanceMonth } from './selfAttendanceMonth';

const jst = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Tokyo', calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Navigation to a civil date, never an inference about work attribution.
 * Only the selected, already displayed month may be linked. */
export function ownShiftStartDayLink(startAt: string, month: SelfAttendanceMonth) {
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(startAt)) return null;
  const timestamp = Date.parse(startAt);
  if (!Number.isFinite(timestamp)) return null;
  const parts = jst.formatToParts(timestamp);
  const date = [parts.find(p => p.type === 'year')?.value, parts.find(p => p.type === 'month')?.value,
    parts.find(p => p.type === 'day')?.value].join('-');
  const day = resolveSelfAttendanceSourceDay(date, month.period);
  return day ? { day, href: ownDayLinks(day).myDay } : null;
}
