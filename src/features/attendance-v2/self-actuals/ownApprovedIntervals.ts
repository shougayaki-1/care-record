import { z } from 'zod';

const interval = z.strictObject({ kind: z.enum(['work', 'break']),
  startSecond: z.number().int().min(0).max(86399), endSecond: z.number().int().min(1).max(86400),
});
const otherState = z.enum(['not-approved', 'remanded', 'nonwork', 'future', 'visit-reference', 'unavailable']);
const wire = z.discriminatedUnion('state', [
  z.strictObject({ workDate: z.iso.date(), state: z.literal('approved'), intervals: z.array(interval).min(1).max(32),
    workedSeconds: z.number().int().min(1).max(86400) }),
  z.strictObject({ workDate: z.iso.date(), state: otherState }),
]);

type ApprovedInterval = z.infer<typeof interval>;
export type OwnApprovedIntervals = Readonly<{ state: z.infer<typeof otherState> }> | Readonly<{
  state: 'approved'; intervals: readonly ApprovedInterval[]; workedSeconds: number; breakSeconds: number | null;
}>;

export function projectOwnApprovedIntervals(input: unknown, workDate: string): OwnApprovedIntervals {
  const result = wire.safeParse(input);
  if (!result.success || result.data.workDate !== workDate) return { state: 'unavailable' };
  const view = result.data;
  if (view.state !== 'approved') return { state: view.state };

  // Verify scope and exact native lengths again, not a best-effort clipping,
  // coalescing, filling of gaps, converting a draft or sorting bad data.
  let priorEnd: number | undefined;
  let worked = 0;
  let rested: number | null = null;
  for (const interval of view.intervals) {
    if (interval.startSecond >= interval.endSecond ||
      (priorEnd !== undefined && interval.startSecond !== priorEnd)) return { state: 'unavailable' };
    const length = interval.endSecond - interval.startSecond;
    if (interval.kind === 'work') worked += length;
    else rested = (rested ?? 0) + length;
    priorEnd = interval.endSecond;
  }
  if (view.intervals[0]?.kind !== 'work' || view.intervals.at(-1)?.kind !== 'work' || worked !== view.workedSeconds) {
    return { state: 'unavailable' };
  }
  return { state: 'approved', workedSeconds: worked, breakSeconds: rested, intervals: view.intervals };
}
