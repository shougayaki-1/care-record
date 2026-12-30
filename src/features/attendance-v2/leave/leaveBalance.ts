// #299: replay already-adjudicated evidence. No entitlement, unit conversion, date-limit
// policy, grant ordering, or authorization can be inferred by this calculation.
type LeaveScope = Readonly<{
  employerId: string;
  workerId: string;
  leaveTypeId: string;
  leaveKind: 'statutory' | 'custom';
  unit: 'half_day' | 'minute';
  policyRevision: string;
  ledgerRevision: string;
  // The authorized caller pins the immediately preceding closed ledger when required.
  previousLedgerRevision?: string;
}>;

type LeaveExpiry =
  | Readonly<{ kind: 'expires'; unavailableFromJst: string }>
  | Readonly<{ kind: 'no_expiry' }>;

type Grant = Readonly<{
  id: string;
  evidenceRef: string;
  availableFromJst: string;
  units: number;
  expiry: LeaveExpiry;
}>;

type Allocation = Readonly<{ grantId: string; units: number }>;
type MovementBase = Readonly<{ id: string; evidenceRef: string; sequence: number; effectiveDateJst: string }>;
type Movement = MovementBase & (
  | Readonly<{
    kind: 'approved_usage';
    applicationId: string;
    approvalRevision: string;
    allocations: readonly Allocation[];
  }>
  | Readonly<{ kind: 'cancel_usage'; usageId: string; expectedApprovalRevision: string }>
);

// The caller must provide this from an immutable, complete, authorized projection. A client
// request or a current mutable list does not establish scope, coverage, or past revisions.
type Period = Readonly<{
  scope: LeaveScope;
  coverage:
    | Readonly<{ state: 'incomplete' }>
    | Readonly<{ state: 'complete'; fromJst: string; throughJst: string }>;
  grants: readonly Grant[];
  movements: readonly Movement[];
}>;

type LeaveSnapshot = Period & Readonly<{
  carryover?: Readonly<{
    evidenceRef: string;
    previous: Period;
    approvedLots: readonly Allocation[];
  }>;
}>;

type Lots = Map<string, { grant: Grant; remaining: number }>;

type HoldReason =
  | 'invalid_carryover' | 'invalid_instant' | 'stale_scope' | 'incomplete_ledger'
  | 'invalid_grant' | 'invalid_movement' | 'conflicting_evidence'
  | 'grant_not_available' | 'insufficient_balance' | 'invalid_cancellation' | 'unrepresentable_total';

type LeaveBalance =
  | Readonly<{ status: 'held'; asOfDateJst: string | null; reason: HoldReason }>
  | Readonly<{
    status: 'calculated';
    asOfDateJst: string;
    ledgerRevision: string;
    policyRevision: string;
    unit: LeaveScope['unit'];
    availableUnits: number;
    expiredUnusedUnits: number;
    // Portion of today's available balance sharing the earliest explicit expiry.
    // This is not a future balance forecast or a statutory leave-taking deadline.
    nextExpiry: Readonly<{ unavailableFromJst: string; remainingUnits: number }> | null;
    appliedMovementIds: readonly string[];
    opening?: Readonly<{ ledgerRevision: string; evidenceRef: string; units: number }>;
  }>;

const JST_OFFSET_MS = 9 * 60 * 60 * 1_000;

function isCivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateInJst(instantMs: number): string | null {
  if (!Number.isSafeInteger(instantMs)) return null;
  const date = new Date(instantMs + JST_OFFSET_MS);
  if (!Number.isFinite(date.getTime())) return null;
  const civilDate = date.toISOString().split('T')[0];
  return isCivilDate(civilDate) ? civilDate : null;
}

const nonBlank = (value: string) => typeof value === 'string' && value.trim().length !== 0;
const positiveUnits = (value: number) => Number.isSafeInteger(value) && value > 0;

function scopeMatches(expected: LeaveScope, actual: LeaveScope): boolean {
  const fields = ['employerId', 'workerId', 'leaveTypeId', 'leaveKind', 'unit', 'policyRevision', 'ledgerRevision'] as const;
  return (expected.unit === 'half_day' || expected.unit === 'minute')
    && (expected.leaveKind === 'statutory' || expected.leaveKind === 'custom')
    && expected.previousLedgerRevision === actual.previousLedgerRevision
    && fields.every(field => nonBlank(expected[field]) && expected[field] === actual[field]);
}

function validGrant(grant: Grant): boolean {
  return nonBlank(grant.id) && nonBlank(grant.evidenceRef) && positiveUnits(grant.units) && isCivilDate(grant.availableFromJst)
    && (grant.expiry?.kind === 'no_expiry'
      || (grant.expiry?.kind === 'expires' && isCivilDate(grant.expiry.unavailableFromJst)
        && grant.availableFromJst < grant.expiry.unavailableFromJst));
}

