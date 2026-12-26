import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttendanceComparisonAuthority, AttendanceComparisonSelection, AttendanceComparisonSnapshot } from './compareAttendanceWindow';
import { readManagerComparisonPage } from './readManagerComparisonPage';

const unavailable = { status: 'unavailable' };
const comparisonKey = 'synthetic-opaque-case-r1';
const at = (value: string) => Date.parse(value + ':00+09:00') / 1000;
const span = (a: string, b: string) => ({ startSecond: at(a), endSecond: at(b) });
const selection: AttendanceComparisonSelection = {
  read: { actorKey: 'private-manager', scopeKey: 'private-scope-epoch', channel: 'web', capability: 'view-detail', projection: 'comparison' },
  subject: { tenantId: 'private-tenant', organizationId: 'private-office', employerId: 'private-employer', staffId: 'private-worker' },
  window: span('2028-01-03T00:00', '2028-01-10T00:00'),
};

const caseBinding = { caseKey: comparisonKey, selection, caseVersion: 8 };
beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

function fixture() {
  const duty = { id: 'private-duty-id', revision: 'private-duty-r3', span: span('2028-01-03T09:00', '2028-01-03T19:00') };
  const work = { ...duty, subject: selection.subject, evidence: [
    { ...duty.span, kind: 'confirmed-attendance' as const, reference: 'private-confirmation' },
    { ...span('2028-01-03T12:00', '2028-01-03T13:00'), kind: 'confirmed-break' as const, reference: 'private-break' },
  ] };
  const authority: AttendanceComparisonAuthority = {
    selection, grantVersion: 4, employerCoverage: 'verified_for_this_single_office',
    access: { selection: selection.read, mode: 'comparison', modeVersion: 9, resultVersion: 6,
      actor: { active: true, officeMembership: true, grants: ['view-detail'] },
      target: { tenantMatches: true, sameOffice: true, isSelf: false } },
    dependencies: { targetKey: selection.read.scopeKey,
      version: { input: 'private-input', rule: 'private-rule', calculation: 'private-calculation', output: 'private-output', stateEpoch: 'private-epoch' },
      requiredKeys: ['work'], evidence: [{ kind: 'complete', key: 'work', revision: 'private-snapshot' }] },
    dutyInventory: [duty], calendar: {
      employerId: selection.subject.employerId, workerId: selection.subject.staffId, calendarRevision: 'private-calendar',
      scheduleRevision: 'private-plan', ruleRevision: 'private-rule',
    },
    workRule: { kind: 'ordinary', input: { weekStartsOn: 1, nightWindow: { startHour: 22, endHour: 5 },
      dailyLimitSeconds: 28800, weeklyLimitSeconds: 144000 } },
    legacyRevision: 'private-legacy',
  };
  const snapshot: AttendanceComparisonSnapshot = {
    selection, dependencies: authority.dependencies, actual: { state: 'confirmed_actual_only', duties: [work] },
    calendar: { scope: authority.calendar, state: 'approved', adjustments: [], days: [{
      dateJst: '2028-01-03', evidenceRef: 'private-day', basis: 'fixed_weekday', statutoryHoliday: false,
      scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false,
    }] },
    legacy: { revision: 'private-legacy', inputRevision: 'private-input', overtime: [span('2028-01-03T17:00', '2028-01-03T18:00')] },
  };
  return { authority, snapshot };
}

function provider({ authority, snapshot } = fixture()) {
  return {
    resolveCase: vi.fn().mockResolvedValue(caseBinding),
    readCaseAuthority: vi.fn().mockResolvedValue({ binding: caseBinding, authority }),
    readCaseSnapshot: vi.fn().mockResolvedValue({ binding: caseBinding, snapshot }),
  };
}

type Range = ReturnType<typeof span>;

