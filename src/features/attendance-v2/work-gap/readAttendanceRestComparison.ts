import 'server-only';

import { z } from 'zod';
import {
  compareAttendanceWindow,
  type AttendanceComparisonAuthority,
  type AttendanceComparisonPorts,
  type AttendanceComparisonSelection,
} from '../comparison-service/compareAttendanceWindow';
import { checkMinimumWorkGapInSeconds } from './minimumWorkGap';

const DAY_SECONDS = 86_400;
const MAX_WINDOW_SECONDS = 14 * DAY_SECONDS;
const MINUTES_PER_DAY = DAY_SECONDS / 60;
const safeKey = z.string().min(1).max(256).refine(value => value === value.trim());
const policyShape = z.strictObject({
  // A repository may only emit this after independently reading the effective approved
  // organization rule. It is not a badge callers may assert on a form or tool request.
  source: z.literal('approved'),
  organizationId: safeKey,
  employerId: safeKey,
  staffId: safeKey,
  ruleRevision: safeKey,
  policyRevision: safeKey,
  fromDateJst: z.iso.date(),
  untilDateJstExclusive: z.iso.date(),
  minimumRestMinutes: z.number().int().positive().max(7 * MINUTES_PER_DAY),
});
export type AttendanceRestComparisonPolicy = Readonly<z.infer<typeof policyShape>>;
type RestPolicy = AttendanceRestComparisonPolicy;
const policyKeys = Object.keys(policyShape.shape) as (keyof RestPolicy)[];

export type AttendanceRestComparisonPorts = Readonly<{
  // Wire the canonical server runtime switch, not request state or cached
  // comparison permission. The independent mode and grant still have to pass.
  isRuntimePermitted: () => boolean;
  readCurrent: (selection: AttendanceComparisonSelection) => Promise<Readonly<{
    comparison: AttendanceComparisonAuthority;
    restPolicy: RestPolicy | null;
  }> | null>;
  readScopedSnapshot: AttendanceComparisonPorts['readScopedSnapshot'];
}>;
type Advisory = Readonly<{
  previousEndSecond: number;
  nextStartSecond: number;
  observedGapSeconds: number;
}>;
export type AttendanceRestComparison =
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{
      status: 'comparison-only';
      startDateJst: string;
      actual: Readonly<{
        status: 'no-confirmed-duty-starts' | 'checked';
        checkedDutyStarts: number;
        advisory: readonly Advisory[];
      }>;
      scheduled: 'not-evaluated';
      agreement36: 'not-evaluated';
      formalUse: 'not-evaluated';
    }>;

const unavailable = { status: 'unavailable' } as const;
const asMinute = (dateJst: string) => Date.parse(dateJst + 'T00:00:00+09:00') / 60_000;

function validPolicy(policy: RestPolicy, authority: AttendanceComparisonAuthority, selection: AttendanceComparisonSelection,
  dayStart: number): boolean {
  const start = asMinute(policy.fromDateJst), end = asMinute(policy.untilDateJstExclusive);
  return policy.organizationId === selection.subject.organizationId && policy.employerId === selection.subject.employerId
    && policy.staffId === selection.subject.staffId && policy.ruleRevision === authority.dependencies.version.rule
    // Do not infer the effective rule for an edge that crosses a policy change.
    && Number.isSafeInteger(start) && Number.isSafeInteger(end)
    && start <= dayStart - policy.minimumRestMinutes && end >= dayStart + MINUTES_PER_DAY;
}

