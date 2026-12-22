import type { OwnCurrentScheduleWindow } from './readOwnCurrentSchedule';

type Visible = Extract<OwnCurrentScheduleWindow, { status: 'visible-current-plan' }>;
type Segment = Readonly<{ startAt: string; endAt: string; continuesFromEarlierMonth: boolean; continuesIntoNextMonth: boolean }>;
export type OwnScheduleDay = Readonly<{ dateJst: string; segments: readonly Segment[] }>;

const JST_MS = 9 * 60 * 60 * 1000;
function civilDay(at: number): string {
  return new Date(at + JST_MS).toISOString().slice(0, 10);
}

function midnight(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const instant = Date.parse(date + 'T00:00:00+09:00');
  return Number.isFinite(instant) && civilDay(instant) === date ? instant : null;
}

/**
 * Display projection only. Each visible segment is rendered once at its first
 * visible JST date, with its original timestamps, even when crossing midnight.
 * Counts, worked time, historical state and formal scheduled hours are not derived.
 */
export function projectOwnVisibleScheduleDays(view: Visible): Readonly<{
  current: readonly OwnScheduleDay[];
  cancelled: readonly OwnScheduleDay[];
}> | null {
  const first = midnight(view.window.fromDateJst);
  const exclusiveEnd = midnight(view.window.untilDateJstExclusive);
  if (first === null || exclusiveEnd === null || exclusiveEnd <= first) return null;

  const current = new Map<string, Segment[]>();
  const cancelled = new Map<string, Segment[]>();
  for (const shift of view.shifts) {
    const destination = shift.status === 'current-plan' ? current : cancelled;
    for (const { startAt, endAt } of shift.segments) {
      const start = Date.parse(startAt);
      const end = Date.parse(endAt);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start >= exclusiveEnd || end <= first) return null;
      const date = civilDay(Math.max(start, first));
      const entries = destination.get(date) ?? [];
      entries.push({ startAt, endAt, continuesFromEarlierMonth: start < first, continuesIntoNextMonth: end > exclusiveEnd });
      destination.set(date, entries);
    }
  }

  // PostgreSQL orders by parent start; the own segment times may arrive out of
  // order across parents. Use exact instants, not strings with varying offsets.
  const toDays = (days: Map<string, Segment[]>) => [...days]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dateJst, segments]) => ({
      dateJst,
      segments: segments.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt) || Date.parse(a.endAt) - Date.parse(b.endAt)),
    }));
  return { current: toDays(current), cancelled: toDays(cancelled) };
}
