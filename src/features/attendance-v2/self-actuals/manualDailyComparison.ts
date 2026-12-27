import { z } from 'zod';
import { dailyExcessSeconds } from '../comparison-service/kernels/attributedOvertime';
import type { SelfVerifiedDay } from './selfVerifiedActuals';

const worked = z.number().int().positive().max(86400);
const proof = z.strictObject({
  workDate: z.iso.date(),
  state: z.enum(['pending', 'verified-work']),
  seconds: worked,
  previousApprovedSeconds: worked.nullable(),
  dailyLimitSeconds: z.literal(28800),
  evidencePin: z.string().length(64).regex(/^[0-9a-f]{64}$/u),
});

type Day = Extract<SelfVerifiedDay, { state: 'pending' | 'verified-work' }>;
export type ManualDailyComparison = Readonly<{
  date: string; state: Day['state']; limitSeconds: number;
  excessSeconds: number; previousExcessSeconds: number | null;
}>;

// #550 may withhold a historical computation even if #263 still displays
// the historical duration. It cannot introduce another submission or total.
export function compareManualDay(day: Day, first: unknown, last: unknown): ManualDailyComparison | null {
  const a = proof.safeParse(first);
  const b = proof.safeParse(last);
  if (!a.success || !b.success || JSON.stringify(a.data) !== JSON.stringify(b.data)) return null;
  const { workDate, state, seconds, previousApprovedSeconds, dailyLimitSeconds } = b.data;
  if (workDate !== day.date || state !== day.state || seconds !== day.seconds ||
      (previousApprovedSeconds !== null && previousApprovedSeconds !== day.previousApprovedSeconds)) return null;
  return {
    date: workDate, state, limitSeconds: dailyLimitSeconds,
    excessSeconds: dailyExcessSeconds(seconds, dailyLimitSeconds),
    previousExcessSeconds: previousApprovedSeconds === null
      ? null : dailyExcessSeconds(previousApprovedSeconds, dailyLimitSeconds),
  };
}
