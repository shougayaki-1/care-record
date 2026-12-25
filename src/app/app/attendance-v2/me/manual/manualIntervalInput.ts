/** Browser entry supports the same exact one-day, no-gap segment contract as
 * the server submission. Values here are input, never approved work totals. */
export const maxManualDayIntervals = 32;
const daySeconds = 86_400;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u;
const civilDate = /^[1-9]\d{3}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u;

export type ManualIntervalKind = 'work' | 'break';
export type ManualClockInterval = Readonly<{ kind: ManualIntervalKind; from: string; until: string }>;
export type ManualEpochInterval = Readonly<{ kind: ManualIntervalKind; startSecond: number; endSecond: number }>;
export type ManualIntervalIssue = 'day' | 'count' | 'boundary-kind' | 'incomplete' | 'nonpositive' | 'overlap' | 'gap';
export type CheckedManualInterval = Readonly<{ intervals: readonly ManualEpochInterval[] }> | Readonly<{
  issue: ManualIntervalIssue; index?: number;
}>;

function midnight(date: unknown): number | null {
  if (typeof date !== 'string' || !civilDate.test(date) || date > '9999-12-30') return null;
  const utcCivil = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(utcCivil.getTime()) || utcCivil.toISOString().slice(0, 10) !== date) return null;
  const jst = Date.parse(`${date}T00:00:00+09:00`) / 1_000;
  return Number.isSafeInteger(jst) ? jst : null;
}

export function isManualWorkDate(value: unknown): value is string { return midnight(value) !== null; }

function offset(value: string, canEndAtMidnight: boolean): number | null {
  if (canEndAtMidnight && (value === '24:00' || value === '24:00:00')) return daySeconds;
  if (!clock.test(value)) return null;
  const [hour, minute, seconds = '00'] = value.split(':');
  return Number(hour) * 3600 + Number(minute) * 60 + Number(seconds);
}

/** On purpose, do not sort, fill gaps, infer omitted breaks or shorten ranges. */
export function checkManualClockIntervals(workDate: string, rows: readonly ManualClockInterval[]): CheckedManualInterval {
  const first = midnight(workDate);
  if (first === null) return { issue: 'day' };
  if (!rows.length || rows.length > maxManualDayIntervals) return { issue: 'count' };
  if (rows[0].kind !== 'work' || rows[rows.length - 1].kind !== 'work') return { issue: 'boundary-kind' };

  const intervals: ManualEpochInterval[] = [];
  let previousEnd: number | null = null;
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'work' && row.kind !== 'break') return { issue: 'incomplete', index };
    const start = offset(row.from, false), end = offset(row.until, true);
    if (start === null || end === null) return { issue: 'incomplete', index };
    if (end <= start) return { issue: 'nonpositive', index };
    if (previousEnd !== null && start < previousEnd) return { issue: 'overlap', index };
    if (previousEnd !== null && start > previousEnd) return { issue: 'gap', index };
    intervals.push({ kind: row.kind, startSecond: first + start, endSecond: first + end });
    previousEnd = end;
  }
  return { intervals };
}
