/** Isolated, read-only hourly base-pay comparison. Not gross pay, a legal check, or a payout. */
type MonthlyScope = Readonly<{
  workspaceId: string;
  officeId: string;
  workerId: string;
  jstMonth: string;
}>;

type ScopedEvidence = Readonly<{
  scope: MonthlyScope;
  revision: string;
}>;

/**
 * Inputs must come from a trusted, already-authorized adapter. This module checks
 * consistency of the supplied evidence, not authorization, authenticity, or policy
 * applicability. Cutoffs are UTC epoch seconds representing instants within a JST month.
 */
export type HourlyBaseTrialInput = Readonly<{
  scope: MonthlyScope;
  confirmedActual: ScopedEvidence & Readonly<{
    kind: 'confirmed_actual';
    coverage: 'complete' | 'incomplete';
    paidSeconds: number;
    asOfEpochSecond: number;
  }>;
  baseline: ScopedEvidence & Readonly<{ hourlyYen: number }>;
  proposal: ScopedEvidence & Readonly<{ hourlyYen: number }>;
  scheduledRemainder?: ScopedEvidence & Readonly<{
    kind: 'scheduled_remainder';
    coverage: 'complete' | 'incomplete';
    paidSeconds: number;
    startsAtEpochSecond: number;
    actualRevision: string;
  }>;
}>;

/** Exact yen = numeratorYenSeconds / 3600. No intermediate or output rounding. */
type RateImpact = Readonly<{
  paidSeconds: number;
  baselineNumeratorYenSeconds: bigint;
  proposedNumeratorYenSeconds: bigint;
  differenceNumeratorYenSeconds: bigint;
}>;

type Projection =
  | Readonly<{ status: 'unavailable'; reason: 'missing_remainder' | 'unusable_remainder' }>
  | Readonly<{ status: 'estimated'; scheduleRevision: string; remainder: RateImpact; combined: RateImpact }>;

type HourlyBaseTrialResult =
  | Readonly<{ status: 'disabled' }>
  | Readonly<{
      status: 'held';
      reason: 'invalid_scope' | 'unusable_confirmed_actual' | 'unusable_rate_comparison';
    }>
  | Readonly<{
      status: 'trial_only';
      scope: MonthlyScope;
      versions: Readonly<{ actual: string; baselineRate: string; proposedRate: string }>;
      asOfEpochSecond: number;
      differenceReason: 'hourly_rate_change' | 'hourly_rate_unchanged';
      exactAmountDenominatorSeconds: 3600;
      actual: RateImpact;
      projection: Projection;
      grossPayChecks: 'not_evaluated';
    }>;

const SECONDS_PER_HOUR = 3600;
const JST_OFFSET_SECONDS = 9 * SECONDS_PER_HOUR;

function usableRef(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.trim() === value;
}

function isSameScope(scope: MonthlyScope, evidence: ScopedEvidence): boolean {
  const candidate = evidence.scope;
  return candidate.workspaceId === scope.workspaceId &&
    candidate.officeId === scope.officeId &&
    candidate.workerId === scope.workerId &&
    candidate.jstMonth === scope.jstMonth;
}

function monthBounds(month: string): { start: number; end: number } | undefined {
  if (!/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(month)) return undefined;
  const [year, monthNumber] = month.split('-').map(Number);
  const start = Date.UTC(year, monthNumber - 1, 1) / 1000 - JST_OFFSET_SECONDS;
  const end = Date.UTC(year, monthNumber, 1) / 1000 - JST_OFFSET_SECONDS;
  return { start, end };
}

function usableQuantity(amount: number, max = Number.MAX_SAFE_INTEGER): boolean {
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= max;
}