// #281 §5 uses the JST week starting Sunday, a confirmed record for TEST-001,
// 8/40 hour thresholds and a statutory Sunday off.
function decemberWeek(groups: Array<{ range: Range; breaks?: Range[] }>, observed?: Range[]) {
  const { authority, snapshot } = fixture();
  const subject = { ...selection.subject, staffId: 'TEST-001' };
  const current = { ...selection, subject, window: span('2026-12-13T00:00', '2026-12-20T00:00') };
  const binding = { ...caseBinding, selection: current };
  const duties = groups.map(({ range, breaks = [] }, index) => ({
    id: 'private-duty-' + index, revision: 'private-version', subject, span: range,
    evidence: [
      { ...range, kind: 'confirmed-attendance' as const, reference: 'private-work-' + index },
      ...breaks.map((part, i) => ({ ...part, kind: 'confirmed-break' as const, reference: 'private-break-' + index + '-' + i })),
    ],
  }));
  const calendar = { ...authority.calendar, workerId: subject.staffId };
  const days = Array.from({ length: 7 }, (_, i) => ({
    ...snapshot.calendar.days[0], dateJst: '2026-12-' + (13 + i), evidenceRef: 'private-day-' + i, statutoryHoliday: i === 0,
  }));
  const facts: AttendanceComparisonAuthority = {
    ...authority, selection: current, calendar, dutyInventory: duties.map(({ id, revision, span }) => ({ id, revision, span })),
    workRule: { kind: 'ordinary', input: { weekStartsOn: 0, nightWindow: { startHour: 22, endHour: 5 },
      dailyLimitSeconds: 28800, weeklyLimitSeconds: 144000 } },
  };
  const data: AttendanceComparisonSnapshot = {
    ...snapshot, selection: current, actual: { ...snapshot.actual, duties },
    calendar: { ...snapshot.calendar, scope: calendar, days },
    legacy: observed ? { ...snapshot.legacy!, overtime: observed } : undefined,
  };
  return readManagerComparisonPage(comparisonKey, {
    resolveCase: async () => binding,
    readCaseAuthority: async () => ({ binding, authority: facts }),
    readCaseSnapshot: async () => ({ binding, snapshot: data }),
  });
}

