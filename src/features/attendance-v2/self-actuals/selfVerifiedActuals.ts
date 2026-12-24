import { z } from 'zod';

const date = z.iso.date();
const seconds = z.number().int().min(0).max(86400);
const positiveSeconds = seconds.min(1);
const visit = z.tuple([seconds, positiveSeconds]).refine(([start, end]) => end > start);
const reason = z.enum([
  'identity-unconfirmed', 'source-unconfirmed', 'source-not-connected', 'visit-only',
  'evidence-conflict', 'no-confirmed-evidence', 'recheck-required',
]);
const day = z.discriminatedUnion('state', [
  z.strictObject({ date, state: z.literal('verified-work'), seconds: positiveSeconds, previousApprovedSeconds: positiveSeconds.optional() }),
  z.strictObject({ date, state: z.literal('confirmed-nonwork'), seconds: z.literal(0) }),
  z.strictObject({ date, state: z.literal('pending'), seconds: positiveSeconds, previousApprovedSeconds: positiveSeconds.optional() }),
  z.strictObject({ date, state: z.literal('remanded'), previousApprovedSeconds: positiveSeconds.optional() }),
  z.strictObject({ date, state: z.literal('future') }),
  z.strictObject({
    date, state: z.literal('unknown'), reason,
    verifiedVisits: z.array(visit).min(1).max(64).optional(),
    previousApprovedSeconds: positiveSeconds.optional(),
  }),
]);
const wire = z.strictObject({
  status: z.literal('available'),
  month: z.string(),
  asOf: date,
  selectedDate: date.nullable(),
  days: z.array(day).min(28).max(31),
});

export type SelfVerifiedDay = z.infer<typeof day>;
export type SelfVerifiedActuals = Readonly<{
  days: readonly SelfVerifiedDay[];
  selectedDate: string | null;
  verifiedDayCount: number;
  verifiedSubtotalSeconds: number | null;
  coveredMonth: boolean;
}>;

export function parseSelfVerifiedActuals(
  data: unknown,
  expected: Readonly<{ month: string; startDate: string; endDate: string; selectedDate: string | null }>,
): SelfVerifiedActuals | null {
  const parsed = wire.safeParse(data);
  if (!parsed.success) return null;
  const { month, selectedDate, asOf, days } = parsed.data;
  if (month !== expected.month || selectedDate !== expected.selectedDate || expected.startDate !== month + '-01') return null;
  const expectedCount = Number(expected.endDate.slice(-2));
  if (expected.endDate.slice(0, 7) !== month || days.length !== expectedCount ||
      (selectedDate !== null && !days.some(x => x.date === selectedDate))) return null;

  let verifiedSubtotalSeconds = 0;
  let verifiedDayCount = 0;
  for (let i = 0; i < days.length; i++) {
    const row = days[i];
    if (row.date !== `${month}-${String(i + 1).padStart(2, '0')}` ||
        (row.state === 'future') !== (row.date > asOf)) return null;
    if (row.state === 'unknown') {
      if (row.verifiedVisits && (row.reason !== 'visit-only' || row.date !== selectedDate)) return null;
      if (row.previousApprovedSeconds !== undefined && row.reason !== 'recheck-required') return null;
    }
    if (row.state === 'verified-work' || row.state === 'confirmed-nonwork') {
      verifiedSubtotalSeconds += row.seconds;
      verifiedDayCount++;
    }
  }
  return {
    days,
    selectedDate,
    verifiedDayCount,
    verifiedSubtotalSeconds: verifiedDayCount > 0 ? verifiedSubtotalSeconds : null,
    coveredMonth: asOf > expected.endDate && verifiedDayCount === days.length,
  };
}

export function formatVerifiedSeconds(value: number): string {
  return `${Math.floor(value / 3600)}時間${Math.floor(value % 3600 / 60)}分${value % 60 ? `${value % 60}秒` : ''}`;
}

export function formatVisitClock(second: number): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(second / 3600))}:${two(Math.floor(second % 3600 / 60))}${second % 60 ? `:${two(second % 60)}` : ''}`;
}
