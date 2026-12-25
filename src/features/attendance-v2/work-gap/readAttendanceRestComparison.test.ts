import { describe, expect, it, vi } from 'vitest';
import type {
  AttendanceComparisonAuthority,
  AttendanceComparisonSelection,
  AttendanceComparisonSnapshot,
} from '../comparison-service/compareAttendanceWindow';
import { readAttendanceRestComparison, type AttendanceRestComparisonPorts } from './readAttendanceRestComparison';

const at = (jst: string) => Date.parse(jst + '+09:00') / 1000;
const span = (start: string, end: string) => ({ startSecond: at(start), endSecond: at(end) });
const selection: AttendanceComparisonSelection = {
  read: { actorKey: 'private-manager', scopeKey: 'private-office/private-worker/week', channel: 'web',
    capability: 'view-detail', projection: 'comparison' },
  subject: { tenantId: 'private-tenant', organizationId: 'private-office', employerId: 'private-employer', staffId: 'private-worker' },
  window: span('2028-01-03T00:00:00', '2028-01-10T00:00:00'),
};
const request = { comparison: selection, startDateJst: '2028-01-04' };
const unavailable = { status: 'unavailable' };
const restPolicy = {
  source: 'approved', organizationId: selection.subject.organizationId, employerId: selection.subject.employerId,
  staffId: selection.subject.staffId, ruleRevision: 'rules-r7', policyRevision: 'private-policy-r3',
  fromDateJst: '2028-01-01', untilDateJstExclusive: '2028-02-01', minimumRestMinutes: 600,
} as const;

