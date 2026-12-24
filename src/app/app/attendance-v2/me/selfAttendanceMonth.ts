type DateRange = Readonly<{ startDate: string; endDate: string }>;

export type SelfAttendanceMonth = Readonly<{
  month: string;
  label: string;
  period: DateRange;
  previousMonth: string | null;
  nextMonth: string | null;
}>;

const jstMonth = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Tokyo',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
});

const monthPattern = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/;

function monthText(year: number, month: number): string | null {
  if (year < 1000 || year > 9999) return null;
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function resolveSelfAttendanceMonth(
  queryMonth: string | string[] | undefined,
  now: Date,
): SelfAttendanceMonth | null {
  if (queryMonth !== undefined && typeof queryMonth !== 'string') return null;
  let month = queryMonth;
  if (month === undefined) {
    if (!Number.isFinite(now.getTime())) return null;
    const parts = jstMonth.formatToParts(now);
    month = `${parts.find(part => part.type === 'year')?.value}-${parts.find(part => part.type === 'month')?.value}`;
  }
  const match = monthPattern.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  // Month/query bounds are inclusive JST calendar dates, not UTC event boundaries.
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return {
    month,
    label: `${year}年${monthNumber}月`,
    period: { startDate: `${month}-01`, endDate: `${month}-${lastDay}` },
    previousMonth: monthNumber === 1 ? monthText(year - 1, 12) : monthText(year, monthNumber - 1),
    nextMonth: monthNumber === 12 ? monthText(year + 1, 1) : monthText(year, monthNumber + 1),
  };
}

/** Accept a single real JST date in the already selected civil month.
 * The backend also needs a representable next day for its exclusive end. */
export function resolveSelfAttendanceSourceDay(input: unknown, period: DateRange): string | null {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input) ||
      input < period.startDate || input > period.endDate || input > '9999-12-30') return null;
  return input;
}
