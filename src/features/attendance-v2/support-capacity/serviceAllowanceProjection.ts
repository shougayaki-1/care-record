// #307: read-only projection for a single time-based allowance, not billing or authorization.
// Only a future authenticated adapter can vouch for scope, classification, canonical IDs,
// effective revisions, and completeness. A matching pin here does not establish that trust.
type AllowanceScope = Readonly<{
  officeId: string;
  beneficiaryId: string;
  allowanceId: string;
  unit: 'seconds';
  startJstDate: string;
  endJstDateExclusive: string;
}>;

export type ServiceAllowanceReadPin = Readonly<{
  scope: AllowanceScope;
  asOfJstDate: string;
  allowanceRevision: string;
  activityRevision: string;
}>;

type VisitRef = Readonly<{
  scope: AllowanceScope;
  activityRevision: string;
  // Same canonical ID through a planned visit, completion, correction, or cancellation.
  visitId: string;
  sourceRevision: string;
  serviceJstDate: string;
}>;

// These pins are from the trusted reconciliation input/confirmation, not the allowance ledger.
type ReconciliationPin = Readonly<{
  scope: AllowanceScope;
  visitId: string;
  visitRevision: string;
  reconciliationRevision: string;
  provisionRevision: string;
  providedSeconds: number;
  claimRevision: string;
  approvedClaimSeconds: number;
}>;

type RealizedVisit = VisitRef & Readonly<{
  state: 'realized';
  providedSeconds: number | null;
  // Supplied allowance debit, not inferred from provision, claims, or remaining capacity.
  postedDebitSeconds: number | null;
  // The same activity revision must cover verification across the complete set of visits.
  // This proof is independent of a claim approval or a reason for non-billable time.
  currentWorkRevision?: string | null;
  verifiedWork?: Readonly<{
    scope: AllowanceScope;
    activityRevision: string;
    visitId: string;
    visitRevision: string;
    workRevision: string;
    providedSeconds: number;
    ancillarySeconds: number;
    intervals: 'verified_disjoint' | 'unresolved';
  }> | null;
  currentReconciliation: ReconciliationPin | null;
  confirmedOfficeBurden: Readonly<{ base: ReconciliationPin; seconds: number }> | null;
}>;

type PlannedVisit = VisitRef & Readonly<{
  state: 'planned';
  // A supplied estimate, kept out of posted utilization until actually realized.
  estimatedDebitSeconds: number | null;
}>;

// The adapter has confirmed that no service was provided and no debit was posted.
// Reversing a realized visit is not represented as a planned cancellation.
type CancelledVisit = VisitRef & Readonly<{ state: 'cancelled_unrealized' }>;
type AllowanceVisit = RealizedVisit | PlannedVisit | CancelledVisit;

export type ServiceAllowanceEvidence = Readonly<{
  pin: ServiceAllowanceReadPin;
  coverage: 'complete' | 'incomplete';
  allowanceSeconds: number | null;
  // Exactly one effective row per visit; the caller must not pass revision history.
  visits: readonly AllowanceVisit[];
}>;

type HoldReason =
  | 'missing_or_mismatched_snapshot'
  | 'incomplete_coverage'
  | 'invalid_visit'
  | 'duplicate_visit'
  | 'unknown_quantity';

type Measure<T> = Readonly<{ state: 'known'; value: T }> | Readonly<{ state: 'held'; reason: HoldReason }>;
type Headroom = Readonly<{ remainingSeconds: number; excessSeconds: number }>;

type Projection = Readonly<{
  posted: Measure<Headroom & { debitSeconds: number }>;
  forecast: Measure<Headroom & { estimatedAdditionalSeconds: number; projectedDebitSeconds: number }>;
  provided: Measure<number>;
  approvedClaim: Measure<number>;
  // Unclaimed provision does not identify a payer or justify an office burden.
  unclaimedProvision: Measure<number>;
  verifiedWork: Measure<number>;
  confirmedOfficeBurden: Measure<number>;
}>;

