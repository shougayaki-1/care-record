export type MonthPart = 'part1' | 'part2';
type ShiftTimes = { start_at: string; end_at: string };
type MonthReport = { id: string; start_at: string | null; segment_id: string | null };

// Use the same local calendar as setupTimeForPart and datetime-local. The
// boundary belongs to the second part only when it has positive duration.
function nextMonth(start: Date) {
  return new Date(start.getFullYear(), start.getMonth() + 1, 1).getTime();
}

export function hasMonthParts(times: ShiftTimes) {
  return new Date(times.end_at).getTime() > nextMonth(new Date(times.start_at));
}

// A report opened by its own ID can have a corrected start time. Identify
// its display month without using that correction as a lookup key.
export function reportMonthPart(times: ShiftTimes, startAt: string): MonthPart {
  return new Date(startAt).getTime() < nextMonth(new Date(times.start_at)) ? 'part1' : 'part2';
}

/** Check both sides in one read. An unclassified row is not evidence of an empty part. */
export function resolveMonthReport(rows: readonly MonthReport[], times: ShiftTimes, part: MonthPart): string | null {
  const start = new Date(times.start_at);
  const boundary = nextMonth(start);
  if (!Array.isArray(rows) || !hasMonthParts(times) ||
      new Date(times.end_at).getTime() > nextMonth(new Date(boundary))) {
    throw new Error('月をまたぐシフトを確認できませんでした');
  }
  const reports = new Map<MonthPart, string>();
  for (const row of rows) {
    const at = row.start_at ? new Date(row.start_at).getTime() : NaN;
    const side = at === start.getTime() ? 'part1' : at === boundary ? 'part2' : null;
    if (!side || !row.id || row.segment_id !== null || reports.has(side)) {
      throw new Error('月ごとの記録を特定できませんでした');
    }
    reports.set(side, row.id);
  }
  return reports.get(part) ?? null;
}

export function monthPartPath({ clientId, shiftId, part, draftKey, reportId }: {
  clientId: string; shiftId: string; draftKey: string;
} & ({ part: MonthPart; reportId?: string | null } | { part?: never; reportId: string })) {
  const query = new URLSearchParams();
  if (reportId) query.set('reportId', reportId);
  query.set('shiftId', shiftId);
  if (part) query.set('part', part);
  query.set('draftKey', draftKey);
  return `/app/record/${encodeURIComponent(clientId)}?${query}`;
}
