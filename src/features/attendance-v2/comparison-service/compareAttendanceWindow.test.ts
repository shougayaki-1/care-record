import { describe, expect, it, vi } from 'vitest';
import { compareApprovedDutyWindow, type ApprovedDutyComparisonPorts } from './compareApprovedDutyWindow';
import {
  compareAttendanceWindow,
  type AttendanceComparisonAuthority,
  type AttendanceComparisonSelection,
  type AttendanceComparisonSnapshot,
} from './compareAttendanceWindow';

const unavailable = { status: 'unavailable' };
const at = (jst: string) => Date.parse(jst + ':00+09:00') / 1_000;
const span = (start: string, end: string) => ({ startSecond: at(start), endSecond: at(end) });
const selection: AttendanceComparisonSelection = {
  read: { actorKey: 'synthetic-manager', scopeKey: 'synthetic-office/staff/week', channel: 'web',
    capability: 'view-detail', projection: 'comparison' },
  subject: { tenantId: 'tenant-fixture', organizationId: 'office-fixture', employerId: 'employer-fixture',
    staffId: 'staff-fixture' },
  window: span('2028-01-03T00:00', '2028-01-10T00:00'),
};

const dependencies: AttendanceComparisonAuthority['dependencies'] = {
  targetKey: selection.read.scopeKey,
  version: { input: 'work-input-r3', rule: 'rule-r2', calculation: 'method-r2', output: 'result-r7', stateEpoch: 'mode-r1' },
  requiredKeys: ['whole-week', 'calendar'],
  evidence: [
    { kind: 'complete', key: 'whole-week', revision: 'week-read-r3' },
    { kind: 'complete', key: 'calendar', revision: 'calendar-sequence-r2' },
  ],
};

type Duty = AttendanceComparisonSnapshot['actual']['duties'][number];
function duty(id: string, start: string, end: string): Duty {
  const interval = span(start, end);
  return { id, revision: `${id}-r1`, span: interval, subject: selection.subject,
    evidence: [{ ...interval, reference: `private-${id}`, kind: 'confirmed-attendance' }] };
}
const splitDay = [duty('first', '2028-01-03T06:00', '2028-01-03T11:00'),
  duty('second', '2028-01-03T13:00', '2028-01-03T18:00')];