describe('manager comparison page DTO', () => {
  it('defaults unavailable and never substitutes self, aggregate, legacy role or cross-office access', async () => {
    const { authority } = fixture();
    const ports = provider();
    await expect(readManagerComparisonPage(comparisonKey)).resolves.toStrictEqual(unavailable);
    await expect(readManagerComparisonPage('bad', ports)).resolves.toStrictEqual(unavailable);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.resolveCase).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    for (const access of [
      { ...authority.access, actor: { ...authority.access.actor, grants: ['view-own'] as const } },
      { ...authority.access, actor: { ...authority.access.actor, grants: ['view-employer-total'] as const } },
      { ...authority.access, target: { ...authority.access.target, sameOffice: false } },
      { ...authority.access, mode: 'formal' as const },
    ]) {
      ports.readCaseAuthority.mockResolvedValueOnce({ binding: caseBinding, authority: { ...authority, access } });
      await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    }
    expect(ports.readCaseSnapshot).not.toHaveBeenCalled();
  });

  it('shows an evidence hold only after rechecking the grant and the case in the same authenticated read', async () => {
    const { authority, snapshot } = fixture();
    const current = { ...authority, employerCoverage: 'unresolved' as const };
    const ports = provider({ authority: current, snapshot });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual({ status: 'held', reason: 'coverage' });
    expect(ports.readCaseAuthority).toHaveBeenCalledTimes(2);
    expect(ports.readCaseSnapshot).not.toHaveBeenCalled();
    ports.readCaseAuthority
      .mockResolvedValueOnce({ binding: caseBinding, authority: current })
      .mockResolvedValueOnce({ binding: caseBinding, authority: { ...current, grantVersion: 5 } });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
  });

  it('projects anonymous evidence and distinguishes equal totals with different overtime intervals', async () => {
    const ports = provider();
    const result = await readManagerComparisonPage(comparisonKey, ports);
    const daily = { seconds: 3600, intervals: [span('2028-01-03T18:00', '2028-01-03T19:00')] };
    const empty = { seconds: 0, intervals: [] };
    const lane = { ...daily, daily, additionalWeekly: empty, independentWeekly: empty,
      dailyWeeklyIntersection: empty, dailyWeeklyUnion: daily };
    expect(result).toStrictEqual({
      status: 'anonymous-comparison', intervals: [
        { kind: 'confirmed-work', ...span('2028-01-03T09:00', '2028-01-03T12:00') },
        { kind: 'confirmed-break', ...span('2028-01-03T12:00', '2028-01-03T13:00') },
        { kind: 'confirmed-work', ...span('2028-01-03T13:00', '2028-01-03T19:00') },
      ].map((interval, index) => ({ ...interval, key: `comparison-interval-${index}` })),
      referenceComparison: {
        startedWeek: lane, calendarWeek: lane,
        v1: { status: 'reference-only', observation: {
          seconds: 3600, intervals: [span('2028-01-03T17:00', '2028-01-03T18:00')],
        }, relation: { startedWeek: 'different', calendarWeek: 'different' } },
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/private-|synthetic-opaque|caseVersion|grantVersion|revision|payroll/);
    expect(ports.resolveCase).toHaveBeenCalledExactlyOnceWith(comparisonKey);
    expect(ports.readCaseAuthority.mock.calls).toEqual([[comparisonKey, selection], [comparisonKey, selection]]);
    expect(ports.readCaseSnapshot).toHaveBeenCalledExactlyOnceWith(comparisonKey, selection);
    expect(ports.readCaseAuthority.mock.invocationCallOrder[0]).toBeLessThan(ports.readCaseSnapshot.mock.invocationCallOrder[0]);
    expect(ports.readCaseSnapshot.mock.invocationCallOrder[0]).toBeLessThan(ports.readCaseAuthority.mock.invocationCallOrder[1]);
  });

  it('T03/T04/T05 project the same two overtime hours for split, confirmed break and reversed evidence', async () => {
    const first = span('2026-12-14T09:00', '2026-12-14T14:00');
    const last = span('2026-12-14T15:00', '2026-12-14T20:00');
    const daily = { seconds: 7200, intervals: [span('2026-12-14T18:00', '2026-12-14T20:00')] };
    const empty = { seconds: 0, intervals: [] };
    const lane = { ...daily, daily, additionalWeekly: empty, independentWeekly: empty,
      dailyWeeklyIntersection: empty, dailyWeeklyUnion: daily };
    for (const groups of [
      [{ range: first }, { range: last }],
      [{ range: span('2026-12-14T09:00', '2026-12-14T20:00'), breaks: [span('2026-12-14T14:00', '2026-12-14T15:00')] }],
      [{ range: last }, { range: first }],
    ]) {
      const result = await decemberWeek(groups);
      if (result.status !== 'anonymous-comparison') throw new Error('expected a comparison');
      expect(result.referenceComparison).toStrictEqual({ startedWeek: lane, calendarWeek: lane, v1: { status: 'not-observed' } });
      expect(result.intervals.filter(row => row.kind === 'confirmed-work')).toMatchObject([first, last]);
      expect(result.intervals.filter(row => row.kind === 'confirmed-break')).toHaveLength(groups.length === 1 ? 1 : 0);
    }
  });

  it('holds the whole projection above the 400 displayed intervals, counting reference intervals too', async () => {
    // 99 duty parts, 49 D + 49 union + 49 candidate per lane, and 7 or 8 V1 observations.
    const threshold = at('2026-12-14T17:00');
    const range = { startSecond: at('2026-12-14T09:00'), endSecond: threshold + 98 };
    const breaks = Array.from({ length: 49 }, (_, i) => ({
      startSecond: threshold + 2 * i, endSecond: threshold + 2 * i + 1,
    }));
    const observed = breaks.slice(0, 8).map(part => ({ startSecond: part.endSecond, endSecond: part.endSecond + 1 }));
    await expect(decemberWeek([{ range, breaks }], observed.slice(0, 7))).resolves.toMatchObject({
      status: 'anonymous-comparison', referenceComparison: { startedWeek: { daily: { seconds: 49 } } },
    });
    await expect(decemberWeek([{ range, breaks }], observed)).resolves.toStrictEqual({ status: 'held', reason: 'range' });
  });

  it.each(['BAAAAC', 'AAAACB'])('projects the different reference intervals and same candidate total for %s (T15/T16)', async sequence => {
    const days = Array.from(sequence, (_, i) => '2026-12-' + (i + 14));
    const result = await decemberWeek(days.map((day, index) => {
      const kind = sequence[index];
      const range = span(day + 'T09:00', day + (kind === 'C' ? 'T11:00' : kind === 'B' ? 'T20:00' : 'T18:00'));
      return { range, breaks: kind === 'C' ? [] : [span(day + 'T12:00', day + 'T13:00')] };
    }));
    const t15 = sequence === 'BAAAAC';
    const daily = span(days[t15 ? 0 : 5] + 'T18:00', days[t15 ? 0 : 5] + 'T20:00');
    const saturdayMorning = span(days[5] + 'T09:00', days[5] + 'T11:00');
    const saturdayAfternoon = span(days[5] + 'T16:00', days[5] + 'T20:00');
    const weekly = t15 ? [span(days[4] + 'T16:00', days[4] + 'T18:00'), saturdayMorning] : [saturdayAfternoon];
    const expected = {
      seconds: 14400, intervals: t15 ? [daily, saturdayMorning] : [saturdayAfternoon],
      daily: { seconds: 7200, intervals: [daily] },
      additionalWeekly: { seconds: 7200, intervals: [t15 ? saturdayMorning : span(days[5] + 'T16:00', days[5] + 'T18:00')] },
      independentWeekly: { seconds: 14400, intervals: weekly },
      dailyWeeklyIntersection: t15 ? { seconds: 0, intervals: [] } : { seconds: 7200, intervals: [daily] },
      dailyWeeklyUnion: t15 ? { seconds: 21600, intervals: [daily, ...weekly] } : { seconds: 14400, intervals: weekly },
    };
    expect(result).toMatchObject({ status: 'anonymous-comparison', referenceComparison: {
      startedWeek: expected, calendarWeek: expected, v1: { status: 'not-observed' },
    } });
    expect(JSON.stringify(result)).not.toMatch(/TEST-001|private-|synthetic-opaque|caseVersion|grantVersion|revision|payroll/);
  });

  it('distinguishes missing or stale legacy observations from a verified empty V1 result', async () => {
    const { authority, snapshot } = fixture();
    const ports = provider({ authority, snapshot: { ...snapshot, legacy: undefined } });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toMatchObject({
      status: 'anonymous-comparison', referenceComparison: { v1: { status: 'not-observed' } },
    });
    ports.readCaseSnapshot.mockResolvedValueOnce({
      binding: caseBinding, snapshot: { ...snapshot, legacy: { ...snapshot.legacy!, revision: 'stale-v1' } },
    });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toMatchObject({
      status: 'anonymous-comparison', referenceComparison: { v1: { status: 'not-observed' } },
    });
    ports.readCaseSnapshot.mockResolvedValueOnce({
      binding: caseBinding, snapshot: { ...snapshot, legacy: { ...snapshot.legacy!, overtime: [] } },
    });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toMatchObject({
      status: 'anonymous-comparison', referenceComparison: { v1: {
        status: 'reference-only', observation: { seconds: 0, intervals: [] },
        relation: { startedWeek: 'different', calendarWeek: 'different' },
      } },
    });
    ports.readCaseSnapshot.mockResolvedValueOnce({
      binding: caseBinding, snapshot: { ...snapshot, legacy: {
        ...snapshot.legacy!, overtime: [span('2028-01-03T18:00', '2028-01-03T19:00')],
      } },
    });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toMatchObject({
      status: 'anonymous-comparison', referenceComparison: { v1: { relation: { startedWeek: 'equal', calendarWeek: 'equal' } } },
    });
  });

  it('does not use a selected case until its key, case version and scope are observed in the authority read', async () => {
    const { authority } = fixture();
    const ports = provider();
    ports.resolveCase.mockResolvedValueOnce({ ...caseBinding, caseKey: 'different-case-token' });
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.readCaseAuthority).not.toHaveBeenCalled();

    for (const binding of [
      { ...caseBinding, caseKey: 'different-case-token' },
      { ...caseBinding, caseVersion: 9 },
      { ...caseBinding, selection: { ...selection, read: { ...selection.read, actorKey: 'other-manager' } } },
      { ...caseBinding, selection: { ...selection, read: { ...selection.read, scopeKey: 'other-scope' } } },
    ]) {
      ports.readCaseAuthority.mockResolvedValueOnce({ binding, authority });
      await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    }
    expect(ports.readCaseSnapshot).not.toHaveBeenCalled();
  });

  it('does not expose a snapshot bound to another case, version or window even with the same grant', async () => {
    const { snapshot } = fixture();
    const ports = provider();
    for (const binding of [
      { ...caseBinding, caseKey: 'different-case-token' },
      { ...caseBinding, caseVersion: 9 },
      { ...caseBinding, selection: { ...selection, window: span('2028-01-10T00:00', '2028-01-17T00:00') } },
    ]) {
      ports.readCaseSnapshot.mockResolvedValueOnce({ binding, snapshot });
      await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    }
    expect(ports.readCaseAuthority).toHaveBeenCalledTimes(3);
  });

  it('exposes neither results nor hold after a changed case or revoked grant at the final read', async () => {
    const { authority, snapshot } = fixture();
    for (const before of [authority, { ...authority, employerCoverage: 'unresolved' as const }]) {
      const ports = provider({ authority: before, snapshot });
      for (const after of [
        { binding: { ...caseBinding, caseVersion: 9 }, authority: before },
        { binding: { ...caseBinding, selection: { ...selection, subject: { ...selection.subject, staffId: 'other-worker' } } }, authority: before },
        { binding: caseBinding, authority: { ...before, grantVersion: 5 } },
        { binding: caseBinding, authority: { ...before, access: {
          ...before.access, actor: { ...before.access.actor, grants: [] },
        } } },
        null,
      ]) {
        ports.readCaseAuthority.mockResolvedValueOnce({ binding: caseBinding, authority: before }).mockResolvedValueOnce(after);
        await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
      }
    }
  });

  it('stops before starting the next read when the runtime becomes OFF', async () => {
    const { authority, snapshot } = fixture();
    const stop = <T>(result: T) => async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return result;
    };
    const ports = provider();
    ports.resolveCase.mockImplementationOnce(stop(caseBinding));
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.readCaseAuthority).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    ports.readCaseAuthority.mockImplementationOnce(stop({ binding: caseBinding, authority }));
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.readCaseSnapshot).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    ports.readCaseSnapshot.mockImplementationOnce(stop({ binding: caseBinding, snapshot }));
    ports.readCaseAuthority.mockClear();
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
    expect(ports.readCaseAuthority).toHaveBeenCalledTimes(1);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    ports.readCaseAuthority.mockResolvedValueOnce({ binding: caseBinding, authority })
      .mockImplementationOnce(stop({ binding: caseBinding, authority }));
    await expect(readManagerComparisonPage(comparisonKey, ports)).resolves.toStrictEqual(unavailable);
  });
});
