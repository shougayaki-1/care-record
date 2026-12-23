import 'server-only';

import type { AttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import {
  readAttendanceV2SelfMonthHeads,
  type AttendanceV2SelfMonthFacts,
  type AttendanceV2SelfMonthPeriod,
} from '@/features/attendance-v2/actual-source/selfMonthRead';

type DisplayState = 'disabled' | 'held' | 'stale' | 'unchanged';

export type SelfMonthContinuity = Readonly<{
  selfMonthDisplay: DisplayState;
  // Independent worker authority, formal sources, dependent period identities
  // and a commit-time check are required; a staffer's UI does not prove these.
  formalRecalculation: 'not-attested';
}>;

const response = (selfMonthDisplay: DisplayState): SelfMonthContinuity =>
  ({ selfMonthDisplay, formalRecalculation: 'not-attested' });

function version(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
}

function hasRevision(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function matchesObservation(facts: AttendanceV2SelfMonthFacts, scope: AttendanceV2SelfContext,
  period: AttendanceV2SelfMonthPeriod): boolean {
  return facts.mode === 'formal' && facts.projection === 'current'
    && scope.mode === 'formal' && scope.projection === 'current'
    && scope.actorId === facts.actorId && scope.organizationId === facts.scope.tenantId
    && scope.organizationId === facts.scope.organizationId && scope.staffId === facts.scope.staffId
    && scope.modeVersion === facts.modeVersion && scope.grantVersion === facts.grantVersion
    && period.startDate === facts.period.startDate && period.endDate === facts.period.endDate
    && version(facts.headVersion) && version(facts.snapshotVersion)
    && hasRevision(facts.currentRevisions.attendance) && hasRevision(facts.currentRevisions.shifts)
    && hasRevision(facts.currentRevisions.applications);
}

/**
 * Non-mutating freshness check before displaying or reusing #288's own month.
 * Supply only a receipt produced by the server's prior #288 snapshot or head
 * read for the exact context/period, never a browser payload or a formal input
 * manifest. Always uses a fresh independently authorized database read.
 */
export async function readSelfMonthContinuity(input: Readonly<{
  context: AttendanceV2SelfContext;
  period: AttendanceV2SelfMonthPeriod;
  previouslyRead?: AttendanceV2SelfMonthFacts;
}>): Promise<SelfMonthContinuity> {
  if (!isAttendanceV2RuntimePermitted()) return response('disabled');
  try {
    const { previouslyRead } = input;
    if (!previouslyRead) return response('held');
    const context = { ...input.context };
    const period = { ...input.period };
    const baseline = {
      ...previouslyRead,
      scope: { ...previouslyRead.scope }, period: { ...previouslyRead.period },
      currentRevisions: { ...previouslyRead.currentRevisions },
    };
    if (!matchesObservation(baseline, context, period)) return response('held');

    const fresh = await readAttendanceV2SelfMonthHeads(context, period);
    if (!isAttendanceV2RuntimePermitted()) return response('disabled');
    if (fresh.status !== 'available' || !matchesObservation(fresh.facts, context, period)) return response('held');

    const latest = fresh.facts;
    if (latest.headVersion !== baseline.headVersion || latest.snapshotVersion !== baseline.snapshotVersion
      || latest.currentRevisions.attendance !== baseline.currentRevisions.attendance
      || latest.currentRevisions.shifts !== baseline.currentRevisions.shifts
      || latest.currentRevisions.applications !== baseline.currentRevisions.applications) return response('stale');
    return response('unchanged');
  } catch {
    return response('held');
  }
}
