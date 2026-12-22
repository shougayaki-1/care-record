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
type DutyEvidence = Readonly<{
  scope: Scope;
  evidence: EvidenceKind;
  status: 'verified_duty_envelope' | 'unverified';
  dutyId: string;
  dutyRevision: string;
}>;
type DutyEnvelope = DutyEvidence & Readonly<{ startMinute: number; endMinute: number }>;
type SecondDutyEnvelope = DutyEvidence & Readonly<{ startSecond: number; endSecond: number }>;
type EvidenceCoverage = Readonly<{
  scope: Scope;
  evidence: EvidenceKind;
  revision: string;
  coverage: 'verified_complete' | 'incomplete' | 'unknown';
}>;
type EvidenceSnapshot = EvidenceCoverage & Readonly<{
  coveredFromMinute: number;
  coveredUntilMinute: number;
  duties: readonly DutyEnvelope[] | null;
}>;
type SecondEvidenceSnapshot = EvidenceCoverage & Readonly<{
  coveredFromSecond: number;
  coveredUntilSecond: number;
  duties: readonly SecondDutyEnvelope[] | null;
}>;
type GapWarning<Unit extends 'gapMinutes' | 'gapSeconds'> = Readonly<{
  previous: Readonly<{ dutyId: string; dutyRevision: string }>;
  next: Readonly<{ dutyId: string; dutyRevision: string }>;
}> & Readonly<Record<Unit, number>>;
type HoldReason = 'invalid_day' | 'unverified_policy' | 'stale_evidence' | 'insufficient_coverage' | 'unverified_duty' | 'conflicting_duties';
type LaneResult<Unit extends 'gapMinutes' | 'gapSeconds'> =
  | Readonly<{ status: 'held'; reason: HoldReason }>
  | Readonly<{ status: 'no_duty_start_on_date'; evidenceRevision: string }>
  | Readonly<{ status: 'checked'; evidenceRevision: string; checkedDutyStarts: number; warnings: readonly GapWarning<Unit>[] }>;
type GapResult<Unit extends 'gapMinutes' | 'gapSeconds'> = Readonly<{
  startDateJst: string;
  policyRevision: string;
  actual: LaneResult<Unit>;
  scheduled: LaneResult<Unit>;
}>;

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_DAY = 86_400;
const JST_OFFSET_SECONDS = 32_400;
const DATE_LIMIT_SECONDS = 8_640_000_000_000 - SECONDS_PER_DAY;

function isSecond(second: number): boolean {
  return Number.isSafeInteger(second) && Math.abs(second) <= DATE_LIMIT_SECONDS;
}

function midnight(dateJst: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateJst)) return null;
  const second = Date.parse(dateJst + 'T00:00:00+09:00') / 1_000;
  return isSecond(second) && new Date((second + JST_OFFSET_SECONDS) * 1_000).toISOString().split('T')[0] === dateJst ? second : null;
}

function sameScope(expected: Scope, observed: Scope): boolean {
  return Boolean(expected.employerId?.trim() && expected.workerId?.trim())
    && expected.employerId === observed.employerId && expected.workerId === observed.workerId;
}

function held(reason: HoldReason): Readonly<{ status: 'held'; reason: HoldReason }> {
  return { status: 'held', reason };
}

