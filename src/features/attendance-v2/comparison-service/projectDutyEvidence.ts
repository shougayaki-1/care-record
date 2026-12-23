import type { normalizeDuty } from './kernels/normalizeDuty';

type NormalizedDuty = Extract<ReturnType<typeof normalizeDuty>, { status: 'comparison-only' }>;
type ReviewTag = 'confirmed-tasks-overlap' | 'confirmed-break-interrupted' | 'planned-break-unconfirmed';

export type ComparisonDutyEvidence = Readonly<{
  dutyKey: string;
  normalizedWorkedSeconds: number;
  officeWorkTime: 'not-evaluated';
  allocationStatus: 'not-evaluated' | 'held-unattributed-overlap';
  confirmedBreakSeconds: number;
  overlappingConfirmedTaskSeconds: number;
  interruptedConfirmedBreakSeconds: number;
  unconfirmedPlannedBreakSeconds: number;
  reviewIntervals: readonly Readonly<{
    startSecond: number;
    endSecond: number;
    tags: readonly ReviewTag[];
  }>[];
}>;

/** Map already validated internal evidence, not client input, to a scope-limited DTO.
 * Causal source IDs stay with the authoritative snapshot. Distinct task references
 * establish temporal overlap only, not legitimacy, pay treatment or a duplicate registration.
 */
export function projectDutyEvidence(normalized: NormalizedDuty): ComparisonDutyEvidence {
  const reviewIntervals: ComparisonDutyEvidence['reviewIntervals'][number][] = [];
  for (const part of normalized.parts) {
    const tags: ReviewTag[] = [];
    if (part.activeReferences.length > 1) tags.push('confirmed-tasks-overlap');
    if (part.activeReferences.length > 0 && part.breakReferences.length > 0) tags.push('confirmed-break-interrupted');
    if (part.plannedBreakReferences.length > 0 && part.breakReferences.length === 0) tags.push('planned-break-unconfirmed');
    if (tags.length === 0) continue;
    const previous = reviewIntervals.at(-1);
    if (previous?.endSecond === part.startSecond && previous.tags.length === tags.length
      && previous.tags.every((value, i) => value === tags[i])) {
      reviewIntervals[reviewIntervals.length - 1] = { startSecond: previous.startSecond, endSecond: part.endSecond, tags };
    } else {
      reviewIntervals.push({ startSecond: part.startSecond, endSecond: part.endSecond, tags });
    }
  }
  return {
    dutyKey: normalized.dutyId,
    normalizedWorkedSeconds: normalized.workedSeconds,
    // A same-office elapsed-work view is not evidence for distributing time
    // by workplace. This comparison never automatically allocates overlap.
    officeWorkTime: 'not-evaluated',
    allocationStatus: normalized.overlappingTaskSeconds > 0 ? 'held-unattributed-overlap' : 'not-evaluated',
    confirmedBreakSeconds: normalized.confirmedBreakSeconds,
    overlappingConfirmedTaskSeconds: normalized.overlappingTaskSeconds,
    interruptedConfirmedBreakSeconds: normalized.restInterruptedSeconds,
    unconfirmedPlannedBreakSeconds: normalized.plannedBreakUnconfirmedSeconds,
    reviewIntervals,
  };
}
