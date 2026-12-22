// #300: an advisory minimum-gap check between already classified whole-duty envelopes.
// A future trusted adapter supplies an effective policy and verified coverage including every
// target duty intersecting its interval, even one starting earlier. Request flags are not proof.
// This module never decides what counts as work, blends forecast with actual, or authorizes saves.
type Scope = Readonly<{ employerId: string; workerId: string }>;
type EvidenceKind = 'actual' | 'scheduled';
type GapRequest = Readonly<{
  scope: Scope;
  startDateJst: string;
  policyRevision: string;
  evidenceRevisions: Readonly<Record<EvidenceKind, string>>;
}>;
type GapPolicy = Readonly<{
  scope: Scope;
  verification: 'trusted_adapter_verified' | 'unverified';
  revision: string;
  startDateJst: string;
  endDateExclusiveJst: string;
  minimumGapMinutes: number;
}>;
type DutyEnvelope = Readonly<{
  scope: Scope;
  evidence: EvidenceKind;
  status: 'verified_duty_envelope' | 'unverified';
  dutyId: string;
  dutyRevision: string;
  startMinute: number;
  endMinute: number;
}>;
type EvidenceSnapshot = Readonly<{
  scope: Scope;
  evidence: EvidenceKind;
  revision: string;
  coverage: 'verified_complete' | 'incomplete' | 'unknown';
  coveredFromMinute: number;
  coveredUntilMinute: number;
  duties: readonly DutyEnvelope[];
}>;
type GapWarning = Readonly<{
  previous: Readonly<{ dutyId: string; dutyRevision: string }>;
  next: Readonly<{ dutyId: string; dutyRevision: string }>;
  gapMinutes: number;
}>;
type HoldReason = 'invalid_day' | 'unverified_policy' | 'stale_evidence' | 'insufficient_coverage' | 'unverified_duty' | 'conflicting_duties';
type LaneResult =
  | Readonly<{ status: 'held'; reason: HoldReason }>
  | Readonly<{ status: 'no_duty_start_on_date'; evidenceRevision: string }>
  | Readonly<{ status: 'checked'; evidenceRevision: string; checkedDutyStarts: number; warnings: readonly GapWarning[] }>;
type GapResult = Readonly<{
  startDateJst: string;
  policyRevision: string;
  actual: LaneResult;
  scheduled: LaneResult;
}>;

const MINUTES_PER_DAY = 1_440;
const JST_OFFSET_MINUTES = 540;
const DATE_LIMIT_MINUTES = 144_000_000_000 - MINUTES_PER_DAY;

function isMinute(minute: number): boolean {
  return Number.isSafeInteger(minute) && Math.abs(minute) <= DATE_LIMIT_MINUTES;
}

function midnight(dateJst: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateJst)) return null;
  const minute = Date.parse(dateJst + 'T00:00:00+09:00') / 60_000;
  return isMinute(minute) && new Date((minute + JST_OFFSET_MINUTES) * 60_000).toISOString().split('T')[0] === dateJst ? minute : null;
}

function sameScope(expected: Scope, observed: Scope): boolean {
  return Boolean(expected.employerId?.trim() && expected.workerId?.trim())
    && expected.employerId === observed.employerId && expected.workerId === observed.workerId;
}

function held(reason: HoldReason): LaneResult {
  return { status: 'held', reason };
}

function checkLane(
  scope: Scope, evidence: EvidenceKind, revision: string, snapshot: EvidenceSnapshot | null,
  dayStart: number, requiredMinutes: number,
): LaneResult {
  if (!snapshot) return held('insufficient_coverage');
  if (!revision?.trim() || !sameScope(scope, snapshot.scope) || snapshot.evidence !== evidence || snapshot.revision !== revision) {
    return held('stale_evidence');
  }
  const until = dayStart + MINUTES_PER_DAY;
  const requiredFrom = dayStart - requiredMinutes;
  if (snapshot.coverage !== 'verified_complete' || !isMinute(requiredFrom) || !isMinute(until)
    || !isMinute(snapshot.coveredFromMinute) || !isMinute(snapshot.coveredUntilMinute)
    || snapshot.coveredFromMinute > requiredFrom || snapshot.coveredUntilMinute < until) {
    return held('insufficient_coverage');
  }

  const duties: DutyEnvelope[] = [];
  const dutyIds = new Set<string>();
  for (const duty of snapshot.duties) {
    if (!sameScope(scope, duty.scope)) continue;
    if (!isMinute(duty.startMinute) || !isMinute(duty.endMinute) || duty.startMinute >= duty.endMinute) return held('unverified_duty');
    if (duty.endMinute <= requiredFrom || duty.startMinute >= until) continue;
    if (duty.status !== 'verified_duty_envelope' || duty.evidence !== evidence || !duty.dutyId?.trim() || !duty.dutyRevision?.trim()) {
      return held('unverified_duty');
    }
    if (dutyIds.has(duty.dutyId)) return held('conflicting_duties');
    dutyIds.add(duty.dutyId);
    duties.push(duty);
  }
  duties.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const warnings: GapWarning[] = [];
  let checkedDutyStarts = 0;
  let previous: DutyEnvelope | undefined;
  for (const duty of duties) {
    if (previous && duty.startMinute < previous.endMinute) return held('conflicting_duties');
    if (duty.startMinute >= dayStart) {
      checkedDutyStarts++;
      // If no predecessor intersects the covered lookback, the minimum available gap is known,
      // but the exact elapsed rest (and any duty outside this narrow window) is unknown.
      if (previous) {
        const gapMinutes = duty.startMinute - previous.endMinute;
        if (gapMinutes < requiredMinutes) warnings.push({
          previous: { dutyId: previous.dutyId, dutyRevision: previous.dutyRevision },
          next: { dutyId: duty.dutyId, dutyRevision: duty.dutyRevision },
          gapMinutes,
        });
      }
    }
    previous = duty;
  }
  return checkedDutyStarts > 0
    ? { status: 'checked', evidenceRevision: revision, checkedDutyStarts, warnings }
    : { status: 'no_duty_start_on_date', evidenceRevision: revision };
}

export function checkMinimumWorkGap(
  request: GapRequest, policy: GapPolicy | null,
  evidence: Readonly<Record<EvidenceKind, EvidenceSnapshot | null>>,
): GapResult {
  const summary = { startDateJst: request.startDateJst, policyRevision: request.policyRevision };
  const dayStart = midnight(request.startDateJst);
  if (dayStart === null) return { ...summary, actual: held('invalid_day'), scheduled: held('invalid_day') };
  const policyStart = policy ? midnight(policy.startDateJst) : null;
  const policyEnd = policy ? midnight(policy.endDateExclusiveJst) : null;
  if (!policy || policy.verification !== 'trusted_adapter_verified' || !sameScope(request.scope, policy.scope)
    || !request.policyRevision?.trim() || policy.revision !== request.policyRevision
    || policyStart === null || policyEnd === null || dayStart < policyStart || dayStart >= policyEnd
    || !Number.isSafeInteger(policy.minimumGapMinutes) || policy.minimumGapMinutes <= 0) {
    return { ...summary, actual: held('unverified_policy'), scheduled: held('unverified_policy') };
  }
  return {
    ...summary,
    actual: checkLane(request.scope, 'actual', request.evidenceRevisions.actual, evidence.actual, dayStart, policy.minimumGapMinutes),
    scheduled: checkLane(request.scope, 'scheduled', request.evidenceRevisions.scheduled, evidence.scheduled, dayStart, policy.minimumGapMinutes),
  };
}