function held(reason: HoldReason): Measure<never> {
  return { state: 'held', reason };
}

function holdAll(reason: HoldReason): Projection {
  const result = held(reason);
  return {
    posted: result, forecast: result, provided: result, approvedClaim: result,
    unclaimedProvision: result, verifiedWork: result, confirmedOfficeBurden: result,
  };
}

function known<T>(value: T): Measure<T> {
  return { state: 'known', value };
}

function validKey(value: string): boolean {
  return value.length > 0 && value === value.trim();
}

function validJstDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // Validate the civil date without using the host timezone or silently normalizing days.
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sameScope(a: AllowanceScope, b: AllowanceScope): boolean {
  return a.officeId === b.officeId && a.beneficiaryId === b.beneficiaryId && a.allowanceId === b.allowanceId
    && a.unit === b.unit && a.startJstDate === b.startJstDate && a.endJstDateExclusive === b.endJstDateExclusive;
}

function validPin(pin: ServiceAllowanceReadPin): boolean {
  const { scope, asOfJstDate } = pin;
  return validKey(scope.officeId) && validKey(scope.beneficiaryId) && validKey(scope.allowanceId)
    && scope.unit === 'seconds' && validKey(pin.allowanceRevision) && validKey(pin.activityRevision)
    && validJstDate(scope.startJstDate) && validJstDate(scope.endJstDateExclusive) && validJstDate(asOfJstDate)
    && scope.startJstDate < scope.endJstDateExclusive
    && scope.startJstDate <= asOfJstDate && asOfJstDate <= scope.endJstDateExclusive;
}

function validSeconds(seconds: number | null): seconds is number {
  return seconds !== null && Number.isSafeInteger(seconds) && seconds >= 0;
}

function addSeconds(a: number | null, b: number | null): number | null {
  if (!validSeconds(a) || !validSeconds(b) || !validSeconds(a + b)) return null;
  return a + b;
}

function headroom(limit: number, used: number): Headroom {
  return { remainingSeconds: Math.max(0, limit - used), excessSeconds: Math.max(0, used - limit) };
}

function verifiedWorkSeconds(visit: RealizedVisit): number | null {
  const work = visit.verifiedWork;
  if (!work || work.intervals !== 'verified_disjoint' || !sameScope(work.scope, visit.scope)
      || work.activityRevision !== visit.activityRevision || work.visitId !== visit.visitId
      || work.visitRevision !== visit.sourceRevision || !validKey(work.workRevision)
      || work.workRevision !== visit.currentWorkRevision || work.providedSeconds !== visit.providedSeconds) return null;
  return addSeconds(work.providedSeconds, work.ancillarySeconds);
}

function currentClaim(visit: RealizedVisit): ReconciliationPin | null {
  const current = visit.currentReconciliation;
  if (current === null || !sameScope(current.scope, visit.scope)
      || current.visitId !== visit.visitId || current.visitRevision !== visit.sourceRevision
      || ![current.reconciliationRevision, current.provisionRevision, current.claimRevision].every(validKey)
      || !validSeconds(visit.providedSeconds) || current.providedSeconds !== visit.providedSeconds
      || !validSeconds(current.approvedClaimSeconds)) return null;
  return current;
}

function confirmedBurdenSeconds(visit: RealizedVisit, current: ReconciliationPin | null): number | null {
  const proof = visit.confirmedOfficeBurden;
  if (!current || !proof || !validSeconds(proof.seconds)) return null;

  const { base } = proof;
  if (!sameScope(base.scope, current.scope) || base.visitId !== current.visitId || base.visitRevision !== current.visitRevision
      || base.reconciliationRevision !== current.reconciliationRevision
      || base.provisionRevision !== current.provisionRevision || base.providedSeconds !== current.providedSeconds
      || base.claimRevision !== current.claimRevision || base.approvedClaimSeconds !== current.approvedClaimSeconds) return null;

  // The difference is only an upper bound on supplied evidence; it is never emitted as an inferred burden.
  return proof.seconds <= current.providedSeconds - current.approvedClaimSeconds ? proof.seconds : null;
}

