import { reviewWarnings } from './reviewWarnings';
import 'server-only';

import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';

import {
  compareAttendanceWindow,
  type AttendanceComparisonAuthority,
  type AttendanceComparisonResult,
  type AttendanceComparisonSelection,
  type AttendanceComparisonSnapshot,
} from './compareAttendanceWindow';

export type ManagerComparisonPageProvider = Readonly<{
  // Resolve the opaque case for the authenticated current actor. Do not derive
  // the employer or staff scope from a browser path, org owner or self grant.
  // A case version is independently issued, never reused on replace/delete.
  resolveCase: (opaqueKey: string) => Promise<CaseBinding | null>;
  // Independently resolve the current case and its detail grant in the same
  // authenticated read. A version requested by the caller is never proof.
  // No provider or permission issuer is installed by this presentation.
  readCaseAuthority: (opaqueKey: string, selection: AttendanceComparisonSelection) =>
    Promise<Readonly<{ binding: CaseBinding; authority: AttendanceComparisonAuthority }> | null>;
  // Observe the case binding with the scoped snapshot; echoing the requested
  // key/version is not evidence. The comparison service also verifies all pins.
  readCaseSnapshot: (opaqueKey: string, selection: AttendanceComparisonSelection) =>
    Promise<Readonly<{ binding: CaseBinding; snapshot: AttendanceComparisonSnapshot }> | null>;
}>;
type CaseBinding = Readonly<{ caseKey: string; selection: AttendanceComparisonSelection; caseVersion: number }>;
const unavailable = { status: 'unavailable' } as const;
type DisplayInterval = Readonly<{ startSecond: number; endSecond: number }>;
type DisplayMeasure = Readonly<{ seconds: number; intervals: readonly DisplayInterval[] }>;
type DisplayLane = DisplayMeasure & Readonly<{
  daily: DisplayMeasure;
  additionalWeekly: DisplayMeasure;
  independentWeekly: DisplayMeasure;
  dailyWeeklyIntersection: DisplayMeasure;
  dailyWeeklyUnion: DisplayMeasure;
}>;
type ReviewInterval = DisplayInterval & Readonly<{
  key: string;
  kind: 'confirmed-work' | 'confirmed-break';
}>;
type ReferenceComparison = Readonly<{
  startedWeek: DisplayLane;
  calendarWeek: DisplayLane;
  v1: Readonly<{ status: 'not-observed' }> | Readonly<{
    status: 'reference-only';
    observation: DisplayMeasure;
    relation: Readonly<{ startedWeek: 'equal' | 'different'; calendarWeek: 'equal' | 'different' }>;
  }>;
}>;
type ComparisonResult = Extract<AttendanceComparisonResult, { status: 'comparison-only' }>;
export type ManagerComparisonPageView =
  | typeof unavailable
  | Readonly<{ status: 'held'; reason: 'coverage' | 'versions' | 'confirmed-evidence' | 'calendar' | 'rule' | 'range' }>
  | Readonly<{
    status: 'anonymous-comparison';
    warnings?: ReturnType<typeof reviewWarnings>;
    intervals: readonly ReviewInterval[];
    referenceComparison: ReferenceComparison;
  }>;

const keyShape = /^[A-Za-z0-9_-]{16,100}$/;
const maxIntervals = 400;

const readKeys = ['actorKey', 'scopeKey', 'capability', 'channel', 'projection'] as const;
const subjectKeys = ['tenantId', 'organizationId', 'employerId', 'staffId'] as const;

function sameCase(before: CaseBinding, latest: CaseBinding | null): boolean {
  if (!latest || latest.caseKey !== before.caseKey || latest.caseVersion !== before.caseVersion) return false;
  const a = before.selection, b = latest.selection;
  return !!b?.read && !!b.subject && !!b.window && readKeys.every(field => a.read[field] === b.read[field])
    && subjectKeys.every(field => a.subject[field] === b.subject[field])
    && a.window.startSecond === b.window.startSecond && a.window.endSecond === b.window.endSecond;
}

function withoutOrigin({ startSecond, endSecond }: DisplayInterval): DisplayInterval {
  return { startSecond, endSecond };
}

type Lane = ComparisonResult['actual']['startedWeek' | 'calendarWeek'];

function intervalCount(lane: Lane): number {
  return lane.ordinaryOvertimeCandidate.intervals.length + lane.daily.intervals.length
    + lane.additionalWeekly.intervals.length + lane.independentWeekly.intervals.length
    + lane.dailyWeeklyIntersection.intervals.length + lane.dailyWeeklyUnion.intervals.length;
}

