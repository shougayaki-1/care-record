import 'server-only';

import { z } from 'zod';
import { getAuthedUser } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import {
  sameCanonicalIdentity, validateCanonicalIdentityReceipt, type CanonicalIdentityReceipt,
} from '../identity-canonical/model';
import {
  evaluateAttendancePrivilegeUse, type AttendancePrivilegeReceipt, type AttendancePrivilegeUseInput,
} from '../privileged-delegation/privilegeUse';
import {
  containsPrivilegePeriod, isPrivilegeJstDate, isPrivilegeScope, privilegeId, privilegeVersion,
  samePrivilegeCanonicalPin, samePrivilegeScope, snapshotPrivilegeScope,
  type AttendancePrivilegeScope,
} from '../privileged-delegation/privilegeScope';

type WorkerScope = Extract<AttendancePrivilegeScope, { kind: 'worker' }>;
export type FixedPayrollTrialKind = 'allocation' | 'base-pay' | 'premium';
export type FixedPayrollTrialSelection = Readonly<{ scope: WorkerScope; scenarioId: string }>;
type AuthorizedSelection = FixedPayrollTrialSelection & Readonly<{ trialKind: FixedPayrollTrialKind }>;
type BrowserSession = Readonly<{ id: string; sessionId: string }>;
type CurrentUseFacts = Omit<AttendancePrivilegeUseInput, 'phase' | 'operation' | 'channel' | 'origin'
  | 'runtimePermitted' | 'nowJstDate' | 'nowEpochSeconds'>;
type ScenarioPin = Readonly<{ scenarioId: string; scenarioVersion: number; approvalVersion: number; trialKind: FixedPayrollTrialKind }>;
type CurrentAuthority = Readonly<{
  /** Provider independently attests the same active interactive session; no OAuth/MCP or legacy role. */
  browserSession: BrowserSession;
  interactiveBrowser: true;
  /** Bound to #509's canonical subject, not the reviewer and not an input from the UI. */
  subjectAccountActorId: string;
  subjectIdentity: unknown;
  /** Each target authoritativePeriod must be sourced independently, including eligibility/incident coverage. */
  calculation: CurrentUseFacts;
  disclosure: CurrentUseFacts;
  scenario: ScenarioPin;
}>;
export type FixedPayrollTrialReaders = Readonly<{
  /** Read authoritative facts together in one observation, not cached application receipts. */
  readCurrentAuthority: (selection: AuthorizedSelection, session: BrowserSession) => Promise<CurrentAuthority | null>;
  /** Independently issued exact scope/pins and immutable data; never echo selection/version arguments into proof. */
  readFixedAssumption: (
    selection: AuthorizedSelection, pin: ScenarioPin, session: BrowserSession,
  ) => Promise<unknown>;
}>;

type DecisionPair = Readonly<{ calculation: AttendancePrivilegeReceipt; disclosure: AttendancePrivilegeReceipt }>;
type Observation = Readonly<{ identity: CanonicalIdentityReceipt; pin: ScenarioPin; session: BrowserSession;
  mode: 'comparison' | 'formal'; decisions: DecisionPair }>;
type TrialResult = Readonly<{ state: 'held' | 'trial' }>;
const unavailable = { state: 'unavailable' } as const;

// The domain wrapper validates the exact payload before interpreting values.
const id = z.string().refine(privilegeId);
const date = z.string().refine(isPrivilegeJstDate);
const workerEvidence = z.strictObject({
  kind: z.literal('worker'), organizationId: id, employerId: id, officeId: id, groupId: id.nullable(),
  staffId: id, personId: id, employmentContractId: id, payrollContractId: id, assignmentId: id,
  period: z.strictObject({ from: date, until: date }).refine(period => period.from < period.until),
});
const approvedAssumption = z.strictObject({
  kind: z.literal('approved-fixed-synthetic-payroll'),
  trialKind: z.enum(['allocation', 'base-pay', 'premium']),
  scenarioId: id,
  scope: workerEvidence,
  scenarioVersion: z.number().refine(privilegeVersion),
  approvalVersion: z.number().refine(privilegeVersion),
  adjustableParameters: z.literal(false),
  usesActualWagesOrHours: z.literal(false),
  values: z.unknown(),
});

const tokyo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', calendar: 'gregory',
  numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' });
