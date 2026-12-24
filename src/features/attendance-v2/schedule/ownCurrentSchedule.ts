import { z } from 'zod';

const utcTimestamp = z.iso.datetime({ precision: 6 });
const wireSegment = z.strictObject({
  status: z.enum(['current-plan', 'cancelled']),
  startAt: utcTimestamp,
  endAt: utcTimestamp,
});
const monthKey = z.string().length(7).regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/u).refine(month => month <= '9999-11');
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const wireAdmission = z.strictObject({ month: monthKey, modeVersion: revision, grantVersion: revision });
const wireView = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('source-unavailable'), month: monthKey }),
  z.strictObject({ status: z.literal('visible-current-plan'), month: monthKey, segments: z.array(wireSegment).max(1200) }),
]);

export type ScheduleAdmission = Readonly<z.infer<typeof wireAdmission>>;
export type OwnCurrentScheduleSegment = Readonly<z.infer<typeof wireSegment>>;
export type OwnCurrentScheduleWindow = Readonly<{ status: 'unavailable' }>
  | Readonly<{
    status: 'visible-current-plan';
    window: Readonly<{ fromDateJst: string; untilDateJstExclusive: string }>;
    segments: readonly OwnCurrentScheduleSegment[];
  }>;

export function parseOwnScheduleAdmission(input: unknown): ScheduleAdmission | null {
  const parsed = wireAdmission.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function parseOwnCurrentSchedule(input: unknown, month: string): OwnCurrentScheduleWindow | null {
  const parsed = wireView.safeParse(input);
  if (!parsed.success || parsed.data.month !== month) return null;
  if (parsed.data.status === 'source-unavailable') return { status: 'unavailable' };

  const fromDateJst = month + '-01';
  const end = new Date(fromDateJst + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1);
  const untilDateJstExclusive = end.toISOString().slice(0, 10);
  // Exact serialized UTC boundaries preserve sub-millisecond differences.
  const start = new Date(fromDateJst + 'T00:00:00+09:00').toISOString().replace(/\.000Z$/u, '.000000Z');
  const stop = new Date(untilDateJstExclusive + 'T00:00:00+09:00').toISOString().replace(/\.000Z$/u, '.000000Z');
  if (parsed.data.segments.some(s => s.startAt < start || stop < s.endAt || s.startAt >= s.endAt)) return null;
  return { status: 'visible-current-plan', window: { fromDateJst, untilDateJstExclusive }, segments: parsed.data.segments };
}
