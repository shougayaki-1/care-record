import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compareSyntheticDutyBoundaries, type SyntheticDutyPart } from '../../scripts/testing/overtime-duty-boundary-comparison';

const at = (jst: string) => Date.parse(`${jst}:00+09:00`) / 1_000;
const span = (from: string, to: string) => ({ startSecond: at(from), endSecond: at(to) });
const part = (dutyId: string, dutyStart: string, from: string, to: string,
  kind: SyntheticDutyPart['kind'] = 'work'): SyntheticDutyPart => ({
  dutyId, dutyStartSecond: at(dutyStart), kind, ...span(from, to),
});
const options = {
  coverage: 'complete' as const,
  window: span('2028-12-25T00:00', '2029-01-08T00:00'),
  weekStartsOn: 1 as const,
  nightWindow: { startHour: 22, endHour: 5 },
  dailyLimitSeconds: 8 * 3600,
  weeklyLimitSeconds: 40 * 3600,
};
const start = '2028-12-31T20:00';
const prefix = [25, 26, 27, 28, 29].map((day) =>
  part(`prefix-${day}`, `2028-12-${day}T09:00`, `2028-12-${day}T09:00`,
    `2028-12-${day}T${day === 29 ? '15' : '17'}:00`));
const overnight = [
  part('night-duty', start, start, '2029-01-01T01:00'),
  part('night-duty', start, '2029-01-01T01:00', '2029-01-01T02:00', 'confirmed-break'),
  part('night-duty', start, '2029-01-01T02:00', '2029-01-01T07:00'),
];
const input = { ...options, parts: [...prefix, ...overnight] };
const comparison = () => {
  const result = compareSyntheticDutyBoundaries(input);
  if (result.status !== 'comparison-only') throw new Error(result.reason);
  return result;
};

