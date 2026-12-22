import 'server-only';

import { evaluateAttendanceAccess, type ResolvedAttendanceAccess } from '../access/accessPolicy';
import { calculateHourlyBaseTrial, type HourlyBaseTrialInput } from './hourlyBaseTrial';

type Scope = HourlyBaseTrialInput['scope'];

/** Server-only selection. actorKey must come from authentication, not from the browser. */
export type PayrollTrialSelection = Readonly<{ actorKey: string; scope: Scope }>;

type SourcePins = Readonly<{
  finalizedSnapshot: string;
  actual: string;
  baselineRate: string;
  proposalRate: string;
  schedule: string | null;
}>;

type DedicatedTrialAccess = Pick<ResolvedAttendanceAccess, 'mode' | 'modeVersion' | 'resultVersion' | 'actor' | 'target'> &
  Readonly<{ selection: PayrollTrialSelection; grantVersion: number; pins: SourcePins }>;

type FinalizedTrialInput = Readonly<{
  state: 'finalized_attendance';
  snapshotRevision: string;
  resultVersion: number;
  input: HourlyBaseTrialInput;
}>;

/**
 * Server adapters must use the authenticated request and #285's authoritative
 * current mode, scoped trial grant and source versions. Never map legacy roles,
 * self attendance or aggregate permission to a staff-level trial grant.
 * The snapshot reader is scoped/RLS checked independently; it must supply a
 * finalized attendance snapshot and versioned rate/remaining-shift evidence.
 */
export type PayrollTrialAdapters = Readonly<{
  resolveCurrentTrialAccess: (selection: PayrollTrialSelection) => Promise<DedicatedTrialAccess | null>;
  readFinalizedTrialInput: (selection: PayrollTrialSelection, snapshotRevision: string) => Promise<FinalizedTrialInput | null>;
}>;

type AmountView = Readonly<{
  paidSeconds: number;
  baseline: string;
  proposed: string;
  difference: string;
}>;

export type PayrollTrialView =
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'held'; reason?: 'missing-finalized' | 'missing-authoritative-sources' }>
  | Readonly<{
      state: 'trial';
      month: string;
      asOfEpochSecond: number;
      differenceReason: 'hourly_rate_change' | 'hourly_rate_unchanged';
      actual: AmountView;
      forecast: null | Readonly<{ remainder: AmountView; combined: AmountView }>;
    }>;

const unavailable = { state: 'unavailable' } as const;
const held = { state: 'held' } as const;