function projectLane(lane: Lane): DisplayLane {
  const project = ({ seconds, intervals }: DisplayMeasure): DisplayMeasure => ({
    seconds, intervals: intervals.map(withoutOrigin),
  });
  return {
    ...project(lane.ordinaryOvertimeCandidate),
    daily: project(lane.daily),
    additionalWeekly: project(lane.additionalWeekly),
    independentWeekly: project(lane.independentWeekly),
    dailyWeeklyIntersection: project(lane.dailyWeeklyIntersection),
    dailyWeeklyUnion: project(lane.dailyWeeklyUnion),
  };
}

function projectReference(result: ComparisonResult): ReferenceComparison | null {
  const { startedWeek, calendarWeek } = result.actual;
  const legacy = result.legacy;
  const observations = legacy.status === 'reference-only' ? legacy.overtime.length : 0;
  if (result.actual.dutyParts.length + intervalCount(startedWeek) + intervalCount(calendarWeek)
    + observations > maxIntervals) return null;
  return {
    startedWeek: projectLane(startedWeek),
    calendarWeek: projectLane(calendarWeek),
    v1: legacy.status === 'reference-only' ? {
      status: 'reference-only',
      observation: { seconds: legacy.overtimeSeconds, intervals: legacy.overtime.map(withoutOrigin) },
      relation: { startedWeek: legacy.relation.startedWeek, calendarWeek: legacy.relation.calendarWeek },
    } : { status: 'not-observed' },
  };
}

export async function readManagerComparisonPage(opaqueKey: string,
  provider?: ManagerComparisonPageProvider): Promise<ManagerComparisonPageView> {
  if (!provider || !isAttendanceV2RuntimePermitted() || typeof opaqueKey !== 'string' || !keyShape.test(opaqueKey)) return unavailable;
  try {
    const found = await provider.resolveCase(opaqueKey);
    if (!found || !isAttendanceV2RuntimePermitted()) return unavailable;
    const before = structuredClone(found);
    if (before.caseKey !== opaqueKey || !Number.isSafeInteger(before.caseVersion) || before.caseVersion < 1) return unavailable;
    const { selection } = before;
    if (!selection || selection.read.channel !== 'web' || selection.read.capability !== 'view-detail'
      || selection.read.projection !== 'comparison') return unavailable;

    // The detail comparison itself independently rechecks exact scope, explicit
    // detail grant, mode and authorized current facts before returning held or data.
    const result = await compareAttendanceWindow(selection, {
      async readCurrent(value) {
        if (!isAttendanceV2RuntimePermitted()) return null;
        const scoped = await provider.readCaseAuthority(opaqueKey, value);
        if (!isAttendanceV2RuntimePermitted() || !scoped) return null;
        const { binding, authority } = structuredClone(scoped);
        return sameCase(before, binding) ? authority : null;
      },
      async readScopedSnapshot(value) {
        if (!isAttendanceV2RuntimePermitted()) return null;
        const scoped = await provider.readCaseSnapshot(opaqueKey, value);
        if (!isAttendanceV2RuntimePermitted() || !scoped) return null;
        const { binding, snapshot } = structuredClone(scoped);
        return sameCase(before, binding) ? snapshot : null;
      },
    });
    if (result.status === 'unavailable' || !isAttendanceV2RuntimePermitted()) return unavailable;
    // The final independent case-and-grant read is already inside the shared
    // service's return gate. Do not await another resolver after that check.
    if (result.status === 'held') {
      // Accept both the current comparison's explicit H hold and the successor
      // calendar-aware candidate without making their view contracts equivalent.
      const reasons: Readonly<Record<string, Extract<ManagerComparisonPageView, {status: 'held'}>['reason']>> = {
        'coverage-unproved': 'coverage', 'snapshot-stale': 'versions', 'actual-unresolved': 'confirmed-evidence',
        'calendar-unresolved': 'calendar', 'statutory-holiday-unsupported': 'calendar',
        'rule-unresolved': 'rule', 'week-comparison-unavailable': 'range',
      };
      return { status: 'held', reason: reasons[result.reason] ?? 'versions' };
    }
    const parts = result.actual.dutyParts;
    const warnings = reviewWarnings(parts, result.dutyEvidence);
    const referenceComparison = projectReference(result);
    if (!referenceComparison) return { status: 'held', reason: 'range' };
    return {
      status: 'anonymous-comparison', referenceComparison, ...(warnings ? { warnings } : {}),
      // Deliberately omit payroll, holiday legal classifications, worker
      // identities, raw source observations and policy pins.
      intervals: parts.map(({ startSecond, endSecond, kind }, index) => ({
        key: `comparison-interval-${index}`, startSecond, endSecond,
        kind: kind === 'work' ? 'confirmed-work' : 'confirmed-break',
      })),
    };
  } catch {
    return unavailable;
  }
}
