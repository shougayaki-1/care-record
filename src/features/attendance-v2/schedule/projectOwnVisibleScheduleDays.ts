import type { OwnCurrentScheduleWindow } from './ownCurrentSchedule';

type Visible = Extract<OwnCurrentScheduleWindow, { status: 'visible-current-plan' }>;
type Segment = Readonly<{ startAt: string; endAt: string }>;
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
 * Display projection only. Each clipped own segment is rendered once at its
 * first visible JST date, even when crossing midnight within the month.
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
  for (const { startAt, endAt, status } of view.segments) {
    const start = Date.parse(startAt);
    const end = Date.parse(endAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || startAt >= endAt || start < first || exclusiveEnd < end) return null;
    const destination = status === 'current-plan' ? current : cancelled;
    const date = civilDay(start);
    const entries = destination.get(date) ?? [];
    entries.push({ startAt, endAt });
    destination.set(date, entries);
  }

  // The native wire uses fixed-width UTC with microseconds.
  const toDays = (days: Map<string, Segment[]>) => [...days]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([dateJst, segments]) => ({
      dateJst,
      segments: segments.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt)),
    }));
  return { current: toDays(current), cancelled: toDays(cancelled) };
}