function compareById(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function movementIdentity(movement: Movement): string | null {
  if (!nonBlank(movement.id) || !nonBlank(movement.evidenceRef) || !positiveUnits(movement.sequence)
    || !isCivilDate(movement.effectiveDateJst)) return null;
  const base = [movement.id, movement.evidenceRef, movement.sequence, movement.effectiveDateJst, movement.kind] as const;
  if (movement.kind === 'cancel_usage') {
    return nonBlank(movement.usageId) && nonBlank(movement.expectedApprovalRevision)
      ? JSON.stringify([...base, movement.usageId, movement.expectedApprovalRevision]) : null;
  }
  if (movement.kind !== 'approved_usage' || !nonBlank(movement.applicationId) || !nonBlank(movement.approvalRevision)
    || !Array.isArray(movement.allocations) || !movement.allocations.length) return null;
  const grants = new Set<string>();
  for (const allocation of movement.allocations) {
    if (!allocation || !nonBlank(allocation.grantId) || !positiveUnits(allocation.units) || grants.has(allocation.grantId)) return null;
    grants.add(allocation.grantId);
  }
  const quantities = [...movement.allocations].sort((a, b) => compareById(a.grantId, b.grantId)).map(a => [a.grantId, a.units]);
  return JSON.stringify([...base, movement.applicationId, movement.approvalRevision, quantities]);
}

function expiresBy(grant: Grant, date: string): boolean {
  return grant.expiry.kind === 'expires' && grant.expiry.unavailableFromJst <= date;
}

export function calculateLeaveBalanceAt(instantMs: number, expected: LeaveScope, snapshot: LeaveSnapshot): LeaveBalance {
  return replayPeriod(instantMs, expected, snapshot, new Map());
}

function replayPeriod(instantMs: number, expected: LeaveScope, snapshot: LeaveSnapshot, lots: Lots): LeaveBalance {
  const date = dateInJst(instantMs);
  if (date === null) return { status: 'held', reason: 'invalid_instant', asOfDateJst: null };
  const hold = (reason: HoldReason): LeaveBalance => ({ status: 'held', reason, asOfDateJst: date });
  if (!expected || !snapshot?.scope || !scopeMatches(expected, snapshot.scope)) return hold('stale_scope');
  const { coverage } = snapshot;
  if (coverage?.state !== 'complete' || !isCivilDate(coverage.fromJst) || !isCivilDate(coverage.throughJst)
    || date < coverage.fromJst || date > coverage.throughJst
    || !Array.isArray(snapshot.grants) || !Array.isArray(snapshot.movements)) return hold('incomplete_ledger');

  if (expected.previousLedgerRevision !== undefined || snapshot.carryover !== undefined) {
    const reason = restoreOpeningLots(expected, snapshot, coverage.fromJst, lots);
    if (reason) return hold(reason);
  }
  const opening = snapshot.carryover && {
    ledgerRevision: snapshot.carryover.previous.scope.ledgerRevision,
    evidenceRef: snapshot.carryover.evidenceRef,
    units: snapshot.carryover.approvedLots.reduce((total, lot) => total + lot.units, 0),
  };
  for (const grant of snapshot.grants) {
    if (!grant || !validGrant(grant)) return hold('invalid_grant');
    // A gross grant cannot establish an opening balance if the potentially consuming period
    // before the coverage window is missing. Canonical opening lots are not accepted here.
    if (grant.availableFromJst < coverage.fromJst) return hold('incomplete_ledger');
    if (lots.has(grant.id)) return hold('conflicting_evidence');
    lots.set(grant.id, { grant, remaining: grant.units });
  }

  const identities = new Map<string, string>();
  const orderKeys = new Set<number>();
  const movements: Movement[] = [];
  for (const movement of snapshot.movements) {
    const identity = movement ? movementIdentity(movement) : null;
    if (identity === null) return hold('invalid_movement');
    const previous = identities.get(movement.id);
    if (previous === identity) continue; // Success replay is idempotent without removing prior history.
    if (previous !== undefined || orderKeys.has(movement.sequence)) return hold('conflicting_evidence');
    identities.set(movement.id, identity);
    orderKeys.add(movement.sequence);
    if (movement.effectiveDateJst <= date) movements.push(movement);
  }
  movements.sort((a, b) => compareById(a.effectiveDateJst, b.effectiveDateJst) || a.sequence - b.sequence);

  const activeApplication = new Map<string, string>();
  const appliedUsages = new Map<string, Extract<Movement, { kind: 'approved_usage' }>>();
  const approvalRevisions = new Map<string, Set<string>>();
  for (const movement of movements) {
    if (movement.kind === 'approved_usage') {
      const seenRevisions = approvalRevisions.get(movement.applicationId) ?? new Set<string>();
      if (activeApplication.has(movement.applicationId) || seenRevisions.has(movement.approvalRevision)) {
        return hold('conflicting_evidence');
      }
      for (const allocation of movement.allocations) {
        const lot = lots.get(allocation.grantId);
        if (!lot || lot.grant.availableFromJst > movement.effectiveDateJst || expiresBy(lot.grant, movement.effectiveDateJst)) {
          return hold('grant_not_available');
        }
        if (lot.remaining < allocation.units) return hold('insufficient_balance');
        lot.remaining -= allocation.units;
      }
      seenRevisions.add(movement.approvalRevision);
      approvalRevisions.set(movement.applicationId, seenRevisions);
      activeApplication.set(movement.applicationId, movement.id);
      appliedUsages.set(movement.id, movement);
    } else {
      const usage = appliedUsages.get(movement.usageId);
      if (!usage || usage.approvalRevision !== movement.expectedApprovalRevision
        || activeApplication.get(usage.applicationId) !== usage.id) return hold('invalid_cancellation');
      for (const allocation of usage.allocations) {
        // Cancellation restores the original allocations only. Expired stock stays expired.
        lots.get(allocation.grantId)!.remaining += allocation.units;
      }
      activeApplication.delete(usage.applicationId);
    }
  }

  let available = 0;
  let expired = 0;
  let nextExpiry: { unavailableFromJst: string; remainingUnits: number } | null = null;
  for (const { grant, remaining } of lots.values()) {
    if (grant.availableFromJst > date) continue;
    if (expiresBy(grant, date)) expired += remaining;
    else {
      available += remaining;
      if (remaining > 0 && grant.expiry.kind === 'expires') {
        const { unavailableFromJst } = grant.expiry;
        if (!nextExpiry || unavailableFromJst < nextExpiry.unavailableFromJst) {
          nextExpiry = { unavailableFromJst, remainingUnits: remaining };
        } else if (unavailableFromJst === nextExpiry.unavailableFromJst) {
          nextExpiry.remainingUnits += remaining;
        }
      }
    }
    if (!Number.isSafeInteger(available) || !Number.isSafeInteger(expired)) return hold('unrepresentable_total');
  }
  return {
    status: 'calculated', asOfDateJst: date, policyRevision: expected.policyRevision, ledgerRevision: expected.ledgerRevision,
    unit: expected.unit, availableUnits: available, expiredUnusedUnits: expired, nextExpiry,
    appliedMovementIds: movements.map(movement => movement.id),
    ...(opening ? { opening } : {}),
  };
}

// Only a complete, explicitly authorized transfer of the unexpired closing lots is
// supported. No implicit cap, expiry extension, cross-policy or unit conversion.
function restoreOpeningLots(expected: LeaveScope, snapshot: LeaveSnapshot, opening: string, lots: Lots): HoldReason | null {
  const transfer = snapshot.carryover;
  const priorRevision = expected.previousLedgerRevision;
  if (!priorRevision || !nonBlank(priorRevision) || priorRevision === expected.ledgerRevision
    || !transfer || !nonBlank(transfer.evidenceRef) || !Array.isArray(transfer.approvedLots)) return 'invalid_carryover';
  const previous = transfer.previous;
  const boundary = Date.parse(opening + 'T00:00:00+09:00') - 1;
  if (previous?.coverage?.state !== 'complete' || previous.coverage.throughJst !== dateInJst(boundary)
    || 'carryover' in previous) return 'incomplete_ledger';

  const closed: Lots = new Map();
  const result = replayPeriod(boundary, { ...expected, ledgerRevision: priorRevision, previousLedgerRevision: undefined },
    previous, closed);
  if (result.status === 'held') return result.reason;
  if (previous.grants.some(grant => grant.availableFromJst >= opening)
    || previous.movements.some(move => move.effectiveDateJst >= opening)
    || snapshot.movements.some(move => !move || move.effectiveDateJst < opening)) return 'invalid_carryover';

  // Prior cancellations and approvals stay in the closed period. A corrected close
  // requires a new pinned revision, never a second credit or debit in the new one.
  const priorIds = new Set(previous.movements.map(move => move.id));
  const applications = new Set(previous.movements.flatMap(move => move.kind === 'approved_usage' ? [move.applicationId] : []));
  if (snapshot.grants.some(grant => grant && closed.has(grant.id))
    || snapshot.movements.some(move => priorIds.has(move.id)
      || (move.kind === 'approved_usage' && applications.has(move.applicationId)))) return 'conflicting_evidence';

  for (const allocation of transfer.approvedLots) {
    const lot = allocation && closed.get(allocation.grantId);
    if (!lot || !positiveUnits(allocation.units) || allocation.units !== lot.remaining
      || expiresBy(lot.grant, opening) || lots.has(allocation.grantId)) return 'invalid_carryover';
    lots.set(allocation.grantId, lot);
  }
  for (const [id, lot] of closed) {
    if (lot.remaining > 0 && !expiresBy(lot.grant, opening) && !lots.has(id)) return 'invalid_carryover';
  }
  return null;
}
