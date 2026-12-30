import { z } from 'zod';
import { exactYen } from '@/features/attendance-v2/payroll-trial/payrollPresentation';

const seconds = z.number().int().nonnegative().max(31 * 86400);
const day = (value: string) => Date.parse(value + 'T00:00:00Z') / 1000;

// The approved period is inclusive. Check both sides of the as-of instant
// independently. Never interpret a missing amount or coverage as zero.
export const outlook = z.strictObject({
  from: z.iso.date(), through: z.iso.date(), asOf: z.iso.date(), second: z.number().int().min(0).max(86399),
  worked: seconds, remaining: seconds, hourly: z.number().int().min(1).max(1_000_000),
  allowance: z.number().int().nonnegative(),
}).refine(row => {
  const start = day(row.from);
  const cutoff = day(row.asOf) + row.second;
  const end = day(row.through) + 86400;
  return start <= cutoff && cutoff < end && end - start <= 31 * 86400
    && row.worked <= cutoff - start && row.remaining <= end - cutoff;
});

export type Outlook = z.infer<typeof outlook>;

export function outlookAmounts(row: Outlook) {
  const actual = BigInt(row.worked) * BigInt(row.hourly);
  const planned = BigInt(row.remaining) * BigInt(row.hourly);
  const extra = BigInt(row.allowance) * BigInt(3600);
  return { actual: exactYen(actual), planned: exactYen(planned), allowance: exactYen(extra), total: exactYen(actual + planned + extra) };
}
