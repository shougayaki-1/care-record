import type { SelfVerifiedDay } from '../self-actuals/selfVerifiedActuals';

/** Scope: only the consecutive JST dates of an already admitted self month.
 * Unknown/future dates are never evidence of rest, leave, or absence. */
export type ObservedRunBoundary = 'confirmed-nonwork' | 'unconfirmed' | 'future' | 'outside-month';
export type ObservedWorkRun = Readonly<{
  startDate: string;
  endDate: string;
  days: number;
  before: ObservedRunBoundary;
  after: ObservedRunBoundary;
}>;
export type ObservedWorkRuns = Readonly<{
  runs: readonly ObservedWorkRun[];
  // Null means there was no verified working day from which to observe a run.
  longestObservedDays: number | null;
  confirmedNonworkDays: number;
  unconfirmedDays: number;
  futureDays: number;
}>;

function boundary(day: SelfVerifiedDay | undefined): ObservedRunBoundary {
  if (!day) return 'outside-month';
  if (day.state === 'confirmed-nonwork') return 'confirmed-nonwork';
  if (day.state === 'future') return 'future';
  return 'unconfirmed';
}

export function observeWorkRuns(days: readonly SelfVerifiedDay[]): ObservedWorkRuns {
  const runs: ObservedWorkRun[] = [];
  let longestObservedDays: number | null = null;
  let confirmedNonworkDays = 0, unconfirmedDays = 0, futureDays = 0;
  for (let i = 0; i < days.length;) {
    const day = days[i];
    if (day.state !== 'verified-work') {
      if (day.state === 'confirmed-nonwork') confirmedNonworkDays++;
      else if (day.state === 'future') futureDays++;
      else unconfirmedDays++;
      i++;
      continue;
    }
    const from = i;
    while (i < days.length && days[i].state === 'verified-work') i++;
    const length = i - from;
    const run = { startDate: days[from].date, endDate: days[i - 1].date, days: length,
      before: boundary(days[from - 1]), after: boundary(days[i]) };
    runs.push(run);
    longestObservedDays = Math.max(longestObservedDays ?? 0, length);
  }
  return { runs, longestObservedDays, confirmedNonworkDays, unconfirmedDays, futureDays };
}