function currentClock() {
  const now = new Date(), parts = tokyo.formatToParts(now);
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return { nowJstDate: `${part('year')}-${part('month')}-${part('day')}`, nowEpochSeconds: Math.floor(now.getTime() / 1_000) };
}

function sameScenario(left: ScenarioPin, right: ScenarioPin) {
  return left.trialKind === right.trialKind && left.scenarioId === right.scenarioId && left.scenarioVersion === right.scenarioVersion
    && left.approvalVersion === right.approvalVersion;
}

function unchangedSession(left: BrowserSession, right: BrowserSession) {
  return left.id === right.id && left.sessionId === right.sessionId;
}

function sameWorkerFacts(calculation: AttendancePrivilegeReceipt, disclosure: AttendancePrivilegeReceipt) {
  const sourceBasis = disclosure.simulationBasis;
  return samePrivilegeScope(calculation.scope, disclosure.scope) && calculation.actorId === disclosure.actorId
    && calculation.actorPersonId === disclosure.actorPersonId && calculation.actorIdentityVersion === disclosure.actorIdentityVersion
    && calculation.authorizationDate === disclosure.authorizationDate
    && calculation.targetIdentityVersion === disclosure.targetIdentityVersion && calculation.relation === disclosure.relation
    && samePrivilegeCanonicalPin(calculation.targetCanonical, disclosure.targetCanonical)
    && samePrivilegeCanonicalPin(calculation.actorCanonical, disclosure.actorCanonical)
    && calculation.projection === disclosure.projection
    && calculation.modeVersion === disclosure.modeVersion && calculation.resultVersion === disclosure.resultVersion
    && calculation.grantId !== disclosure.grantId && calculation.grantId === disclosure.simulationGrantId
    && calculation.grantVersion === disclosure.simulationGrantVersion && !!sourceBasis
    && calculation.basis.kind === sourceBasis.kind && calculation.basis.designationVersion === sourceBasis.designationVersion
    && calculation.basis.delegationVersion === sourceBasis.delegationVersion && calculation.basis.ratificationVersion === sourceBasis.ratificationVersion;
}