function fixture(nextStart = '2028-01-04T07:00:00') {
  const intervals = [span('2028-01-03T15:00:00', '2028-01-03T23:00:00'), span(nextStart, '2028-01-04T14:00:00')];
  const duties = intervals.map((span, index) => ({
    span, id: `private-original-duty-${index}`, revision: `private-rev-${index}`,
    subject: selection.subject, evidence: [{ ...span, reference: `private-evidence-${index}`, kind: 'confirmed-attendance' as const }],
  }));
  const comparison: AttendanceComparisonAuthority = {
    selection, grantVersion: 9, employerCoverage: 'verified_for_this_single_office',
    access: { selection: selection.read, mode: 'comparison', modeVersion: 5, resultVersion: 3,
      actor: { active: true, officeMembership: true, grants: ['view-detail'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: false } },
    dependencies: {
      targetKey: selection.read.scopeKey,
      version: { input: 'private-input-r1', rule: restPolicy.ruleRevision, stateEpoch: 'private-mode-r5',
        calculation: 'private-method-r1', output: 'private-result-r3' },
      requiredKeys: ['actual', 'calendar'],
      evidence: [{ kind: 'complete', key: 'actual', revision: 'private-snapshot-r4' },
        { kind: 'complete', key: 'calendar', revision: 'private-calendar-r2' }],
    },
    dutyInventory: duties.map(({ span, id, revision }) => ({ span, id, revision })),
    calendar: { employerId: selection.subject.employerId, workerId: selection.subject.staffId,
      calendarRevision: 'private-calendar-r2', ruleRevision: restPolicy.ruleRevision, scheduleRevision: 'private-schedule-r2' },
    workRule: { kind: 'ordinary', input: { weekStartsOn: 1, nightWindow: { startHour: 22, endHour: 5 },
      dailyLimitSeconds: 28800, weeklyLimitSeconds: 144000 } }, legacyRevision: null,
  };
  const snapshot: AttendanceComparisonSnapshot = {
    selection, dependencies: comparison.dependencies, actual: { state: 'confirmed_actual_only', duties },
    calendar: {
      state: 'approved', scope: comparison.calendar, adjustments: [],
      days: ['2028-01-03', '2028-01-04'].map(dateJst => ({
        dateJst, evidenceRef: `private-calendar-${dateJst}`, basis: 'rule_designation',
        statutoryHoliday: false, scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false,
      })),
    },
  };
  return { comparison, snapshot };
}

type Current = NonNullable<Awaited<ReturnType<AttendanceRestComparisonPorts['readCurrent']>>>;

describe('authorized V2 rest advisory', () => {
  it('combines the confirmed whole-duty snapshot with an effective approved 10h policy; never treats forecast or 36 as evaluated', async () => {
    const { comparison, snapshot } = fixture();
    const current = vi.fn().mockResolvedValue({ comparison, restPolicy });
    const snapshotRead = vi.fn().mockResolvedValue(snapshot);
    const result = await readAttendanceRestComparison(request, { isRuntimePermitted: () => true, readCurrent: current, readScopedSnapshot: snapshotRead });
    expect(result).toStrictEqual({
      status: 'comparison-only', startDateJst: '2028-01-04', scheduled: 'not-evaluated', agreement36: 'not-evaluated', formalUse: 'not-evaluated',
      actual: { status: 'checked', checkedDutyStarts: 1, advisory: [{
        previousEndSecond: at('2028-01-03T23:00:00'), nextStartSecond: at('2028-01-04T07:00:00'), observedGapSeconds: 28_800,
      }] },
    });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(current).toHaveBeenCalledTimes(2);
    expect(snapshotRead).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['2028-01-04T08:59:59', [{ previousEndSecond: at('2028-01-03T23:00:00'), nextStartSecond: at('2028-01-04T08:59:59'), observedGapSeconds: 35_999 }]],
    ['2028-01-04T09:00:00', []],
    ['2028-01-04T09:00:01', []],
  ])('compares the exact second without changing the approved threshold: %s', async (nextStart, advisory) => {
    const { comparison, snapshot } = fixture(nextStart);
    await expect(readAttendanceRestComparison(request, {
      isRuntimePermitted: () => true,
      readCurrent: async () => ({ comparison, restPolicy }), readScopedSnapshot: async () => snapshot,
    })).resolves.toMatchObject({ status: 'comparison-only', actual: { checkedDutyStarts: 1, advisory },
      scheduled: 'not-evaluated', agreement36: 'not-evaluated', formalUse: 'not-evaluated' });
  });

  it('does not read work with no comparison grant, OFF, wrong scope or unknown/ineffective rule', async () => {
    const { comparison, snapshot } = fixture();
    const readScopedSnapshot = vi.fn().mockResolvedValue(snapshot);
    await expect(readAttendanceRestComparison(request)).resolves.toStrictEqual(unavailable);
    for (const current of [
      { comparison, restPolicy: null },
      { comparison, restPolicy: { ...restPolicy, organizationId: 'other-office' } },
      { comparison, restPolicy: { ...restPolicy, ruleRevision: 'outdated' } },
      { comparison, restPolicy: { ...restPolicy, fromDateJst: '2028-01-04' } },
      { comparison: { ...comparison, access: { ...comparison.access, mode: 'off' } }, restPolicy },
      { comparison: { ...comparison, access: { ...comparison.access,
        actor: { ...comparison.access.actor, grants: ['view-own'] } } }, restPolicy },
    ] satisfies Current[]) {
      await expect(readAttendanceRestComparison(request, { isRuntimePermitted: () => true, readCurrent: async () => current, readScopedSnapshot }))
        .resolves.toStrictEqual(unavailable);
    }
    expect(readScopedSnapshot).not.toHaveBeenCalled();
  });

  it('suppresses an otherwise actionable warning on stale policy, stale snapshot, missing lookback or revoked grant', async () => {
    const { comparison, snapshot } = fixture();
    const current = { comparison, restPolicy };
    for (const later of [
      null, { ...current, restPolicy: { ...restPolicy, policyRevision: 'replacement' } },
      { ...current, restPolicy: { ...restPolicy, minimumRestMinutes: 599 } },
      { ...current, comparison: { ...comparison, grantVersion: comparison.grantVersion + 1 } },
    ]) {
      const readCurrent = vi.fn().mockResolvedValueOnce(current).mockResolvedValueOnce(later);
      await expect(readAttendanceRestComparison(request, { isRuntimePermitted: () => true, readCurrent, readScopedSnapshot: async () => snapshot }))
        .resolves.toStrictEqual(unavailable);
      expect(readCurrent).toHaveBeenCalledTimes(2);
    }
    for (const param of [request, { ...request, startDateJst: '2028-01-03' }]) {
      await expect(readAttendanceRestComparison(param, {
        isRuntimePermitted: () => true,
        readCurrent: async () => current,
        readScopedSnapshot: async () => param.startDateJst === request.startDateJst
          ? { ...snapshot, actual: { ...snapshot.actual, duties: snapshot.actual.duties.slice(1) } }
          : snapshot,
      })).resolves.toStrictEqual(unavailable);
    }
  });

  it.each([
    ['before anything', 0, 0, 0],
    ['during first authority read', 1, 1, 0],
    ['during the snapshot read', 2, 1, 1],
    ['during the final authority read', 3, 2, 1],
  ])('stops at the global runtime boundary %s despite a valid comparison grant',
    async (_boundary, stopAfterReads, authorityReads, snapshotReads) => {
      const { comparison, snapshot } = fixture();
      let readCount = 0;
      const readCurrent = vi.fn(async () => {
        readCount++;
        return { comparison, restPolicy };
      });
      const readScopedSnapshot = vi.fn(async () => {
        readCount++;
        return snapshot;
      });
      await expect(readAttendanceRestComparison(request, {
        isRuntimePermitted: () => readCount < stopAfterReads,
        readCurrent, readScopedSnapshot,
      })).resolves.toStrictEqual(unavailable);
      expect(readCurrent).toHaveBeenCalledTimes(authorityReads);
      expect(readScopedSnapshot).toHaveBeenCalledTimes(snapshotReads);
    });

  it('only claims no confirmed start for the requested day after verified coverage', async () => {
    const { comparison, snapshot } = fixture();
    await expect(readAttendanceRestComparison({ ...request, startDateJst: '2028-01-05' }, {
      isRuntimePermitted: () => true,
      readCurrent: async () => ({ comparison, restPolicy }), readScopedSnapshot: async () => snapshot,
    })).resolves.toMatchObject({ status: 'comparison-only',
      actual: { status: 'no-confirmed-duty-starts', checkedDutyStarts: 0, advisory: [] } });
  });
});