function isReference(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function sameScope(left: Scope | undefined, right: Scope): boolean {
  return !!left && left.workspaceId === right.workspaceId && left.officeId === right.officeId &&
    left.workerId === right.workerId && left.jstMonth === right.jstMonth;
}

function sameSelection(left: PayrollTrialSelection | undefined, right: PayrollTrialSelection): boolean {
  return !!left && left.actorKey === right.actorKey && sameScope(left.scope, right.scope);
}

function validPins(pins: SourcePins | undefined): pins is SourcePins {
  return !!pins && [pins.finalizedSnapshot, pins.actual, pins.baselineRate, pins.proposalRate].every(isReference) &&
    (pins.schedule === null || isReference(pins.schedule));
}

function samePins(left: SourcePins, right: SourcePins): boolean {
  return left.finalizedSnapshot === right.finalizedSnapshot && left.actual === right.actual &&
    left.baselineRate === right.baselineRate && left.proposalRate === right.proposalRate && left.schedule === right.schedule;
}

function pinAccess(facts: DedicatedTrialAccess | null, expected: PayrollTrialSelection) {
  if (!facts || !sameSelection(facts.selection, expected) || !validPins(facts.pins) ||
      !Number.isSafeInteger(facts.grantVersion) || facts.grantVersion < 0) return null;
  const decision = evaluateAttendanceAccess({ ...facts, channel: 'web', capability: 'simulate', stage: { phase: 'admit' } });
  if (decision.sharedGate !== 'passes' || decision.projection !== 'existing-scope') return null;
  return {
    mode: facts.mode, modeVersion: facts.modeVersion, resultVersion: facts.resultVersion,
    grantVersion: facts.grantVersion, pins: { ...facts.pins },
  };
}

function isStillPermitted(
  initial: NonNullable<ReturnType<typeof pinAccess>>,
  latest: DedicatedTrialAccess | null,
  selection: PayrollTrialSelection,
): boolean {
  if (!latest || !sameSelection(latest.selection, selection) || !validPins(latest.pins) ||
      latest.mode !== initial.mode || latest.grantVersion !== initial.grantVersion || !samePins(initial.pins, latest.pins)) return false;
  const gate = evaluateAttendanceAccess({
    ...latest, channel: 'web', capability: 'simulate',
    stage: { phase: 'execute', expectedModeVersion: initial.modeVersion, expectedResultVersion: initial.resultVersion },
  });
  return gate.sharedGate === 'passes' && gate.projection === 'existing-scope';
}

function amount(value: {
  paidSeconds: number;
  baselineNumeratorYenSeconds: bigint;
  proposedNumeratorYenSeconds: bigint;
  differenceNumeratorYenSeconds: bigint;
}): AmountView {
  return {
    paidSeconds: value.paidSeconds,
    baseline: value.baselineNumeratorYenSeconds.toString(),
    proposed: value.proposedNumeratorYenSeconds.toString(),
    difference: value.differenceNumeratorYenSeconds.toString(),
  };
}

/** Server entry for the admin Web workspace. Without a server-side adapter it is always OFF. */
export async function loadPayrollTrialPreview(
  selection: PayrollTrialSelection,
  adapters?: PayrollTrialAdapters,
): Promise<PayrollTrialView> {
  if (!adapters) return unavailable;
  try {
    const { actorKey, scope } = selection;
    if (!scope || ![actorKey, scope.workspaceId, scope.officeId, scope.workerId].every(isReference) ||
        !/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/.test(scope.jstMonth)) return unavailable;

    const request = Object.freeze({ actorKey, scope: Object.freeze({
      workspaceId: scope.workspaceId, officeId: scope.officeId, workerId: scope.workerId, jstMonth: scope.jstMonth,
    }) });
    const admission = pinAccess(await adapters.resolveCurrentTrialAccess(request), request);
    if (!admission) return unavailable;
    const snapshot = await adapters.readFinalizedTrialInput(request, admission.pins.finalizedSnapshot);
    // Recheck independently even if the read produced no result. Do not disclose
    // "held" or any projection after permission is lost during a slow read.
    if (!isStillPermitted(admission, await adapters.resolveCurrentTrialAccess(request), request)) return unavailable;

    const input = snapshot?.input;
    if (snapshot?.state !== 'finalized_attendance' || snapshot.snapshotRevision !== admission.pins.finalizedSnapshot ||
        snapshot.resultVersion !== admission.resultVersion || !input || !sameScope(input.scope, request.scope) ||
        input.confirmedActual?.revision !== admission.pins.actual || input.baseline?.revision !== admission.pins.baselineRate ||
        input.proposal?.revision !== admission.pins.proposalRate ||
        (input.scheduledRemainder?.revision ?? null) !== admission.pins.schedule) return held;

    const result = calculateHourlyBaseTrial(input, 'synthetic_trial');
    if (result.status !== 'trial_only') return held;
    return {
      state: 'trial', month: request.scope.jstMonth, differenceReason: result.differenceReason,
      asOfEpochSecond: result.asOfEpochSecond, actual: amount(result.actual),
      forecast: result.projection.status === 'estimated'
        ? { remainder: amount(result.projection.remainder), combined: amount(result.projection.combined) }
        : null,
    };
  } catch {
    return unavailable;
  }
}