export function projectServiceAllowance(
  expected: ServiceAllowanceReadPin,
  evidence: ServiceAllowanceEvidence | null,
): Projection {
  if (!validPin(expected) || evidence === null || !sameScope(expected.scope, evidence.pin.scope)
      || expected.asOfJstDate !== evidence.pin.asOfJstDate || expected.activityRevision !== evidence.pin.activityRevision
      || expected.allowanceRevision !== evidence.pin.allowanceRevision) return holdAll('missing_or_mismatched_snapshot');
  if (evidence.coverage !== 'complete') return holdAll('incomplete_coverage');

  const ids = new Set<string>();
  let postedSeconds: number | null = 0;
  let plannedSeconds: number | null = 0;
  let providedSeconds: number | null = 0;
  let claimSeconds: number | null = 0;
  let unclaimedSeconds: number | null = 0;
  let workSeconds: number | null = 0;
  let burdenSeconds: number | null = 0;

  for (const visit of evidence.visits) {
    const { serviceJstDate } = visit;
    if (!sameScope(visit.scope, expected.scope) || visit.activityRevision !== expected.activityRevision
        || !validKey(visit.visitId) || !validKey(visit.sourceRevision) || !validJstDate(serviceJstDate)
        || serviceJstDate < expected.scope.startJstDate || serviceJstDate >= expected.scope.endJstDateExclusive
        || (visit.state === 'realized' && serviceJstDate > expected.asOfJstDate)
        || (visit.state === 'planned' && serviceJstDate < expected.asOfJstDate)) return holdAll('invalid_visit');
    if (ids.has(visit.visitId)) return holdAll('duplicate_visit');
    ids.add(visit.visitId);

    switch (visit.state) {
      case 'cancelled_unrealized':
        break;
      case 'planned':
        plannedSeconds = addSeconds(plannedSeconds, visit.estimatedDebitSeconds);
        break;
      case 'realized': {
        postedSeconds = addSeconds(postedSeconds, visit.postedDebitSeconds);
        providedSeconds = addSeconds(providedSeconds, visit.providedSeconds);
        const claim = currentClaim(visit);
        claimSeconds = addSeconds(claimSeconds, claim?.approvedClaimSeconds ?? null);
        // Validate each difference before addition: conflicting visits cannot cancel one another.
        unclaimedSeconds = addSeconds(unclaimedSeconds, claim ? claim.providedSeconds - claim.approvedClaimSeconds : null);
        workSeconds = addSeconds(workSeconds, verifiedWorkSeconds(visit));
        burdenSeconds = addSeconds(burdenSeconds, confirmedBurdenSeconds(visit, claim));
        break;
      }
      default:
        return holdAll('invalid_visit');
    }
  }

  const limit = evidence.allowanceSeconds;
  const projectedDebitSeconds = addSeconds(postedSeconds, plannedSeconds);
  return {
    posted: validSeconds(limit) && postedSeconds !== null
      ? known({ debitSeconds: postedSeconds, ...headroom(limit, postedSeconds) }) : held('unknown_quantity'),
    forecast: validSeconds(limit) && plannedSeconds !== null && projectedDebitSeconds !== null
      ? known({ estimatedAdditionalSeconds: plannedSeconds, projectedDebitSeconds, ...headroom(limit, projectedDebitSeconds) })
      : held('unknown_quantity'),
    provided: providedSeconds !== null ? known(providedSeconds) : held('unknown_quantity'),
    approvedClaim: claimSeconds !== null ? known(claimSeconds) : held('unknown_quantity'),
    unclaimedProvision: unclaimedSeconds !== null ? known(unclaimedSeconds) : held('unknown_quantity'),
    verifiedWork: workSeconds !== null ? known(workSeconds) : held('unknown_quantity'),
    confirmedOfficeBurden: burdenSeconds !== null ? known(burdenSeconds) : held('unknown_quantity'),
  };
}