function impact(paidSeconds: number, baseline: number, proposal: number): RateImpact {
  const baselineNumeratorYenSeconds = BigInt(paidSeconds) * BigInt(baseline);
  const proposedNumeratorYenSeconds = BigInt(paidSeconds) * BigInt(proposal);
  return {
    paidSeconds,
    baselineNumeratorYenSeconds,
    proposedNumeratorYenSeconds,
    differenceNumeratorYenSeconds: proposedNumeratorYenSeconds - baselineNumeratorYenSeconds,
  };
}

/**
 * The mode is a local availability switch, not a permission token. Only synthetic
 * assertions are exercised here; no Web/MCP exposure, persistence, or policy mutation.
 */
export function calculateHourlyBaseTrial(
  input?: HourlyBaseTrialInput,
  mode: 'off' | 'synthetic_trial' = 'off',
): HourlyBaseTrialResult {
  if (mode !== 'synthetic_trial') return { status: 'disabled' };
  if (!input) return { status: 'held', reason: 'invalid_scope' };
  const { scope, confirmedActual, baseline, proposal, scheduledRemainder } = input;
  const bounds = monthBounds(scope.jstMonth);
  if (!bounds || ![scope.workspaceId, scope.officeId, scope.workerId].every(usableRef)) {
    return { status: 'held', reason: 'invalid_scope' };
  }
  const asOf = confirmedActual.asOfEpochSecond;
  if (
    confirmedActual.kind !== 'confirmed_actual' || confirmedActual.coverage !== 'complete' ||
    !usableRef(confirmedActual.revision) || !isSameScope(scope, confirmedActual) ||
    !Number.isSafeInteger(asOf) || asOf < bounds.start || asOf > bounds.end ||
    !usableQuantity(confirmedActual.paidSeconds, asOf - bounds.start)
  ) {
    return { status: 'held', reason: 'unusable_confirmed_actual' };
  }
  if (
    ![baseline, proposal].every((rate) => (
      usableRef(rate.revision) && isSameScope(scope, rate) && usableQuantity(rate.hourlyYen)
    )) || (baseline.revision === proposal.revision && baseline.hourlyYen !== proposal.hourlyYen)
  ) {
    return { status: 'held', reason: 'unusable_rate_comparison' };
  }

  const actual = impact(confirmedActual.paidSeconds, baseline.hourlyYen, proposal.hourlyYen);
  let projection: Projection = { status: 'unavailable', reason: 'missing_remainder' };
  if (scheduledRemainder) {
    projection = (
      scheduledRemainder.kind === 'scheduled_remainder' && scheduledRemainder.coverage === 'complete' &&
      isSameScope(scope, scheduledRemainder) && usableRef(scheduledRemainder.revision) &&
      scheduledRemainder.actualRevision === confirmedActual.revision &&
      scheduledRemainder.startsAtEpochSecond === asOf &&
      usableQuantity(scheduledRemainder.paidSeconds, bounds.end - asOf)
    ) ? {
      status: 'estimated',
      scheduleRevision: scheduledRemainder.revision,
      remainder: impact(scheduledRemainder.paidSeconds, baseline.hourlyYen, proposal.hourlyYen),
      combined: impact(
        confirmedActual.paidSeconds + scheduledRemainder.paidSeconds,
        baseline.hourlyYen,
        proposal.hourlyYen,
      ),
    } : { status: 'unavailable', reason: 'unusable_remainder' };
  }

  return {
    status: 'trial_only',
    scope: {
      workspaceId: scope.workspaceId, officeId: scope.officeId, workerId: scope.workerId,
      jstMonth: scope.jstMonth,
    },
    versions: {
      actual: confirmedActual.revision, baselineRate: baseline.revision, proposedRate: proposal.revision,
    },
    asOfEpochSecond: asOf,
    differenceReason: baseline.hourlyYen === proposal.hourlyYen ? 'hourly_rate_unchanged' : 'hourly_rate_change',
    exactAmountDenominatorSeconds: SECONDS_PER_HOUR,
    actual,
    projection,
    grossPayChecks: 'not_evaluated',
  };
}
