import { z } from 'zod';

const seconds = z.number().int().min(0).max(86_400);
const interval = z.tuple([seconds, seconds]).refine(([start, end]) => start < end);
const unfinished = z.enum([
  'future', 'identity-unconfirmed', 'source-unconfirmed', 'different-source', 'observation-unconfirmed',
]);
const response = z.union([
  z.strictObject({ workDate: z.iso.date(), status: unfinished }),
  z.strictObject({
    workDate: z.iso.date(), status: z.literal('observed'), intervals: z.array(interval).max(64),
    incomplete: z.boolean(),
  }),
]);

export type VisitReferenceSpan = readonly [start: number, end: number];

export type OwnVisitReference =
  | Readonly<{ state: 'choose' }>
  | Readonly<{ state: 'held'; workDate: string; reason: z.infer<typeof unfinished> | 'read-unconfirmed' }>
  | Readonly<{
    state: 'observed'; workDate: string; incomplete: boolean;
    visits: readonly VisitReferenceSpan[];
    overlaps: readonly VisitReferenceSpan[];
    gaps: readonly VisitReferenceSpan[];
    documentedSeconds: number;
  }>;

function extendSpan(result: VisitReferenceSpan[], start: number, end: number) {
  const previous = result.at(-1);
  if (previous && previous[1] === start) result[result.length - 1] = [previous[0], end];
  else result.push([start, end]);
}

/** Project only authorized day-relative timeline facts. Do not extrapolate
 * before/after the visible records or call a gap work, rest or travel. */
export function projectOwnVisitReference(raw: unknown, workDate: string): OwnVisitReference {
  const parsed = response.safeParse(raw);
  if (!parsed.success || parsed.data.workDate !== workDate)
    return { state: 'held', workDate, reason: 'read-unconfirmed' };
  if (parsed.data.status !== 'observed') return { state: 'held', workDate, reason: parsed.data.status };

  const visits = parsed.data.intervals.sort(([a0, a1], [b0, b1]) => a0 - b0 || a1 - b1);
  const events = new Map<number, number>();
  for (const [start, end] of visits) {
    events.set(start, (events.get(start) ?? 0) + 1);
    events.set(end, (events.get(end) ?? 0) - 1);
  }
  const overlaps: VisitReferenceSpan[] = [];
  const gaps: VisitReferenceSpan[] = [];
  let documentedSeconds = 0;
  let active = 0;
  let previous: number | undefined;
  for (const [boundary, change] of [...events].sort(([a], [b]) => a - b)) {
    if (previous !== undefined) {
      if (active > 0) documentedSeconds += boundary - previous;
      if (active > 1) extendSpan(overlaps, previous, boundary);
      if (active === 0 && !parsed.data.incomplete) extendSpan(gaps, previous, boundary);
    }
    active += change;
    previous = boundary;
  }
  return { state: 'observed', workDate, incomplete: parsed.data.incomplete, visits, overlaps, gaps, documentedSeconds };
}
