import { z } from 'zod';

const interval = z.strictObject({
  startSecond: z.number().int().min(0).max(86399), endSecond: z.number().int().min(1).max(86400),
}).refine(x => x.startSecond < x.endSecond);
export const schedulePlan = z.strictObject({
  kind: z.enum(['scheduled', 'cancelled', 'no-schedule']), intervals: z.array(interval).max(96),
}).refine(p => p.kind !== 'scheduled' ? p.intervals.length === 0
  : p.intervals.length > 0 && p.intervals.every((i, j) => j === 0 || p.intervals[j - 1]!.endSecond <= i.startSecond));
export type SchedulePlan = Readonly<z.output<typeof schedulePlan>>;