function projectActual(dateJst: string, policy: RestPolicy, authority: AttendanceComparisonAuthority): AttendanceRestComparison {
  const scope = { employerId: policy.employerId, workerId: policy.staffId };
  const revision = authority.dependencies.version.input;
  const duties = authority.dutyInventory.map(({ span, revision: dutyRevision }, index) => ({
    scope, evidence: 'actual' as const, status: 'verified_duty_envelope' as const,
    // One-response keys; original inventory IDs do not cross this boundary.
    dutyId: `duty-${index}`, dutyRevision,
    startSecond: span.startSecond, endSecond: span.endSecond,
  }));
  const result = checkMinimumWorkGapInSeconds({ scope, startDateJst: dateJst, policyRevision: policy.policyRevision,
    evidenceRevisions: { actual: revision, scheduled: '' } },
  {
    scope, revision: policy.policyRevision, verification: 'trusted_adapter_verified',
    startDateJst: policy.fromDateJst, endDateExclusiveJst: policy.untilDateJstExclusive,
    minimumGapMinutes: policy.minimumRestMinutes,
  }, {
    actual: { scope, evidence: 'actual', revision, coverage: 'verified_complete',
      coveredFromSecond: authority.selection.window.startSecond,
      coveredUntilSecond: authority.selection.window.endSecond, duties },
    scheduled: null,
  });
  if (result.actual.status === 'held') return unavailable;

  const advisory: Advisory[] = [];
  const dutyByKey = new Map(duties.map(duty => [duty.dutyId, duty] as const));
  if (result.actual.status === 'checked') {
    for (const warning of result.actual.warnings) {
      const previous = dutyByKey.get(warning.previous.dutyId), next = dutyByKey.get(warning.next.dutyId);
      if (!previous || !next) return unavailable;
      advisory.push({ previousEndSecond: previous.endSecond, nextStartSecond: next.startSecond,
        observedGapSeconds: warning.gapSeconds });
    }
  }
  return {
    status: 'comparison-only', startDateJst: dateJst, actual: {
      status: result.actual.status === 'checked' ? 'checked' : 'no-confirmed-duty-starts',
      checkedDutyStarts: result.actual.status === 'checked' ? result.actual.checkedDutyStarts : 0,
      advisory,
    },
    scheduled: 'not-evaluated', agreement36: 'not-evaluated', formalUse: 'not-evaluated',
  };
}

/** Manager detail comparison only, using separately issued effective policy and
 * the already authorized whole-duty inventory. The exact policy and live grant
 * must survive both reads; no outputs cross the boundary on a failed check.
 * Without a trusted port or the current comparison grant the feature is OFF.
 */
export async function readAttendanceRestComparison(input: Readonly<{
  comparison: AttendanceComparisonSelection;
  startDateJst: string;
}>, ports?: AttendanceRestComparisonPorts): Promise<AttendanceRestComparison> {
  if (!ports) return unavailable;
  try {
    if (ports.isRuntimePermitted() !== true) return unavailable;
    const date = z.iso.date().safeParse(input?.startDateJst);
    if (!date.success) return unavailable;
    const comparison = structuredClone(input.comparison);
    const dayStart = asMinute(date.data);
    const { startSecond, endSecond } = comparison.window;
    if (!Number.isSafeInteger(dayStart) || !Number.isSafeInteger(endSecond - startSecond)
      || startSecond >= endSecond || endSecond - startSecond > MAX_WINDOW_SECONDS
      || dayStart * 60 < startSecond || (dayStart + MINUTES_PER_DAY) * 60 > endSecond) return unavailable;

    const verified: Readonly<{ authority: AttendanceComparisonAuthority; policy: RestPolicy }>[] = [];
    const result = await compareAttendanceWindow(comparison, {
      async readCurrent(selection) {
        if (ports.isRuntimePermitted() !== true) return null;
        const resolved = await ports.readCurrent(selection);
        if (ports.isRuntimePermitted() !== true || !resolved) return null;
        const authority = structuredClone(resolved.comparison);
        const parsed = policyShape.safeParse(resolved.restPolicy);
        if (!parsed.success || !validPolicy(parsed.data, authority, selection, dayStart)) return null;
        const policy = parsed.data;
        // A reused policy revision with changed content is not considered current.
        if (verified[0] && policyKeys.some(key => verified[0].policy[key] !== policy[key])) return null;
        verified.push({ authority, policy });
        return authority;
      },
      async readScopedSnapshot(selection) {
        if (ports.isRuntimePermitted() !== true) return null;
        const snapshot = await ports.readScopedSnapshot(selection);
        return ports.isRuntimePermitted() === true ? snapshot : null;
      },
    });
    if (ports.isRuntimePermitted() !== true || result.status !== 'comparison-only' || verified.length !== 2) return unavailable;
    // A successful comparison is only evidence of current, complete, and confirmed
    // scope-bound windows, not a decision to modify a shift, declare a violation or pay.
    const source = verified[1];
    return projectActual(date.data, source.policy, source.authority);
  } catch {
    return unavailable;
  }
}
