import 'server-only';

import { checkAttendanceReadAccess, type AttendanceReadSelection, type ResolveAttendanceReadEvidence } from '../access/readAccess';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import {
  compareVariablePeriodTail, fullJstMonthDays, type PreclassifiedVariableWork, type VariablePeriodSpan,
} from './compareVariablePeriodTail';

type Scope = Readonly<{ tenantId: string; organizationId: string; employerId: string; staffId: string }>;
export type VariablePeriodComparisonSelection = Readonly<{
  access: AttendanceReadSelection;
  scope: Scope;
  period: VariablePeriodSpan;
}>;
type ReadEvidence = NonNullable<Awaited<ReturnType<ResolveAttendanceReadEvidence>>>;

const pinKeys = ['actualRevision', 'approvalRevision', 'designatedScheduleRevision', 'calendarRevision',
  'ruleRevision', 'boundaryWeekRevisions', 'classificationRevision'] as const;
type VersionPins = Readonly<Record<(typeof pinKeys)[number], string>>;

type PeriodBasis =
  | Readonly<{ state: 'unconfirmed' }>
  | Readonly<{ state: 'one-month-variable-comparison'; weeklyLimitSeconds: number; versionPins: VersionPins }>;
export type VariablePeriodComparisonAuthority = Readonly<{
  selection: VariablePeriodComparisonSelection;
  access: ReadEvidence;
  // Independently issued for this exact use; must never repeat after revocation.
  grantVersion: number;
  basis: PeriodBasis;
}>;
export type VariablePeriodComparisonEvidence = Readonly<{
  selection: VariablePeriodComparisonSelection;
  // Trusted readers must certify the complete e.g. overlapping boundary weeks,
  // employer scope and already-exclusive D/U classification; no guessed inputs.
  status: 'approved-preclassification-complete' | 'unconfirmed';
  versionPins: VersionPins;
  intervals: readonly PreclassifiedVariableWork[];
}>;
export type VariablePeriodComparisonPorts = Readonly<{
  readCurrent: (selection: VariablePeriodComparisonSelection) => Promise<VariablePeriodComparisonAuthority | null>;
  readEvidence: (selection: VariablePeriodComparisonSelection) => Promise<VariablePeriodComparisonEvidence | null>;
}>;

type Calculation = ReturnType<typeof compareVariablePeriodTail>;
type Result =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'held'; reason: 'basis-unconfirmed' | 'evidence-unconfirmed' | 'stale-evidence' | 'invalid-evidence' }>
  | Readonly<{ status: 'comparison-only'; comparison: Extract<Calculation, { status: 'comparison-only' }>;
    formalUse: 'not-evaluated' }>;
const unavailable = { status: 'unavailable' } as const;
const held = (reason: Extract<Result, { status: 'held' }>['reason']): Result => ({ status: 'held', reason });

const subjectKeys = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;
const accessKeys = ['actorKey', 'scopeKey', 'channel', 'capability', 'projection'] as const;
const MAX_INPUT_ROWS = 4096;
function key(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v;
}
function hasWindow(p: VariablePeriodSpan | undefined): p is VariablePeriodSpan {
  return !!p && Number.isSafeInteger(p.startSecond) && Number.isSafeInteger(p.endSecond)
    && p.startSecond < p.endSecond && p.endSecond - p.startSecond <= 31 * 86_400;
}
function isSelected(value: VariablePeriodComparisonSelection) {
  return value?.access?.channel === 'web' && value.access.capability === 'view-detail'
    && value.access.projection === 'comparison' && key(value.access.actorKey) && key(value.access.scopeKey)
    && !!value.scope && subjectKeys.every(field => key(value.scope[field]))
    && hasWindow(value.period) && fullJstMonthDays(value.period) !== null;
}
function sameSelection(a: VariablePeriodComparisonSelection, b: VariablePeriodComparisonSelection) {
  return !!b?.access && !!b.scope && hasWindow(b.period) && a.period.startSecond === b.period.startSecond
    && a.period.endSecond === b.period.endSecond && subjectKeys.every(field => a.scope[field] === b.scope[field])
    && accessKeys.every(field => a.access[field] === b.access[field]);
}
function samePins(a: VersionPins, b: VersionPins) {
  return !!a && !!b && pinKeys.every(field => key(a[field]) && a[field] === b[field]);
}
function sameBasis(a: PeriodBasis, b: PeriodBasis) {
  return a.state === b.state && (a.state === 'unconfirmed' || (
    b.state === 'one-month-variable-comparison' && a.weeklyLimitSeconds === b.weeklyLimitSeconds
    && samePins(a.versionPins, b.versionPins)
  ));
}