function fixture(duties: readonly Duty[] = splitDay) {
  const authority: AttendanceComparisonAuthority = {
    selection,
    access: {
      selection: selection.read, mode: 'comparison', modeVersion: 8, resultVersion: 9,
      actor: { active: true, officeMembership: true, grants: ['view-detail'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: false },
    },
    dependencies,
    grantVersion: 8,
    employerCoverage: 'verified_for_this_single_office',
    dutyInventory: duties.map(({ id, revision, span }) => ({ id, revision, span })),
    calendar: { employerId: selection.subject.employerId, workerId: selection.subject.staffId,
      calendarRevision: 'calendar-r4', ruleRevision: dependencies.version.rule, scheduleRevision: 'schedule-r2' },
    workRule: { kind: 'ordinary', input: { weekStartsOn: 1, nightWindow: { startHour: 22, endHour: 5 },
      dailyLimitSeconds: 28_800, weeklyLimitSeconds: 144_000 } },
    legacyRevision: 'v1-shown-r1',
  };
  const snapshot: AttendanceComparisonSnapshot = {
    selection, dependencies, actual: { state: 'confirmed_actual_only', duties },
    calendar: {
      scope: authority.calendar, state: 'approved', adjustments: [],
      days: ['2028-01-03', '2028-01-04'].map(dateJst => ({
        dateJst, evidenceRef: `calendar-proof-${dateJst}`, basis: 'rule_designation',
        statutoryHoliday: false, scheduledHoliday: false,
        publicHoliday: false, officeHoliday: false, specialPremiumDay: false,
      })),
    },
    legacy: { revision: 'v1-shown-r1', inputRevision: 'work-input-r3',
      overtime: [span('2028-01-03T16:00', '2028-01-03T18:00')] },
  };
  return { authority, snapshot };
}

describe('authorized read-only attendance comparison service', () => {
  it('defaults unavailable and rejects aggregate, self, MCP, or non-comparison selection before any read', async () => {
    const readCurrent = vi.fn().mockResolvedValue(fixture().authority);
    const readScopedSnapshot = vi.fn().mockResolvedValue(fixture().snapshot);
    await expect(compareAttendanceWindow(selection)).resolves.toStrictEqual({ status: 'unavailable' });
    for (const input of [
      { ...selection, read: { ...selection.read, capability: 'view-employer-total' as const } },
      { ...selection, read: { ...selection.read, capability: 'view-own' as const } },
      { ...selection, read: { ...selection.read, channel: 'mcp' as const } },
      { ...selection, read: { ...selection.read, projection: 'current' as const } },
    ]) {
      await expect(compareAttendanceWindow(input, { readCurrent, readScopedSnapshot }))
        .resolves.toStrictEqual({ status: 'unavailable' });
    }
    expect(readCurrent).not.toHaveBeenCalled();
    expect(readScopedSnapshot).not.toHaveBeenCalled();
  });

  it('holds OFF, a missing explicit detail grant, or different actor/scope without fetching business data', async () => {
    const { authority, snapshot } = fixture();
    const readScopedSnapshot = vi.fn().mockResolvedValue(snapshot);
    const candidates: AttendanceComparisonAuthority[] = [
      ...(['off', 'formal', 'normal-stop', 'emergency-stop'] as const).map(mode =>
        ({ ...authority, access: { ...authority.access, mode } })),
      { ...authority, selection: { ...selection, subject: { ...selection.subject, organizationId: 'different' } } },
      { ...authority, access: { ...authority.access, actor: { ...authority.access.actor, grants: ['view-own'] } } },
      { ...authority, access: { ...authority.access, target: { ...authority.access.target, sameOffice: false } } },
    ];
    for (const facts of candidates) {
      await expect(compareAttendanceWindow(selection, { readCurrent: async () => facts, readScopedSnapshot }))
        .resolves.toStrictEqual({ status: 'unavailable' });
    }
    expect(readScopedSnapshot).not.toHaveBeenCalled();
  });

  it('joins normalization and the comparison kernel for both 5h+5h and 10h, preserving disjoint D/U', async () => {
    for (const duties of [splitDay, [duty('continuous', '2028-01-03T08:00', '2028-01-03T18:00')]]) {
      const { authority, snapshot } = fixture(duties);
      const calls: string[] = [];
      const result = await compareAttendanceWindow(selection, {
        readCurrent: async (key) => { calls.push('authorize'); expect(key).not.toBe(selection); return authority; },
        readScopedSnapshot: async () => { calls.push('read'); return snapshot; },
      });
      expect(calls).toEqual(['authorize', 'read', 'authorize']);
      expect(result).toMatchObject({
        status: 'comparison-only', formalUse: 'not-evaluated',
        actual: {
          startedWeek: { daily: { seconds: 7200 }, additionalWeekly: { seconds: 0 },
            ordinaryOvertimeCandidate: { seconds: 7200 } },
          calendarWeek: { daily: { seconds: 7200 }, independentWeekly: { seconds: 0 } },
        },
        legacy: { status: 'reference-only', overtimeSeconds: 7200, relation: { startedWeek: 'equal', calendarWeek: 'equal' } },
      });
      expect(JSON.stringify(result)).not.toMatch(/private-|staff-fixture|office-fixture|calendar-proof/);
    }
  });

  it('shows the anonymous overlap evidence for 08–13 and 11–16 without double work or treating distinct work as a duplicate', async () => {
    const base = duty('combined', '2028-01-03T08:00', '2028-01-03T16:00');
    const first = { ...span('2028-01-03T08:00', '2028-01-03T13:00'),
      kind: 'confirmed-task' as const, reference: 'private-original-first' };
    const second = { ...span('2028-01-03T11:00', '2028-01-03T16:00'),
      kind: 'confirmed-task' as const, reference: 'private-original-second' };
    const run = async (evidence: Duty['evidence']) => {
      const { authority, snapshot } = fixture([{ ...base, evidence }]);
      return compareAttendanceWindow(selection, {
        readCurrent: async () => authority, readScopedSnapshot: async () => snapshot,
      });
    };
    const original = await run([first, second]);
    expect(await run([second, { ...first }, first])).toStrictEqual(original);
    expect(original).toMatchObject({ status: 'comparison-only', formalUse: 'not-evaluated', actual: {
      startedWeek: { worked: { seconds: 480 * 60 }, daily: { seconds: 0 } },
    }, dutyEvidence: [{
      dutyKey: 'duty-0', normalizedWorkedSeconds: 480 * 60, confirmedBreakSeconds: 0,
      officeWorkTime: 'not-evaluated', allocationStatus: 'held-unattributed-overlap',
      overlappingConfirmedTaskSeconds: 120 * 60, interruptedConfirmedBreakSeconds: 0,
      unconfirmedPlannedBreakSeconds: 0,
      reviewIntervals: [{ ...span('2028-01-03T11:00', '2028-01-03T13:00'), tags: ['confirmed-tasks-overlap'] }],
    }] });
    expect(JSON.stringify(original)).not.toMatch(/private-|calendar-proof-|combined|staff-fixture/);
    expect(JSON.stringify(original)).not.toMatch(/"officeWorkSeconds"|"allocatedSeconds"/);
    await expect(run([first, { ...second, reference: first.reference }]))
      .resolves.toStrictEqual({ status: 'held', reason: 'actual-unresolved' });
  });

  it('keeps a call-out during a confirmed break as work and flags separately a planned break without confirmation', async () => {
    const base = duty('call-out', '2028-01-03T09:00', '2028-01-03T18:00');
    const called = span('2028-01-03T12:15', '2028-01-03T12:30');
    const planned = span('2028-01-03T14:00', '2028-01-03T14:30');
    const { authority, snapshot } = fixture([{ ...base, evidence: [...base.evidence,
      { ...span('2028-01-03T12:00', '2028-01-03T13:00'), reference: 'private-break', kind: 'confirmed-break' },
      { ...called, reference: 'private-call', kind: 'confirmed-task' },
      { ...planned, reference: 'private-plan', kind: 'planned-break' },
    ] }]);
    const result = await compareAttendanceWindow(selection, {
      readCurrent: async () => authority, readScopedSnapshot: async () => snapshot,
    });
    expect(result).toMatchObject({ status: 'comparison-only', dutyEvidence: [{
      dutyKey: 'duty-0', normalizedWorkedSeconds: 495 * 60, confirmedBreakSeconds: 45 * 60,
      officeWorkTime: 'not-evaluated', allocationStatus: 'not-evaluated',
      overlappingConfirmedTaskSeconds: 0, interruptedConfirmedBreakSeconds: 15 * 60,
      unconfirmedPlannedBreakSeconds: 30 * 60, reviewIntervals: [
        { ...called, tags: ['confirmed-break-interrupted'] },
        { ...planned, tags: ['planned-break-unconfirmed'] },
      ],
    }] });
    const revoked = vi.fn().mockResolvedValueOnce(authority).mockResolvedValue({
      ...authority, grantVersion: authority.grantVersion + 1,
    });
    await expect(compareAttendanceWindow(selection, { readCurrent: revoked, readScopedSnapshot: async () => snapshot }))
      .resolves.toStrictEqual(unavailable);
  });

  it('keeps one duty across midnight in the service and holds an unsupported overlap of separate duty IDs', async () => {
    const base = duty('overnight', '2028-01-03T20:00', '2028-01-04T07:00');
    const rest = { ...span('2028-01-04T01:00', '2028-01-04T02:00'), reference: 'private-rest', kind: 'confirmed-break' } as const;
    const whole = { ...base, evidence: [...base.evidence, rest] };
    const split = { ...base, evidence: [rest,
      { ...base.evidence[0], ...span('2028-01-03T20:00', '2028-01-04T00:00') },
      { ...base.evidence[0], reference: 'private-after', ...span('2028-01-04T00:00', '2028-01-04T07:00') },
    ] };
    const run = async (duties: readonly Duty[]) => {
      const { authority, snapshot } = fixture(duties);
      return compareAttendanceWindow(selection, {
        readCurrent: async () => authority, readScopedSnapshot: async () => snapshot,
      });
    };
    const normal = await run([whole]);
    expect(await run([split])).toStrictEqual(normal);
    expect(normal).toMatchObject({ status: 'comparison-only', dutyEvidence: [{
      dutyKey: 'duty-0', normalizedWorkedSeconds: 600 * 60, confirmedBreakSeconds: 60 * 60,
      officeWorkTime: 'not-evaluated', allocationStatus: 'not-evaluated',
    }], actual: { startedWeek: { daily: { seconds: 120 * 60 } }, months: [{ nightSeconds: 360 * 60 }] } });
    await expect(run([whole, duty('unresolved-overlap', '2028-01-03T22:00', '2028-01-03T23:00')]))
      .resolves.toStrictEqual({ status: 'held', reason: 'week-comparison-unavailable' });
  });

  it('rejects partial evidence, a stale dependency, and an incomplete employer mapping before comparing', async () => {
    const { authority, snapshot } = fixture();
    const readScopedSnapshot = vi.fn().mockResolvedValue(snapshot);
    for (const current of [
      { ...authority, employerCoverage: 'unresolved' as const },
      { ...authority, dependencies: { ...dependencies, evidence: dependencies.evidence.slice(1) } },
    ]) {
      await expect(compareAttendanceWindow(selection, { readCurrent: async () => current, readScopedSnapshot }))
        .resolves.toStrictEqual({ status: 'held', reason: 'coverage-unproved' });
    }
    expect(readScopedSnapshot).not.toHaveBeenCalled();
    await expect(compareAttendanceWindow(selection, {
      readCurrent: async () => authority,
      readScopedSnapshot: async () => ({ ...snapshot, dependencies: {
        ...dependencies, evidence: [{ kind: 'complete', key: 'whole-week', revision: 'older' }, dependencies.evidence[1]],
      } }),
    })).resolves.toStrictEqual({ status: 'held', reason: 'snapshot-stale' });
  });

  it('holds a missing, inconsistent or unplaced duty rather than treating it as zero', async () => {
    const { authority, snapshot } = fixture();
    const first = splitDay[0];
    for (const duties of [[], [first, first], [first, { ...splitDay[1], evidence: [] }],
      [first, { ...splitDay[1], subject: { ...selection.subject, staffId: 'different' } }],
      [first, { ...splitDay[1], revision: 'unexpected' }]]) {
      await expect(compareAttendanceWindow(selection, {
        readCurrent: async () => authority,
        readScopedSnapshot: async () => ({ ...snapshot, actual: { ...snapshot.actual, duties } }),
      })).resolves.toStrictEqual({ status: 'held', reason: 'actual-unresolved' });
    }
  });

  it('ties calendar evidence to the exact rule and distinguishes scheduled from statutory holiday', async () => {
    const { authority, snapshot } = fixture();
    const run = (calendar: AttendanceComparisonSnapshot['calendar']) => compareAttendanceWindow(selection, {
      readCurrent: async () => authority, readScopedSnapshot: async () => ({ ...snapshot, calendar }),
    });
    await expect(run({ ...snapshot.calendar, days: [] }))
      .resolves.toStrictEqual({ status: 'held', reason: 'calendar-unresolved' });
    await expect(run({ ...snapshot.calendar, scope: { ...snapshot.calendar.scope, ruleRevision: 'old' } }))
      .resolves.toStrictEqual({ status: 'held', reason: 'calendar-unresolved' });
    await expect(run({ ...snapshot.calendar, days: snapshot.calendar.days.map(day => ({ ...day, statutoryHoliday: true })) }))
      .resolves.toMatchObject({ status: 'comparison-only', formalUse: 'not-evaluated',
        calendarEvidence: { basis: 'approved-current-versions', historicalVersion: 'unavailable' },
        actual: { worked: { seconds: 36000 }, holidays: { statutory: { seconds: 36000 } },
          startedWeek: { worked: { seconds: 0 }, daily: { seconds: 0 } } },
        legacy: { status: 'reference-only', overtimeSeconds: 7200, relation: { startedWeek: 'different', calendarWeek: 'different' } },
      });
    await expect(run({ ...snapshot.calendar, state: 'draft' }))
      .resolves.toStrictEqual({ status: 'held', reason: 'calendar-unresolved' });
    await expect(run({ ...snapshot.calendar, days: snapshot.calendar.days.map(day => ({ ...day, scheduledHoliday: true })) }))
      .resolves.toMatchObject({ status: 'comparison-only', actual: { startedWeek: { daily: { seconds: 7200 } } } });
  });

  it('keeps H and H∩N separate from ordinary D/W/U (T30–T31)', async () => {
    const shiftWithBreak = duty('holiday-duty', '2028-01-03T09:00', '2028-01-03T19:00');
    const breakSpan = span('2028-01-03T12:00', '2028-01-03T13:00');
    const nightShift = duty('night-duty', '2028-01-03T20:00', '2028-01-04T00:00');
    for (const [duties, workMinutes, nightMinutes, expectedNight] of [
      [[{ ...shiftWithBreak, evidence: [...shiftWithBreak.evidence, {
        ...breakSpan, reference: 'private-break', kind: 'confirmed-break' as const,
      }] }], 540, 0, []],
      [[nightShift], 240, 120, [span('2028-01-03T22:00', '2028-01-04T00:00')]],
    ] as const) {
      const { authority, snapshot } = fixture(duties);
      const calendar = { ...snapshot.calendar,
        days: [{ ...snapshot.calendar.days[0], statutoryHoliday: true }] };
      await expect(compareAttendanceWindow(selection, {
        readCurrent: async () => authority, readScopedSnapshot: async () => ({ ...snapshot, calendar }),
      })).resolves.toMatchObject({ status: 'comparison-only', formalUse: 'not-evaluated', actual: {
        worked: { seconds: workMinutes * 60 }, night: { seconds: nightMinutes * 60, intervals: expectedNight },
        holidays: { statutory: { seconds: workMinutes * 60 }, statutoryNightOverlap: { seconds: nightMinutes * 60, intervals: expectedNight } },
        startedWeek: { daily: { seconds: 0 }, independentWeekly: { seconds: 0 }, additionalWeekly: { seconds: 0 } },
        calendarWeek: { daily: { seconds: 0 }, independentWeekly: { seconds: 0 }, additionalWeekly: { seconds: 0 } },
      } });
    }
  });

  it('counts a scheduled day with 40h+8h normally without using public holiday, office holiday or special premium flags (T32–T33)', async () => {
    const days = ['03', '04', '05', '06', '07', '08'];
    const duties = days.map(day => duty(`fixture-${day}`, `2028-01-${day}T09:00`, `2028-01-${day}T17:00`));
    const { authority, snapshot } = fixture(duties);
    for (const statutoryHoliday of [true, false]) {
      const calendar = { ...snapshot.calendar, days: days.map(day => ({
        ...snapshot.calendar.days[0], dateJst: `2028-01-${day}`, evidenceRef: `calendar-proof-${day}`,
        statutoryHoliday: day === '08' && statutoryHoliday, scheduledHoliday: day === '08' && !statutoryHoliday,
        publicHoliday: day === '08', officeHoliday: day === '08', specialPremiumDay: day === '08',
      })) };
      const result = await compareAttendanceWindow(selection, {
        readCurrent: async () => authority, readScopedSnapshot: async () => ({ ...snapshot, calendar }),
      });
      const extra = statutoryHoliday ? 0 : 8 * 3600;
      expect(result).toMatchObject({ status: 'comparison-only', actual: {
        worked: { seconds: 48 * 3600 },
        holidays: { statutory: { seconds: statutoryHoliday ? 8 * 3600 : 0 }, scheduled: { seconds: extra } },
        startedWeek: { daily: { seconds: 0 }, additionalWeekly: { seconds: extra } },
        calendarWeek: { daily: { seconds: 0 }, additionalWeekly: { seconds: extra } },
      } });
      expect(JSON.stringify(result)).not.toMatch(/private-|calendar-proof-|office-fixture|staff-fixture/);
    }
  });

  it('splits H at JST midnight without resetting the duty or dropping the rest of the night (R06)', async () => {
    const duties = [duty('overnight-holiday', '2028-01-03T23:00', '2028-01-04T02:00')];
    const { authority, snapshot } = fixture(duties);
    const firstHoliday = { ...snapshot.calendar.days[0], statutoryHoliday: true };
    const calendar = { ...snapshot.calendar, days: [firstHoliday, snapshot.calendar.days[1]] };
    const run = (calendar: AttendanceComparisonSnapshot['calendar']) => compareAttendanceWindow(selection, {
      readCurrent: async () => authority, readScopedSnapshot: async () => ({ ...snapshot, calendar }),
    });
    const result = await run(calendar);
    expect(result).toMatchObject({ status: 'comparison-only', actual: {
      worked: { seconds: 10800 }, night: { seconds: 10800 },
      holidays: { statutory: { seconds: 3600, intervals: [span('2028-01-03T23:00', '2028-01-04T00:00')] },
        statutoryNightOverlap: { seconds: 3600 } },
      startedWeek: { worked: { seconds: 7200 }, daily: { seconds: 0 } },
      calendarWeek: { worked: { seconds: 7200 }, daily: { seconds: 0 } },
      dutyParts: [
        { dutyId: 'duty-0', holidayKind: 'statutory_holiday', workdayStartSecond: at('2028-01-03T00:00') },
        { dutyId: 'duty-0', holidayKind: 'workday', workdayStartSecond: at('2028-01-03T00:00') },
      ],
    } });
    await expect(run({ ...calendar, days: [firstHoliday] }))
      .resolves.toStrictEqual({ status: 'held', reason: 'calendar-unresolved' });
  });

  it('never claims historical calendar replay and drops current holiday intervals if a rule or calendar version changes mid-read', async () => {
    const { authority, snapshot } = fixture();
    const calendar = { ...snapshot.calendar, days: snapshot.calendar.days.map(day => ({ ...day, statutoryHoliday: true })) };
    for (const field of ['calendarRevision', 'ruleRevision', 'scheduleRevision'] as const) {
      const latest = { ...authority, calendar: { ...authority.calendar, [field]: 'replacement-version' } };
      const readCurrent = vi.fn().mockResolvedValueOnce(authority).mockResolvedValueOnce(latest);
      const result = await compareAttendanceWindow(selection, { readCurrent, readScopedSnapshot: async () => ({ ...snapshot, calendar }) });
      expect(result).toStrictEqual({ status: 'held', reason: 'snapshot-stale' });
      expect(readCurrent).toHaveBeenCalledTimes(2);
    }
  });

  it('does not reinterpret unknown rearranged/variable policies as an ordinary workweek', async () => {
    const { authority, snapshot } = fixture();
    const readScopedSnapshot = vi.fn().mockResolvedValue(snapshot);
    await expect(compareAttendanceWindow(selection, {
      readCurrent: async () => ({ ...authority, workRule: { kind: 'other-or-unresolved' } }), readScopedSnapshot,
    })).resolves.toStrictEqual({ status: 'held', reason: 'rule-unresolved' });
    expect(readScopedSnapshot).not.toHaveBeenCalled();
  });

  it('does not transfer an earlier successful gate after a new state generation, inventory, or read failure', async () => {
    const { authority, snapshot } = fixture();
    for (const second of [
      { ...authority, dutyInventory: authority.dutyInventory.map(entry => ({ ...entry, revision: 'new' })) },
    ]) {
      const readCurrent = vi.fn().mockResolvedValueOnce(authority).mockResolvedValue(second);
      await expect(compareAttendanceWindow(selection, { readCurrent, readScopedSnapshot: async () => snapshot }))
        .resolves.toStrictEqual({ status: 'held', reason: 'snapshot-stale' });
    }
    const readCurrent = vi.fn().mockResolvedValueOnce(authority).mockRejectedValue(new Error('private failing adapter'));
    await expect(compareAttendanceWindow(selection, { readCurrent, readScopedSnapshot: async () => snapshot }))
      .resolves.toStrictEqual({ status: 'unavailable' });
  });

  it('rechecks the active grant before exposing incomplete calendar, stale snapshot, or duty hold reasons', async () => {
    const { authority, snapshot } = fixture();
    const lostGrant = { ...authority, access: { ...authority.access,
      actor: { ...authority.access.actor, grants: ['view-own'] } },
    } satisfies AttendanceComparisonAuthority;
    for (const source of [
      { ...snapshot, calendar: { ...snapshot.calendar, days: [] } },
      { ...snapshot, actual: { ...snapshot.actual, duties: [] } },
      { ...snapshot, dependencies: { ...dependencies, evidence: [] } },
    ]) {
      const readCurrent = vi.fn().mockResolvedValueOnce(authority).mockResolvedValue(lostGrant);
      const readScopedSnapshot = vi.fn().mockResolvedValue(source);
      await expect(compareAttendanceWindow(selection, { readCurrent, readScopedSnapshot })).resolves.toStrictEqual(unavailable);
      expect(readScopedSnapshot).toHaveBeenCalledTimes(1);
      expect(readCurrent).toHaveBeenCalledTimes(2);
    }
  });

  it('fails closed if independently authenticated grant or mode generations are stale, restored or missing', async () => {
    const { authority, snapshot } = fixture();
    const readScopedSnapshot = vi.fn().mockResolvedValue(snapshot);
    for (const refreshed of [
      { ...authority, grantVersion: 9 },
      { ...authority, grantVersion: 0 },
      { ...authority, access: { ...authority.access, modeVersion: 9 } },
    ]) {
      const readCurrent = vi.fn().mockResolvedValueOnce(authority).mockResolvedValue(refreshed);
      await expect(compareAttendanceWindow(selection, { readCurrent, readScopedSnapshot })).resolves.toStrictEqual(unavailable);
    }
    const count = readScopedSnapshot.mock.calls.length;
    await expect(compareAttendanceWindow(selection, {
      readCurrent: async () => ({ ...authority, grantVersion: 0 }), readScopedSnapshot,
    })).resolves.toStrictEqual(unavailable);
    expect(readScopedSnapshot).toHaveBeenCalledTimes(count);
  });

  it('uses explicit complete empty coverage only; missing or out-of-work V1 evidence remains unavailable', async () => {
    const empty = fixture([]);
    const emptyResult = await compareAttendanceWindow(selection, {
      readCurrent: async () => empty.authority, readScopedSnapshot: async () => empty.snapshot,
    });
    expect(emptyResult).toMatchObject({
      status: 'comparison-only', actual: { dutyParts: [], startedWeek: { worked: { seconds: 0 } } },
      legacy: { status: 'unavailable' }, formalUse: 'not-evaluated',
    });
    const { authority, snapshot } = fixture();
    const disagrees = await compareAttendanceWindow(selection, {
      readCurrent: async () => authority, readScopedSnapshot: async () => ({
        ...snapshot, legacy: { revision: 'v1-shown-r1', inputRevision: 'work-input-r3', overtime: [] },
      }),
    });
    expect(disagrees).toMatchObject({ status: 'comparison-only',
      legacy: { status: 'reference-only', relation: { startedWeek: 'different', calendarWeek: 'different' } },
      formalUse: 'not-evaluated' });
  });
});

function approvedFixture(duties: readonly Duty[] = splitDay) {
  const { authority, snapshot } = fixture(duties);
  const identityComponent = (id: string, version: number) => ({
    id, version, from: '2028-01-03', until: '2028-01-10',
    registeredAt: '2027-12-08T00:00:00.000001Z', approvedAt: '2027-12-10T00:00:00.000002Z',
  });
  const pin = {
    subject: selection.subject, employmentContractId: 'contract-fixture', assignmentId: 'assignment-fixture',
    actorAuthority: { actorKey: selection.read.actorKey, employerId: selection.subject.employerId,
      actorAccountVersion: 105, actorAuthorityVersion: 7, authorizationDate: '2028-01-13' },
    workerScope: { officeId: 'office-exact', groupId: 'group-exact', bindingVersion: 109, from: '2028-01-03', until: '2028-01-10' },
    identity: {
      employer: identityComponent(selection.subject.employerId, 101), staff: identityComponent(selection.subject.staffId, 102),
      employment: identityComponent('contract-fixture', 103), assignment: identityComponent('assignment-fixture', 104),
      incidentVersion: null,
    },
    asOf: '2028-01-12T00:00:00.000003Z', approvalSnapshotVersion: 'approval-snapshot-fixture',
  };
  const approved = {
    pin, coverage: 'complete' as const,
    access: { ...pin.actorAuthority, scopeKey: selection.read.scopeKey,
      operation: 'attendance-view-detail' as const, projection: 'comparison' as const, channel: 'web' as 'web' | 'api',
      grantVersion: 8, modeVersion: 8, resultVersion: 9 },
    approvedDuties: duties.map(({ id, revision, span }) => ({
      dutyId: id, dutyVersion: revision, assignmentId: pin.assignmentId, employmentContractId: pin.employmentContractId,
      approvalState: 'all-required-approved' as const,
      requiredStages: ['supervisor', 'final'],
      decisions: ['supervisor', 'final'].map(stage => ({
        stage, dutyId: id, dutyVersion: revision, decisionId: id + '-' + stage, state: 'approved' as const,
      })),
      sources: [{ ...span, evidenceId: `evidence-${id}`, sourceRecordId: `record-${id}`,
        sourceRecordVersion: 'record-r1', approvalId: `approval-${id}`, approvalVersion: 'approval-r5',
        kind: 'confirmed-attendance' as const }],
    })),
  };
  const current = { pin, authority };
  const observed = { ...approved, snapshot };
  const ports = {
    isRuntimePermitted: vi.fn(() => true),
    readCurrent: vi.fn<ApprovedDutyComparisonPorts['readCurrent']>().mockResolvedValue(current),
    readApprovalInventory: vi.fn<ApprovedDutyComparisonPorts['readApprovalInventory']>().mockResolvedValue(approved),
    readApprovedSnapshot: vi.fn<ApprovedDutyComparisonPorts['readApprovedSnapshot']>().mockResolvedValue(observed),
  };
  return { ports, current, observed, approved };
}

describe('versioned source and attribution read at the real comparison boundary', () => {
  it('only feeds exact approved records and canonical scope into the existing calculation, without exposing trace IDs', async () => {
    const { ports, approved, observed } = approvedFixture();
    ports.readApprovedSnapshot.mockResolvedValue({ ...observed, approvedDuties: [...observed.approvedDuties].reverse() });
    const result = await compareApprovedDutyWindow(selection, ports);
    expect(result).toMatchObject({ status: 'comparison-only', formalUse: 'not-evaluated',
      actual: { worked: { seconds: 36_000 }, startedWeek: { daily: { seconds: 7_200 }, additionalWeekly: { seconds: 0 } } } });
    expect(ports.readCurrent).toHaveBeenCalledTimes(2);
    expect(ports.readApprovalInventory).toHaveBeenCalledWith(selection, approved.pin, approved.access);
    expect(ports.readApprovedSnapshot).toHaveBeenCalledWith(selection, approved.pin, approved.access);
    expect(approved.pin.identity).not.toHaveProperty('accountVersion');
    expect(JSON.stringify(result)).not.toMatch(/contract-fixture|assignment-fixture|record-first|approval-first|evidence-first|staff-fixture|office-exact|group-exact/);
  });

  it('blocks disabled, missing-detail or unrelated scope before the approval manifest or actual records are read', async () => {
    const { ports, current } = approvedFixture();
    await expect(compareApprovedDutyWindow(selection)).resolves.toEqual(unavailable);
    ports.isRuntimePermitted.mockReturnValue(false);
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    expect(ports.readCurrent).not.toHaveBeenCalled();
    ports.isRuntimePermitted.mockReturnValue(true);
    const unrelated = { ...current.pin, subject: { ...current.pin.subject, employerId: 'another-employer' } };
    ports.readCurrent.mockResolvedValueOnce({ ...current, pin: unrelated });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    ports.readCurrent.mockResolvedValueOnce({ ...current, authority: { ...current.authority, access: {
      ...current.authority.access, actor: { ...current.authority.access.actor, grants: ['view-own'] },
    } } });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    ports.readCurrent.mockResolvedValueOnce({ ...current, authority: { ...current.authority, access: {
      ...current.authority.access, target: { ...current.authority.access.target, isSelf: true },
    } } });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    for (const access of [{ modeVersion: 0 }, { resultVersion: 0 }]) {
      ports.readCurrent.mockResolvedValueOnce({ ...current, authority: { ...current.authority, access: {
        ...current.authority.access, ...access,
      } } });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    }
    expect(ports.readApprovalInventory).not.toHaveBeenCalled();
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
  });

  it('does not interpret unproved coverage as zero and only admits an explicitly complete empty window', async () => {
    const { ports, approved } = approvedFixture([]);
    ports.readApprovalInventory.mockResolvedValueOnce({ ...approved, coverage: 'unproved' });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toMatchObject({
      status: 'comparison-only', actual: { worked: { seconds: 0 } },
    });
  });

  it.each([
    { from: '2028-01-04' }, { until: '2028-01-09' }, { from: '2028-01-00' },
    { registeredAt: '2028-01-14T00:00:00.000Z' }, { approvedAt: '2028-01-13T00:00:00.000Z' }, { version: 0 },
    { id: 'other-assignment' }, { registeredAt: '2027-12-10T00:00:00.000003Z' },
    { approvedAt: '2028-01-12T00:00:00.000004Z' },

  ])('holds an invalid or ineffective identity record %j without reading sources', async (change) => {
    const { ports, current } = approvedFixture();
    ports.readCurrent.mockResolvedValue({ ...current, pin: { ...current.pin,
      identity: { ...current.pin.identity, assignment: { ...current.pin.identity.assignment, ...change } },
    } });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    expect(ports.readApprovalInventory).not.toHaveBeenCalled();
  });

  it.each([
    { actorAuthorityVersion: 0 }, { actorAuthorityVersion: undefined }, { actorAccountVersion: 0 },
    { actorKey: 'another-actor' }, { employerId: 'another-employer' }, { authorizationDate: '2028-02-30' },
  ])('rejects missing, invalid or unscoped actor authority even when the worker attribution and duty are unchanged: %j', async (change) => {
    const { ports, current } = approvedFixture();
    const pin = { ...current.pin, actorAuthority: { ...current.pin.actorAuthority, ...change } } as typeof current.pin;
    ports.readCurrent.mockResolvedValue({ ...current, pin });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.readApprovalInventory).not.toHaveBeenCalled();
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
  });

  it.each([{ actorAuthorityVersion: 6 }, { employerId: 'other-employer-same-epoch' }])(
    'rejects replayed or unrelated employer approval/source evidence: %j', async (change) => {
      const { ports, observed, approved } = approvedFixture();
      const pin = { ...approved.pin, actorAuthority: { ...approved.pin.actorAuthority, ...change } };
      ports.readApprovalInventory.mockResolvedValueOnce({ ...approved, pin });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
      expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();

      ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, pin });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
      expect(ports.readApprovedSnapshot).toHaveBeenCalledOnce();
    },
  );

  it('pins the worker office/group/binding and exact JST period; current workspace alone is not the binding', async () => {
    const { ports, current, approved, observed } = approvedFixture();
    for (const change of [{ from: '2028-01-02' }, { until: '2028-01-09' }, { bindingVersion: 0 }, { officeId: '' }]) {
      ports.readCurrent.mockResolvedValueOnce({ ...current, pin: { ...current.pin, workerScope: { ...current.pin.workerScope, ...change } } });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    }
    expect(ports.readApprovalInventory).not.toHaveBeenCalled();
    for (const change of [{ officeId: 'other-office' }, { groupId: null }, { bindingVersion: 110 }]) {
      const pin = { ...approved.pin, workerScope: { ...approved.pin.workerScope, ...change } };
      ports.readApprovalInventory.mockResolvedValueOnce({ ...approved, pin });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    }
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
    ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, pin: { ...observed.pin,
      workerScope: { ...observed.pin.workerScope, groupId: 'other-group' },
    } });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
  });

  it('rejects proof reused across grant, mode, result or projection even when the work and actor generations are unchanged', async () => {
    const { ports, approved, observed } = approvedFixture();
    for (const change of [
      { grantVersion: 7 }, { modeVersion: 7 }, { resultVersion: 8 }, { scopeKey: 'other-scope' },
      { projection: 'current' }, { operation: 'attendance-view-own' }, { channel: 'api' },
    ]) {
      const access = { ...approved.access, ...change } as typeof approved.access;
      ports.readApprovalInventory.mockResolvedValueOnce({ ...approved, access });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    }
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
    ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, access: { ...observed.access, grantVersion: 7 } });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
  });

  it('rejects missing duties, mismatched source versions/intervals, pending approvals and a different assignment', async () => {
    const { ports, observed } = approvedFixture();
    const [first, second] = observed.approvedDuties;
    const [source] = first.sources;
    for (const approvedDuties of [
      [second],
      [{ ...first, assignmentId: 'other' }, second],
      [{ ...first, employmentContractId: 'other' }, second],
      [{ ...first, approvalState: 'pending' as never }, second],
      [{ ...first, sources: [{ ...source, sourceRecordVersion: 'record-r2' }] }, second],
      [{ ...first, sources: [{ ...source, approvalVersion: 'approval-r6' }] }, second],
      [{ ...first, sources: [{ ...source, endSecond: source.endSecond - 1 }] }, second],
    ]) {
      ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, approvedDuties });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    }
  });

  it.each([true, false])('suppresses a result/business hold if grant, scope, identity or approval head changes (calendar held=%s)', async (calendarHeld) => {
    const { current: { pin } } = approvedFixture();
    const changedPins = [
      { ...pin, subject: { ...pin.subject, tenantId: 'other' } },
      { ...pin, identity: { ...pin.identity, employment: { ...pin.identity.employment, version: 98 } } },
      { ...pin, actorAuthority: { ...pin.actorAuthority, actorAccountVersion: 106 } },
      { ...pin, workerScope: { ...pin.workerScope, bindingVersion: 110 } },
      { ...pin, identity: { ...pin.identity, incidentVersion: 107 } },
      { ...pin, approvalSnapshotVersion: 'other' },
      // Conflict and removal can leave the original account row intact.
      { ...pin, actorAuthority: { ...pin.actorAuthority, actorAuthorityVersion: 8 } },
      // A date-effective conflict can expire without a new ledger event.
      { ...pin, actorAuthority: { ...pin.actorAuthority, authorizationDate: '2028-01-14' } },
    ];
    for (const updatedPin of [null, ...changedPins]) {
      const { ports, current, observed } = approvedFixture();
      if (calendarHeld) ports.readApprovedSnapshot.mockResolvedValue({ ...observed, snapshot: { ...observed.snapshot,
        calendar: { ...observed.snapshot.calendar, days: [] } } });
      ports.readCurrent.mockResolvedValueOnce(current).mockResolvedValueOnce(updatedPin
        ? { ...current, pin: updatedPin }
        : { ...current, authority: { ...current.authority, grantVersion: current.authority.grantVersion + 1 } });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
      expect(ports.readApprovedSnapshot).toHaveBeenCalledOnce();
    }
  });

  it('does not initiate the source read if the supplemental runtime control is switched off awaiting approval inventory', async () => {
    const { ports, approved } = approvedFixture();
    ports.readApprovalInventory.mockImplementationOnce(async () => {
      ports.isRuntimePermitted.mockReturnValue(false);
      return approved;
    });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toEqual(unavailable);
    expect(ports.readApprovedSnapshot).not.toHaveBeenCalled();
  });
});