function checkLane(
  scope: Scope, evidence: EvidenceKind, revision: string, snapshot: SecondEvidenceSnapshot | null,
  dayStart: number, requiredSeconds: number,
): LaneResult<'gapSeconds'> {
  if (!snapshot) return held('insufficient_coverage');
  if (!revision?.trim() || !sameScope(scope, snapshot.scope) || snapshot.evidence !== evidence || snapshot.revision !== revision) {
    return held('stale_evidence');
  }
  const until = dayStart + SECONDS_PER_DAY;
  const requiredFrom = dayStart - requiredSeconds;
  if (snapshot.coverage !== 'verified_complete' || !isSecond(requiredFrom) || !isSecond(until)
    || !isSecond(snapshot.coveredFromSecond) || !isSecond(snapshot.coveredUntilSecond)
    || snapshot.coveredFromSecond > requiredFrom || snapshot.coveredUntilSecond < until) {
    return held('insufficient_coverage');
  }

  // An unloaded list is not an attested empty list. Inspect it only after the
  // policy, scope, revision and completeness checks have passed.
  const rows = snapshot.duties;
  if (!Array.isArray(rows)) return held('unverified_duty');
  const duties: SecondDutyEnvelope[] = [];
  const dutyIds = new Set<string>();
  for (const duty of rows) {
    if (!duty?.scope) return held('unverified_duty');
    if (!sameScope(scope, duty.scope)) continue;
    if (!isSecond(duty.startSecond) || !isSecond(duty.endSecond) || duty.startSecond >= duty.endSecond) return held('unverified_duty');
    if (duty.endSecond <= requiredFrom || duty.startSecond >= until) continue;
    if (duty.status !== 'verified_duty_envelope' || duty.evidence !== evidence || !duty.dutyId?.trim() || !duty.dutyRevision?.trim()) {
      return held('unverified_duty');
    }
    if (dutyIds.has(duty.dutyId)) return held('conflicting_duties');
    dutyIds.add(duty.dutyId);
    duties.push(duty);
  }
  duties.sort((a, b) => a.startSecond - b.startSecond || a.endSecond - b.endSecond);
  const warnings: GapWarning<'gapSeconds'>[] = [];
  let checkedDutyStarts = 0;
  let previous: SecondDutyEnvelope | undefined;
  for (const duty of duties) {
    if (previous && duty.startSecond < previous.endSecond) return held('conflicting_duties');
    if (duty.startSecond >= dayStart) {
      checkedDutyStarts++;
      // If no predecessor intersects the covered lookback, the minimum available gap is known,
      // but the exact elapsed rest (and any duty outside this narrow window) is unknown.
      if (previous) {
        const gapSeconds = duty.startSecond - previous.endSecond;
        if (gapSeconds < requiredSeconds) warnings.push({
          previous: { dutyId: previous.dutyId, dutyRevision: previous.dutyRevision },
          next: { dutyId: duty.dutyId, dutyRevision: duty.dutyRevision },
          gapSeconds,
        });
      }
    }
    previous = duty;
  }
  return checkedDutyStarts > 0
    ? { status: 'checked', evidenceRevision: revision, checkedDutyStarts, warnings }
    : { status: 'no_duty_start_on_date', evidenceRevision: revision };
}

/** Whole-second observations are compared to the existing approved minutes
 * threshold without rounding either boundary or inventing a new policy. */
export function checkMinimumWorkGapInSeconds(
  request: GapRequest, policy: GapPolicy | null,
  evidence: Readonly<Record<EvidenceKind, SecondEvidenceSnapshot | null>>,
): GapResult<'gapSeconds'> {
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
  const requiredSeconds = policy.minimumGapMinutes * SECONDS_PER_MINUTE;
  return {
    ...summary,
    actual: checkLane(request.scope, 'actual', request.evidenceRevisions.actual, evidence.actual, dayStart, requiredSeconds),
    scheduled: checkLane(request.scope, 'scheduled', request.evidenceRevisions.scheduled, evidence.scheduled, dayStart, requiredSeconds),
  };
}

function snapshotInSeconds(snapshot: EvidenceSnapshot | null): SecondEvidenceSnapshot | null {
  if (!snapshot) return null;
  // Preserve the minute contract: fractional-minute input is invalid, even
  // if it happens to multiply to a whole second. Use the seconds API instead.
  const seconds = (minutes: number) => Number.isSafeInteger(minutes) ? minutes * SECONDS_PER_MINUTE : NaN;
  return {
    get scope() { return snapshot.scope; },
    get evidence() { return snapshot.evidence; },
    get revision() { return snapshot.revision; },
    get coverage() { return snapshot.coverage; },
    get coveredFromSecond() { return seconds(snapshot.coveredFromMinute); },
    get coveredUntilSecond() { return seconds(snapshot.coveredUntilMinute); },
    get duties() {
      const rows = snapshot.duties;
      if (!Array.isArray(rows) || rows.some(duty => !duty)) return null;
      return (rows as readonly DutyEnvelope[]).map(({ startMinute, endMinute, ...duty }) => ({
        ...duty, startSecond: seconds(startMinute), endSecond: seconds(endMinute),
      }));
    },
  };
}

function laneInMinutes(result: LaneResult<'gapSeconds'>): LaneResult<'gapMinutes'> {
  if (result.status !== 'checked') return result;
  return { ...result, warnings: result.warnings.map(({ gapSeconds, ...warning }) => ({
    ...warning, gapMinutes: gapSeconds / SECONDS_PER_MINUTE,
  })) };
}

/** Existing whole-minute interface; both callers use the same interval logic. */
export function checkMinimumWorkGap(
  request: GapRequest, policy: GapPolicy | null,
  evidence: Readonly<Record<EvidenceKind, EvidenceSnapshot | null>>,
): GapResult<'gapMinutes'> {
  const result = checkMinimumWorkGapInSeconds(request, policy, {
    get actual() { return snapshotInSeconds(evidence.actual); },
    get scheduled() { return snapshotInSeconds(evidence.scheduled); },
  });
  return { ...result, actual: laneInMinutes(result.actual), scheduled: laneInMinutes(result.scheduled) };
}