async function authorized(selection: VariablePeriodComparisonSelection, ports: VariablePeriodComparisonPorts) {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const current = await ports.readCurrent(selection);
  if (!isAttendanceV2RuntimePermitted() || !current || !sameSelection(selection, current.selection) || current.access?.mode !== 'comparison'
    || !Number.isSafeInteger(current.grantVersion) || current.grantVersion < 1 || !current.basis
    || (current.basis.state !== 'unconfirmed' && current.basis.state !== 'one-month-variable-comparison')) return null;
  const fact = structuredClone(current);
  const gate = await checkAttendanceReadAccess(selection.access, async () => fact.access);
  return gate.status === 'policy-passes' && gate.projection === 'existing-scope' && isAttendanceV2RuntimePermitted() ? fact : null;
}

/** Private read orchestration for the last variable-period comparison stage.
 * Readers are optional until an independently authorized source exists. Never
 * wire this from ordinary V1, mutable current plans, test fixtures, or #507's
 * sanitized public settings. No route, change of mode, write or approval.
 */
export async function readVariablePeriodComparison(
  input: VariablePeriodComparisonSelection, ports?: VariablePeriodComparisonPorts,
): Promise<Result> {
  if (!ports || !isAttendanceV2RuntimePermitted() || !isSelected(input)) return unavailable;
  try {
    const selection = Object.freeze({
      access: Object.freeze({ ...input.access }),
      scope: Object.freeze({ ...input.scope }),
      period: Object.freeze({ ...input.period }),
    });
    const before = await authorized(selection, ports);
    if (!before) return unavailable;
    const basis = before.basis;
    let result: Result = held('basis-unconfirmed');
    if (basis.state === 'one-month-variable-comparison' && samePins(basis.versionPins, basis.versionPins)) {
      if (!isAttendanceV2RuntimePermitted()) return unavailable;
      const fetched = await ports.readEvidence(selection);
      if (!fetched) result = held('evidence-unconfirmed');
      else {
        const evidence = structuredClone(fetched);
        if (!sameSelection(selection, evidence.selection)) return unavailable;
        if (!samePins(basis.versionPins, evidence.versionPins)) result = held('stale-evidence');
        else if (evidence.status !== 'approved-preclassification-complete') result = held('evidence-unconfirmed');
        else if (!Array.isArray(evidence.intervals) || evidence.intervals.length > MAX_INPUT_ROWS) result = held('invalid-evidence');
        else {
          const comparison = compareVariablePeriodTail({
            window: selection.period, weeklyLimitSeconds: basis.weeklyLimitSeconds, work: evidence.intervals,
          });
          result = comparison.status === 'comparison-only'
            ? { status: 'comparison-only', comparison, formalUse: 'not-evaluated' }
            : held('invalid-evidence');
        }
      }
    }

    // Reauthorize even before returning a business hold reason. Never emit
    // evidence if grants changed/reappeared or the runtime stopped mid-read.
    const after = await authorized(selection, ports);
    if (!after || before.grantVersion !== after.grantVersion
      || before.access.modeVersion !== after.access.modeVersion
      || before.access.resultVersion !== after.access.resultVersion || !isAttendanceV2RuntimePermitted()) return unavailable;
    return sameBasis(basis, after.basis) ? result : held('stale-evidence');
  } catch {
    return unavailable;
  }
}
