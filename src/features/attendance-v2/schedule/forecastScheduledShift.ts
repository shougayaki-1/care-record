import { forecastWork } from '../work-gap/workLimits';
import { finalizeScheduledShift } from './finalizedScheduleLedger';

type Forecast = Parameters<typeof forecastWork>[0];
type Shift = Parameters<typeof finalizeScheduledShift>[0];
type ScheduleDecision = Readonly<{
  employer: string;
  targetRevision: string;
  shiftRevision: string;
  shiftId: string;
  mode: 'notify' | 'hold-over-target';
}>;

// Trusted month snapshot excludes the proposed shift. Reconstruct its work
// from the actual candidate instead of accepting an independently supplied total.
export function forecastScheduledShift(
  input: Shift, forecast: Forecast, decision: ScheduleDecision,
  designation?: Parameters<typeof finalizeScheduledShift>[1],
) {
  const held = { status: 'held', actualEntry: 'allowed' } as const;
  if (input.shiftId !== decision.shiftId || input.revision !== decision.shiftRevision
    || forecast.targetRevision !== decision.targetRevision || forecast.employer !== decision.employer
    || input.plan.workerId !== forecast.worker || !forecast.thresholds.length
    || (decision.mode !== 'notify' && decision.mode !== 'hold-over-target')) return held;
  const proposed = finalizeScheduledShift(input, designation);
  if (proposed.status !== 'finalized') return held;
  const { plan } = proposed.ledger.original;
  const month = (minute: number) => new Date((minute + 540) * 60000).toISOString().slice(0, 7);
  if (month(plan.startMinute) !== forecast.month || month(plan.endMinute - 1) !== forecast.month) return held;
  const outstandingPlans = [...forecast.outstandingPlans];
  let cursor = plan.startMinute;
  for (const gap of [...plan.breaks, { startMinute: plan.endMinute, endMinute: plan.endMinute }]) {
    if (gap.startMinute > cursor) {
      const id = JSON.stringify([input.shiftId, input.revision, cursor]);
      if (outstandingPlans.some(row => row.id === id)) return held;
      outstandingPlans.push({ id, startSecond: cursor * 60, endSecond: gap.startMinute * 60 });
    }
    cursor = gap.endMinute;
  }
  const projection = forecastWork({ ...forecast, outstandingPlans });
  if (projection.status !== 'forecast') return held;
  if (projection.overTarget && decision.mode === 'hold-over-target') return { ...held, projection };
  return { ...proposed, actualEntry: 'allowed', projection } as const;
}