describe('A01 required decisions for the current duty', () => {
  it('does not trust a completed summary while a required decision is absent, stale or reused', async () => {
    const { ports, observed, approved } = approvedFixture();
    const [first, second] = approved.approvedDuties;
    const [a, b] = first.decisions;
    for (const decisions of [[a], [b,a], [a,{ ...b, decisionId: a.decisionId }],
      [a,{ ...b, dutyVersion: 'previous' }], [a,{ ...b, dutyId: second.dutyId }]]) {
      const approvedDuties = [{ ...first, decisions }, second];
      ports.readApprovalInventory.mockResolvedValueOnce({ ...approved, approvedDuties });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
    }
    for (const state of ['pending','remanded','withdrawn'] as const) {
      const approvedDuties = [{ ...first, decisions: [a, { ...b, state }] }, second];
      ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, approvedDuties });
      await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
    }
    ports.readApprovedSnapshot.mockResolvedValueOnce({ ...observed, approvedDuties: [
      { ...first, decisions: [a, { ...b, decisionId: 'changed' }] }, second,
    ] });
    await expect(compareApprovedDutyWindow(selection, ports)).resolves.toStrictEqual(unavailable);
    const complete = await compareApprovedDutyWindow(selection, ports);
    expect(complete.status).toBe('comparison-only');
    expect(JSON.stringify(complete)).not.toContain(b.decisionId);
  });
});