describe('issue #283 synthetic duty boundary comparison', () => {
  it('preserves duty-day overtime across simultaneous year, month and week boundaries', () => {
    const { startedWeek, calendarWeek, months, dutyParts } = comparison();
    const D = span('2029-01-01T05:00', '2029-01-01T07:00');
    const decU = span('2028-12-31T22:00', '2029-01-01T00:00');
    expect(startedWeek).toMatchObject({
      ruleId: 'comparison-started-week',
      workedByWeek: [{ weekStartSecond: at('2028-12-25T00:00'), seconds: 48 * 3600 }],
      daily: { seconds: 120 * 60, intervals: [D] },
      independentWeekly: { seconds: 480 * 60 },
      dailyWeeklyIntersection: { seconds: 120 * 60, intervals: [D] },
      dailyWeeklyUnion: { seconds: 480 * 60 },
      additionalWeekly: { seconds: 360 * 60, intervals: [
        span('2028-12-31T22:00', '2029-01-01T01:00'), span('2029-01-01T02:00', '2029-01-01T05:00'),
      ] },
      ordinaryOvertimeCandidate: { seconds: 480 * 60 },
    });
    expect(calendarWeek).toMatchObject({
      ruleId: 'comparison-calendar-week',
      workedByWeek: [{ weekStartSecond: at('2028-12-25T00:00'), seconds: 42 * 3600 },
        { weekStartSecond: at('2029-01-01T00:00'), seconds: 6 * 3600 }],
      daily: { seconds: 120 * 60, intervals: [D] },
      independentWeekly: { seconds: 120 * 60, intervals: [decU] },
      dailyWeeklyIntersection: { seconds: 0, intervals: [] },
      dailyWeeklyUnion: { seconds: 240 * 60 },
      additionalWeekly: { seconds: 120 * 60, intervals: [decU] },
      ordinaryOvertimeCandidate: { seconds: 240 * 60 },
    });
    expect(months).toEqual([
      { year: 2028, month: 12, workedSeconds: 42 * 3600, dailySeconds: 0, nightSeconds: 120 * 60,
        confirmedBreakSeconds: 0, startedWeekAdditionalSeconds: 120 * 60, calendarWeekAdditionalSeconds: 120 * 60 },
      { year: 2029, month: 1, workedSeconds: 360 * 60, dailySeconds: 120 * 60, nightSeconds: 240 * 60,
        confirmedBreakSeconds: 60 * 60, startedWeekAdditionalSeconds: 240 * 60, calendarWeekAdditionalSeconds: 0 },
    ]);
    expect(dutyParts.filter((p) => p.dutyId === 'night-duty').every((p) =>
      p.workdayStartSecond === at('2028-12-31T00:00'))).toBe(true);
  });

  it('makes source order and 0時 split irrelevant to all measures and output parts', () => {
    const split = [
      part('night-duty', start, start, '2029-01-01T00:00'),
      part('night-duty', start, '2029-01-01T00:00', '2029-01-01T01:00'),
      ...overnight.slice(1),
    ];
    expect(compareSyntheticDutyBoundaries({ ...options, parts: [...prefix, ...split].reverse() }))
      .toEqual(comparison());
  });

  it('keeps yearly and weekly fixtures separate instead of using payroll assignment for overtime', () => {
    const yearStart = '2026-12-31T20:00';
    const result = compareSyntheticDutyBoundaries({
      ...options, window: span('2026-12-28T00:00', '2027-01-04T00:00'), parts: [
        part('year-duty', yearStart, yearStart, '2027-01-01T01:00'),
        part('year-duty', yearStart, '2027-01-01T01:00', '2027-01-01T02:00', 'confirmed-break'),
        part('year-duty', yearStart, '2027-01-01T02:00', '2027-01-01T07:00'),
      ],
    });
    expect(result).toMatchObject({ status: 'comparison-only', months: [
      { year: 2026, month: 12, workedSeconds: 240 * 60, nightSeconds: 120 * 60, dailySeconds: 0 },
      { year: 2027, month: 1, workedSeconds: 360 * 60, nightSeconds: 240 * 60, dailySeconds: 120 * 60 },
    ] });
  });

  it('applies additional-weekly time only after daily time has been excluded', () => {
    const sunday = '2028-12-31T22:00';
    const result = compareSyntheticDutyBoundaries({ ...options, parts: [...prefix,
      part('week-duty', sunday, sunday, '2029-01-01T02:00'),
      part('week-duty', sunday, '2029-01-01T02:00', '2029-01-01T03:00', 'confirmed-break'),
      part('week-duty', sunday, '2029-01-01T03:00', '2029-01-01T07:00'),
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', startedWeek: {
      workedByWeek: [{ seconds: 46 * 3600 }], daily: { seconds: 0 }, additionalWeekly: {
        seconds: 360 * 60, intervals: [span('2029-01-01T00:00', '2029-01-01T02:00'),
          span('2029-01-01T03:00', '2029-01-01T07:00')],
      },
    }, calendarWeek: { workedByWeek: [{ seconds: 40 * 3600 }, { seconds: 6 * 3600 }],
      daily: { seconds: 0 }, additionalWeekly: { seconds: 0, intervals: [] } } });
  });

  it('rejects incomplete, outside-window or contradictory input without returning a false zero', () => {
    expect(compareSyntheticDutyBoundaries({ ...input, coverage: 'incomplete' }))
      .toEqual({ status: 'incomplete', reason: 'coverage' });
    expect(compareSyntheticDutyBoundaries({ ...input, window: span('2028-12-25T00:00', '2029-01-01T00:00') }))
      .toEqual({ status: 'incomplete', reason: 'work-intervals' });
    expect(compareSyntheticDutyBoundaries({ ...input, parts: [...prefix, ...overnight.slice(1)] }))
      .toEqual({ status: 'incomplete', reason: 'duty' });
    expect(compareSyntheticDutyBoundaries({ ...input, parts: [...input.parts, overnight[1]] }))
      .toEqual({ status: 'incomplete', reason: 'work-intervals' });
    expect(compareSyntheticDutyBoundaries({ ...input, parts: [...prefix, ...overnight.slice(0, 2),
      { ...overnight[2], dutyStartSecond: at('2028-12-31T19:00') }] }))
      .toEqual({ status: 'incomplete', reason: 'duty' });
  });

  it('counts seconds at both night boundaries without treating an unexplained gap as a break', () => {
    const startSecond = at('2028-12-31T22:00') - 15;
    const result = compareSyntheticDutyBoundaries({ ...options, parts: [
      { dutyId: 'short-duty', kind: 'work', dutyStartSecond: startSecond, startSecond, endSecond: startSecond + 30 },
      { dutyId: 'short-duty', kind: 'work', dutyStartSecond: startSecond,
        startSecond: at('2029-01-01T05:00') - 15, endSecond: at('2029-01-01T05:00') + 15 },
    ] });
    expect(result).toMatchObject({ status: 'comparison-only', months: [
      { year: 2028, month: 12, workedSeconds: 30, nightSeconds: 15, confirmedBreakSeconds: 0 },
      { year: 2029, month: 1, workedSeconds: 30, nightSeconds: 15, confirmedBreakSeconds: 0 },
    ] });
  });

  it('distinguishes a complete empty fixture from a missing week and requires the explicit week start', () => {
    const empty = { ...options, parts: [] };
    expect(compareSyntheticDutyBoundaries(empty)).toMatchObject({
      status: 'comparison-only', months: [], startedWeek: { workedByWeek: [], worked: { seconds: 0 } },
    });
    expect(compareSyntheticDutyBoundaries({ ...empty, weekStartsOn: 0 }))
      .toEqual({ status: 'incomplete', reason: 'window' });
    expect(compareSyntheticDutyBoundaries({ ...empty, weekStartsOn: 0,
      window: span('2028-12-24T00:00', '2029-01-07T00:00') }))
      .toMatchObject({ status: 'comparison-only' });
    expect(compareSyntheticDutyBoundaries({ ...empty, coverage: 'incomplete' }))
      .toEqual({ status: 'incomplete', reason: 'coverage' });
  });

  it.each(['Asia/Tokyo', 'UTC', 'America/Los_Angeles'])('is independent of the host timezone %s', (TZ) => {
    const moduleUrl = new URL('../../scripts/testing/overtime-duty-boundary-comparison.ts', import.meta.url).href;
    // Node's native TypeScript loader expects extensions; the app/test compiler resolves these imports itself.
    const child = `import { registerHooks } from 'node:module';
      const url = ${JSON.stringify(moduleUrl)};
      const shimImport = '../../src/features/attendance-v2/comparison-service/kernels/compareDutyBoundaries';
      const kernelUrl = new URL(shimImport + '.ts', url).href;
      const imports = new Set(['./jstBoundaries', './attributedOvertime']);
      registerHooks({ resolve(specifier, context, nextResolve) {
        const known = (context.parentURL === url && specifier === shimImport)
          || (context.parentURL === kernelUrl && imports.has(specifier));
        return nextResolve(known ? specifier + '.ts' : specifier, context);
      } });
      const { compareSyntheticDutyBoundaries } = await import(url);
      console.log(JSON.stringify(compareSyntheticDutyBoundaries(${JSON.stringify(input)})));`;
    const actual = execFileSync(process.execPath, ['--input-type=module', '-e', child], {
      encoding: 'utf8', timeout: 5_000, env: { TZ, NODE_ENV: 'test' },
    });
    expect(JSON.parse(actual)).toEqual(comparison());
  });
});
