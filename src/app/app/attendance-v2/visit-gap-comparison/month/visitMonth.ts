import { z } from 'zod';
import type { SelfAttendanceMonth } from '../../me/selfAttendanceMonth';

const date = z.iso.date();
const seconds = z.number().int().positive().max(86_400);
const visitSeconds = seconds.nullable();
const previousConfirmedSeconds = z.number().int().min(0).max(86_400).nullable();
const day = z.discriminatedUnion('state', [
  z.strictObject({ date, state: z.enum(['not-ended', 'unavailable']) }),
  z.strictObject({
    date, state: z.enum(['incomplete', 'stale', 'recheck', 'undeclared']),
    visitSeconds, workSeconds: z.null(), previousConfirmedSeconds: z.null(),
  }),
  z.strictObject({ date, state: z.literal('returned'), visitSeconds, workSeconds: z.null(), previousConfirmedSeconds }),
  z.strictObject({ date, state: z.literal('pending'), visitSeconds, workSeconds: seconds.nullable(), previousConfirmedSeconds }),
  z.strictObject({ date, state: z.literal('confirmed'), visitSeconds, workSeconds: seconds, previousConfirmedSeconds }),
  z.strictObject({ date, state: z.literal('nonwork'), visitSeconds: z.null(), workSeconds: z.literal(0), previousConfirmedSeconds }),
]);
const response = z.strictObject({
  status: z.literal('ready'), month: z.string(), asOf: date, days: z.array(day).min(28).max(31),
});
export type VisitMonthDay = z.infer<typeof day>;
export const visitMonthPath = '/app/attendance-v2/visit-gap-comparison/month';

/** One closed JST day is counted at most once. Do not fold a former
 * confirmation, a pending correction, or a missing day into a confirmed sum. */
export function parseVisitMonth(raw: unknown, month: SelfAttendanceMonth, today: string) {
  const parsed = response.safeParse(raw);
  if (!parsed.success || parsed.data.month !== month.month || parsed.data.asOf !== today ||
    parsed.data.days.length !== Number(month.period.endDate.slice(-2))) return null;
  let verifiedDays = 0;
  let verified = 0;
  let projected = 0;
  let pendingDays = 0;
  let comparedDays = 0;
  let visits = 0;
  let outside = 0;
  for (const [i, row] of parsed.data.days.entries()) {
    if (row.date !== month.month + '-' + String(i + 1).padStart(2, '0') ||
      (row.date >= today) !== (row.state === 'not-ended')) return null;
    if (row.state === 'pending') {
      if (row.workSeconds === null) {
        if (row.visitSeconds !== null) return null;
      } else {
        if (row.visitSeconds !== null && row.workSeconds < row.visitSeconds) return null;
        projected += row.workSeconds;
        pendingDays++;
      }
    } else if (row.state === 'confirmed' || row.state === 'nonwork') {
      verifiedDays++;
      verified += row.workSeconds;
      if (row.visitSeconds !== null) {
        if (row.visitSeconds > row.workSeconds) return null;
        visits += row.visitSeconds;
        outside += row.workSeconds - row.visitSeconds;
        comparedDays++;
      }
    }
  }
  return {
    days: parsed.data.days,
    confirmed: verifiedDays ? { days: verifiedDays, seconds: verified } : null,
    provisional: pendingDays ? { days: pendingDays + verifiedDays, seconds: verified + projected } : null,
    compared: comparedDays ? { days: comparedDays, visitSeconds: visits, outsideSeconds: outside } : null,
  };
}
