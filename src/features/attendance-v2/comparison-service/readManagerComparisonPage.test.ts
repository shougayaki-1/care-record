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
function decemberWeek(groups: Array<{ range: Range; work?: Range[]; tasks?: Range[]; breaks?: Range[] }>, observed?: Range[]) {
  const { authority, snapshot } = fixture();
  const subject = { ...selection.subject, staffId: 'TEST-001' };
  const current = { ...selection, subject, window: span('2026-12-13T00:00', '2026-12-20T00:00') };
  const binding = { ...caseBinding, selection: current };
  const duties = groups.map(({ range, work = [range], tasks = [], breaks = [] }, index) => ({
    id: 'private-duty-' + index, revision: 'private-version', subject, span: range,
    evidence: [
      ...tasks.map((part, i) => ({ ...part, kind: 'confirmed-task' as const, reference: 'private-task-' + index + '-' + i })),
      ...work.map((part, i) => ({ ...part, kind: 'confirmed-attendance' as const, reference: 'private-work-' + index + '-' + i })),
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

  it.each([
    { id: 'T01', extraSeconds: 0 },
    { id: 'T02', extraSeconds: 7200 },
    { id: 'T11', extraSeconds: 30 },
  ])('$id keeps exact daily seconds beyond 17:00 without minute rounding', async ({ extraSeconds }) => {
    const limit = at('2026-12-14T17:00');
    const endSecond = limit + extraSeconds;
    const range = { startSecond: at('2026-12-14T09:00'), endSecond };
    const result = await decemberWeek([{ range }]);
    const daily = { seconds: extraSeconds, intervals: extraSeconds ? [{ startSecond: limit, endSecond }] : [] };
    const empty = { seconds: 0, intervals: [] };
    const lane = { ...daily, daily, additionalWeekly: empty, independentWeekly: empty,
      dailyWeeklyIntersection: empty, dailyWeeklyUnion: daily };
    expect(result).toMatchObject({
      status: 'anonymous-comparison', intervals: [{ kind: 'confirmed-work', ...range }],
      referenceComparison: { startedWeek: lane, calendarWeek: lane },
    });
  });

  it('R10 preserves 18–20 overtime across five out-of-order parts including a split at 19:00', async () => {
    const monday = (start: string, end: string) => span('2026-12-14T' + start + ':00', '2026-12-14T' + end + ':00');
    const canonical = await decemberWeek([{ range: monday('09', '14') }, { range: monday('15', '20') }]);
    const split = await decemberWeek([{
      range: monday('09', '20'), breaks: [monday('14', '15')], work: [
        monday('19', '20'), monday('11', '14'), monday('17', '19'), monday('09', '11'), monday('15', '17'),
      ],
    }]);
    if (canonical.status !== 'anonymous-comparison' || split.status !== 'anonymous-comparison') {
      throw new Error('expected both shapes to be comparable');
    }
    expect(split.referenceComparison).toStrictEqual(canonical.referenceComparison);
    expect(measure(...split.intervals.filter(part => part.kind === 'confirmed-work')).seconds).toBe(36000);
    expect(split.intervals.filter(part => part.kind === 'confirmed-break')).toMatchObject([monday('14', '15')]);
    expect(split.referenceComparison.startedWeek.daily).toStrictEqual({ seconds: 7200, intervals: [monday('18', '20')] });
  });

  const mon = span('2026-12-14T18:00', '2026-12-14T20:00');
  const fri = span('2026-12-18T16:00', '2026-12-18T18:00');
  const satAM = span('2026-12-19T09:00', '2026-12-19T11:00');
  const satPM = span('2026-12-19T16:00', '2026-12-19T20:00');
  const satDaily = span('2026-12-19T18:00', '2026-12-19T20:00');
  const satMorning = span('2026-12-19T09:00', '2026-12-19T12:00');
  const satWork = [satMorning, span('2026-12-19T13:00', '2026-12-19T20:00')];
  const measure = (...intervals: Range[]) => ({
    intervals, seconds: intervals.reduce((sum, part) => sum + part.endSecond - part.startSecond, 0),
  });
  const empty = measure();

  it.each([
    { id: 'T13', sequence: 'AAAAA', workedHours: 40, daily: empty, weekly: empty, overlap: empty,
      union: empty, additional: empty, candidate: empty },
    { id: 'T14', sequence: 'AAAAAC', workedHours: 42, daily: empty, weekly: measure(satAM), overlap: empty,
      union: measure(satAM), additional: measure(satAM), candidate: measure(satAM) },
    { id: 'T15', sequence: 'BAAAAC', workedHours: 44, daily: measure(mon), weekly: measure(fri, satAM), overlap: empty,
      union: measure(mon, fri, satAM), additional: measure(satAM), candidate: measure(mon, satAM) },
    { id: 'T16', sequence: 'AAAACB', workedHours: 44, daily: measure(satDaily), weekly: measure(satPM), overlap: measure(satDaily),
      union: measure(satPM), additional: measure(span('2026-12-19T16:00', '2026-12-19T18:00')), candidate: measure(satPM) },
    { id: 'T17', sequence: 'BEEEE', workedHours: 38, daily: measure(mon), weekly: empty, overlap: empty,
      union: measure(mon), additional: empty, candidate: measure(mon) },
    { id: 'T18', sequence: 'AAAAAB', workedHours: 50, daily: measure(satDaily), weekly: measure(...satWork), overlap: measure(satDaily),
      union: measure(...satWork), additional: measure(satMorning, span('2026-12-19T13:00', '2026-12-19T18:00')),
      candidate: measure(...satWork) },
  ])('$id projects reference and candidate intervals independently for $sequence', async ({
    sequence, workedHours, daily, weekly, overlap, union, additional, candidate,
  }) => {
    const endTimes: Record<string, string> = { A: '18:00', B: '20:00', C: '11:00', E: '17:00' };
    const result = await decemberWeek(Array.from(sequence, (kind, index) => {
      const day = '2026-12-' + (index + 14);
      const range = span(day + 'T09:00', day + 'T' + endTimes[kind]);
      return { range, breaks: kind === 'C' ? [] : [span(day + 'T12:00', day + 'T13:00')] };
    }));
    if (result.status !== 'anonymous-comparison') throw new Error('expected a comparison');
    const work = result.intervals.filter(part => part.kind === 'confirmed-work');
    expect(measure(...work).seconds).toBe(workedHours * 3600);
    const expected = { ...candidate, daily, additionalWeekly: additional, independentWeekly: weekly,
      dailyWeeklyIntersection: overlap, dailyWeeklyUnion: union };
    expect(result.referenceComparison).toStrictEqual({
      startedWeek: expected, calendarWeek: expected, v1: { status: 'not-observed' },
    });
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

describe('daily reconciliation warnings', () => {
  const day = (a: string, b: string) => ({ startSecond: at('2026-12-14T' + a), endSecond: Date.parse('2026-12-14T' + b + '+09:00') / 1000 });
  it.each([
    ['T01', '17:00', 0, 2700], ['T02/T34', '19:00', 7200, 3600],
    ['T11', '17:00:30', 30, 3600], ['six hours', '15:00', 0, 0],
  ] as const)('%s keeps exact work without inventing a break', async (_, end, excess, shortage) => {
    const range = day('09:00', end);
    const view = await decemberWeek([{ range }]);
    if (view.status !== 'anonymous-comparison') throw Error('missing comparison');
    expect(view.intervals).toMatchObject([{ ...range, kind: 'confirmed-work' }]);
    expect(view.referenceComparison.startedWeek.daily.seconds).toBe(excess);
    expect(view.warnings?.shortages[0]?.seconds ?? 0).toBe(shortage);
  });
  it.each([
    ['T06', '08:00', '13:00', '11:00', '16:00', 120, 480],
    ['T07', '09:00', '14:00', '09:00', '14:00', 300, 300],
  ] as const)('%s counts two references once and warns anonymously', async (_, a,b,c,d, overlap, minutes) => {
    const range = day(a,d);
    const view = await decemberWeek([{ range, tasks: [day(a,b),day(c,d)] }]);
    if (view.status !== 'anonymous-comparison') throw Error('missing comparison');
    expect(view.warnings?.overlap).toBe(overlap * 60);
    expect(view.intervals.reduce((s,r) => s+r.endSecond-r.startSecond,0)).toBe(minutes*60);
    expect(view.referenceComparison.startedWeek.daily.seconds).toBe(0);
    expect(JSON.stringify(view)).not.toContain('private-');
  });
  it('T09 excludes the interruption from rest only', async () => {
    const view = await decemberWeek([{ range: day('09:00','18:00'), breaks: [day('12:00','13:00')],
      tasks: [day('12:15','12:30')] }]);
    if (view.status !== 'anonymous-comparison') throw Error('missing comparison');
    expect(view.warnings).toMatchObject({ interrupted: 900, shortages: [{ seconds: 900 }] });
    expect(view.referenceComparison.startedWeek.daily.seconds).toBe(900);
    expect(view.intervals.reduce((s,r) => s+(r.kind === 'confirmed-work' ? r.endSecond-r.startSecond : 0),0)).toBe(495*60);
  });
});
