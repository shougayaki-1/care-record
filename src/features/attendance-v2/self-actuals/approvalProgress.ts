// #291/#281 A18: one current observation per day. Old approvals are history,
// never a numerator or a deduction from a newer submitted duration.
// A missing/remanded day has no current duration; the values are known-only.
import type { SelfVerifiedDay } from './selfVerifiedActuals';

export function approvalProgress(days: readonly SelfVerifiedDay[]) {
  let approvedSeconds = 0;
  let pendingSeconds = 0;
  let confirmedDays = 0;
  let pendingDays = 0;
  let unresolvedDays = 0;
  for (const day of days) {
    if (day.state === 'verified-work' || day.state === 'confirmed-nonwork') {
      approvedSeconds += day.seconds;
      confirmedDays++;
    } else if (day.state === 'pending') {
      pendingSeconds += day.seconds;
      pendingDays++;
    } else if (day.state !== 'future') {
      unresolvedDays++;
    }
  }
  const knownSeconds = approvedSeconds + pendingSeconds;
  return {
    approvedSeconds, pendingSeconds, confirmedDays, pendingDays, unresolvedDays,
    // Unknown durations preclude the overall time rate. Explicit zero duration
    // also has no meaningful time-based denominator.
    timeApprovalPercent: unresolvedDays === 0 && knownSeconds > 0
      ? Math.floor(approvedSeconds * 100 / knownSeconds) : null,
  };
}