async function observe(selection: AuthorizedSelection, readers: FixedPayrollTrialReaders, previous?: Observation)
  : Promise<Observation | null> {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const verified = await getAuthedUser();
  if (!isAttendanceV2RuntimePermitted() || !privilegeId(verified.id) || !verified.sessionId || verified.sessionId.trim() !== verified.sessionId) return null;
  const session = Object.freeze({ id: verified.id, sessionId: verified.sessionId });
  if (previous && !unchangedSession(previous.session, session)) return null;

  const fetched = await readers.readCurrentAuthority(selection, session);
  if (!isAttendanceV2RuntimePermitted() || !fetched) return null;
  const current = structuredClone(fetched);
  if (current.interactiveBrowser !== true || !current.browserSession
    || !unchangedSession(current.browserSession, session) || !privilegeId(current.subjectAccountActorId)
    || !current.calculation || !current.disclosure || !current.scenario || current.scenario.scenarioId !== selection.scenarioId
    || current.scenario.trialKind !== selection.trialKind
    || !privilegeVersion(current.scenario.scenarioVersion) || !privilegeVersion(current.scenario.approvalVersion)
    || (previous && !sameScenario(previous.pin, current.scenario))) return null;

  const { scope } = selection;
  if (!scope.payrollContractId) return null;
  const clock = currentClock();
  const identity = validateCanonicalIdentityReceipt(current.subjectIdentity, {
    organizationId: scope.organizationId, employerId: scope.employerId, staffId: scope.staffId,
    assignmentId: scope.assignmentId, employmentContractId: scope.employmentContractId,
    payrollContractId: scope.payrollContractId, date: scope.period.from,
  }, current.subjectAccountActorId, clock.nowJstDate);
  if (identity.status !== 'available' || identity.receipt.personId !== scope.personId
    || (previous && !sameCanonicalIdentity(previous.identity, identity.receipt))) return null;
  // A canonical point read alone is insufficient. Check the intervals and
  // independently attested complete privilege target for the entire period.
  if ([identity.receipt.employer, identity.receipt.staff, identity.receipt.employment, identity.receipt.payroll,
    identity.receipt.assignment].some(stamp => stamp.from > scope.period.from || (stamp.until !== null && stamp.until < scope.period.until))) return null;
  const { receipt } = identity;
  const latestAt = clock.nowEpochSeconds * 1_000 + 999;
  if ([receipt.employer, receipt.staff, receipt.employment, receipt.payroll, receipt.assignment, receipt.account]
    .some(stamp => Date.parse(stamp.approvedAt) > latestAt)) return null;
  for (const facts of [current.calculation, current.disclosure]) {
    if (facts.actor?.actorId !== session.id || !facts.target?.scope || !facts.target.authoritativePeriod
      || !samePrivilegeScope(facts.target.scope, scope) || !containsPrivilegePeriod(facts.target.authoritativePeriod, scope.period)
      || (facts.mode !== 'comparison' && facts.mode !== 'formal')) return null;
    // Even if each independent authority is valid alone, do not join it to a different #509 generation.
    const canonical = facts.target.canonical;
    if (!canonical || canonical.employer !== receipt.employer.version || canonical.staff !== receipt.staff.version
      || canonical.employment !== receipt.employment.version || canonical.payroll !== receipt.payroll.version
      || canonical.assignment !== receipt.assignment.version || canonical.incident !== receipt.incidentVersion) return null;
  }
  if (current.calculation.mode !== current.disclosure.mode
    || (current.calculation.mode !== 'comparison' && current.calculation.mode !== 'formal')
    || (previous && current.calculation.mode !== previous.mode)
    || current.disclosure.simulation?.internalGrantId !== current.calculation.grant?.id) return null;

  const phase = previous ? 'execute' : 'admit';
  const common = { ...clock, phase, channel: 'web', origin: 'direct-human', runtimePermitted: true } as const;
  const calculate = evaluateAttendancePrivilegeUse({
    ...current.calculation, ...common, operation: 'payroll-simulate',
  }, previous?.decisions.calculation);
  const disclose = evaluateAttendancePrivilegeUse({
    ...current.disclosure, ...common, operation: 'payroll-view-simulation',
  }, previous?.decisions.disclosure);
  if (calculate.status !== 'allowed' || disclose.status !== 'allowed'
    || calculate.receipt.boundary !== 'internal-calculation' || disclose.receipt.boundary !== 'employee-view'
    || !sameWorkerFacts(calculate.receipt, disclose.receipt)) return null;

  const { scenarioId, scenarioVersion, approvalVersion, trialKind } = current.scenario;
  return { identity: identity.receipt, pin: Object.freeze({ scenarioId, scenarioVersion, approvalVersion, trialKind }),
    session, mode: current.calculation.mode, decisions: { calculation: calculate.receipt, disclosure: disclose.receipt } };
}

/** Only called by an allowlisted, server-only domain wrapper with a pure trial evaluator.
 * Never accepts a client callback, adjustable inputs, transfer/upload or a formal result.
 */
export async function runAuthorizedFixedPayrollTrial<Result extends TrialResult>(
  input: FixedPayrollTrialSelection, trialKind: FixedPayrollTrialKind,
  evaluateFictionalValues: (values: unknown) => Result | null,
  readers?: FixedPayrollTrialReaders,
): Promise<Result | typeof unavailable> {
  if (!readers || !isAttendanceV2RuntimePermitted()) return unavailable;
  try {
    if (!input || !privilegeId(input.scenarioId) || !isPrivilegeScope(input.scope) || input.scope.kind !== 'worker') return unavailable;
    const copied = snapshotPrivilegeScope(input.scope);
    if (copied.kind !== 'worker' || !copied.payrollContractId) return unavailable;
    const scope = Object.freeze({ ...copied, period: Object.freeze(copied.period) });
    const selection = Object.freeze({ scope, scenarioId: input.scenarioId, trialKind });
    const before = await observe(selection, readers);
    if (!before || !isAttendanceV2RuntimePermitted()) return unavailable;
    const source = await readers.readFixedAssumption(selection, before.pin, before.session);
    if (!isAttendanceV2RuntimePermitted()) return unavailable;
    const scenario = approvedAssumption.safeParse(source);
    if (!scenario.success || !sameScenario(scenario.data, before.pin) || !samePrivilegeScope(scenario.data.scope, selection.scope)) return unavailable;
    if (!await observe(selection, readers, before) || !isAttendanceV2RuntimePermitted()) return unavailable;

    const result = evaluateFictionalValues(scenario.data.values);
    if (!await observe(selection, readers, before) || !isAttendanceV2RuntimePermitted()) return unavailable;
    return result ?? unavailable;
  } catch {
    return unavailable;
  }
}
