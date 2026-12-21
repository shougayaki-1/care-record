import { describe, expect, it } from 'vitest';
import { compareSyntheticOrdinaryOvertime, type SyntheticSpan } from '../../scripts/testing/overtime-v2-synthetic';
import { aggregatePremiumMinutes, type LaborPremiumType } from './laborPremium';

const hour = 3_600;
const startSecond = Date.parse('2026-12-14T00:00:00+09:00') / 1_000;
const day = (i: number) => startSecond + i * 24 * hour;
const span = (i: number, start: number, end: number): SyntheticSpan => ({
  startSecond: day(i) + start * hour,
  endSecond: day(i) + end * hour,
});
const a = (i: number) => [span(i, 9, 12), span(i, 13, 18)];
const b = (i: number) => [span(i, 9, 12), span(i, 13, 20)];
const e = (i: number) => [span(i, 9, 12), span(i, 13, 17)];
const c = (i: number) => [span(i, 9, 11)];
const week = (...work: SyntheticSpan[][]) => ({
  startSecond,
  coverage: 'complete' as const,
  dailyLimitSeconds: 8 * hour,
  weeklyLimitSeconds: 40 * hour,
  days: Array.from({ length: 7 }, (_, i) => ({ startSecond: day(i), work: work[i] ?? [] })),
});
const t03 = [span(0, 9, 14), span(0, 15, 20)];

const measure = (...intervals: SyntheticSpan[]) => ({
  seconds: intervals.reduce((sum, interval) => sum + interval.endSecond - interval.startSecond, 0),
  intervals,
});

describe('issue #241 synthetic-only V2 ordinary overtime', () => {
  it('T01 keeps an exactly eight-hour day outside daily overtime', () => {
    expect(compareSyntheticOrdinaryOvertime(week([span(0, 9, 17)]))).toMatchObject({
      status: 'comparison-only',
      worked: measure(span(0, 9, 17)),
      daily: measure(),
      ordinaryOvertimeCandidate: measure(),
    });
  });

  it('T02 returns the exact extra two hours from a single ten-hour day', () => {
    expect(compareSyntheticOrdinaryOvertime(week([span(0, 9, 19)]))).toMatchObject({
      status: 'comparison-only',
      worked: measure(span(0, 9, 19)),
      daily: measure(span(0, 17, 19)),
      independentWeekly: measure(),
      additionalWeekly: measure(),
      ordinaryOvertimeCandidate: measure(span(0, 17, 19)),
    });
  });

  it('T03/T04 counts two disjoint post-break pieces once, while V1 remains unchanged', () => {
    const expected = {
      status: 'comparison-only',
      worked: measure(...t03),
      daily: measure(span(0, 18, 20)),
      independentWeekly: measure(),
      dailyWeeklyIntersection: measure(),
      dailyWeeklyUnion: measure(span(0, 18, 20)),
      additionalWeekly: measure(),
      ordinaryOvertimeCandidate: measure(span(0, 18, 20)),
    };
    expect(compareSyntheticOrdinaryOvertime(week(t03))).toStrictEqual(expected);
    // T04 supplies the two intervals after subtracting 14–15; this does not
    // exercise or prescribe how production identifies and subtracts breaks.
    const whole = span(0, 9, 20), rest = span(0, 14, 15);
    expect(compareSyntheticOrdinaryOvertime(week([
      { startSecond: whole.startSecond, endSecond: rest.startSecond },
      { startSecond: rest.endSecond, endSecond: whole.endSecond },
    ]))).toStrictEqual(expected);

    const v1: LaborPremiumType = {
      id: 'synthetic-overtime', name: '合成時間外', is_enabled: true, rate: 25,
      calc_method: 'additive', builtin_type: 'overtime',
      night_start_hour: null, night_end_hour: null,
      overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
    };
    const v1Work = t03.map(({ startSecond, endSecond }) => ({
      start_at: new Date(startSecond * 1_000).toISOString(),
      end_at: new Date(endSecond * 1_000).toISOString(),
    }));
    expect(aggregatePremiumMinutes([v1], v1Work)[v1.id]).toBe(240);
    expect(aggregatePremiumMinutes([{ ...v1, overtime_weekly_threshold_hours: null }], v1Work)[v1.id]).toBe(120);
  });

  it('T05/R10 is invariant under reordering and splitting across the overtime boundary', () => {
    const canonical = compareSyntheticOrdinaryOvertime(week(t03));
    expect(compareSyntheticOrdinaryOvertime(week([...t03].reverse()))).toStrictEqual(canonical);
    expect(compareSyntheticOrdinaryOvertime(week([
      span(0, 19, 20), span(0, 11, 14), span(0, 17, 19), span(0, 9, 11), span(0, 15, 17),
    ]))).toStrictEqual(canonical);
  });

  it('T47 keeps planned and actual comparison results separate', () => {
    const planned = week(t03);
    const actual = week([span(0, 9, 19)]);
    const plannedResult = compareSyntheticOrdinaryOvertime(planned);
    const actualResult = compareSyntheticOrdinaryOvertime(actual);
    expect(plannedResult).toMatchObject({
      status: 'comparison-only', worked: { seconds: 600 * 60 },
      ordinaryOvertimeCandidate: measure(span(0, 18, 20)),
    });
    expect(actualResult).toMatchObject({
      status: 'comparison-only', worked: { seconds: 600 * 60 },
      ordinaryOvertimeCandidate: measure(span(0, 17, 19)),
    });
  });

  it('T52 recomputes a copy of the same fixture without mutating it', () => {
    const input = week(t03.map(interval => ({ ...interval })));
    const original = structuredClone(input);
    const first = compareSyntheticOrdinaryOvertime(input);
    const repeated = compareSyntheticOrdinaryOvertime(structuredClone(original));
    expect(first).toMatchObject({
      status: 'comparison-only',
      ordinaryOvertimeCandidate: measure(span(0, 18, 20)),
    });
    expect(repeated).toStrictEqual(first);
    expect(input).toStrictEqual(original);
  });

  it('T13 has no extra time at exactly 40 hours', () => {
    expect(compareSyntheticOrdinaryOvertime(week(a(0), a(1), a(2), a(3), a(4)))).toMatchObject({
      status: 'comparison-only', worked: { seconds: 40 * hour }, daily: measure(),
      independentWeekly: measure(), dailyWeeklyIntersection: measure(), dailyWeeklyUnion: measure(),
      additionalWeekly: measure(), ordinaryOvertimeCandidate: measure(),
    });
  });

  it('T14 all extra hours begin at the first second of Saturday', () => {
    const extra = measure(span(5, 9, 11));
    expect(compareSyntheticOrdinaryOvertime(week(a(0), a(1), a(2), a(3), a(4), c(5)))).toMatchObject({
      status: 'comparison-only', daily: measure(), independentWeekly: extra, dailyWeeklyIntersection: measure(),
      dailyWeeklyUnion: extra, additionalWeekly: extra, ordinaryOvertimeCandidate: extra,
    });
  });

  it('T15 distinguishes independent weekly Friday time from additional weekly Saturday time', () => {
    const mon = span(0, 18, 20), fri = span(4, 16, 18), sat = span(5, 9, 11);
    expect(compareSyntheticOrdinaryOvertime(week(b(0), a(1), a(2), a(3), a(4), c(5)))).toMatchObject({
      status: 'comparison-only', daily: measure(mon), independentWeekly: measure(fri, sat),
      dailyWeeklyIntersection: measure(), dailyWeeklyUnion: measure(mon, fri, sat),
      additionalWeekly: measure(sat), ordinaryOvertimeCandidate: measure(mon, sat),
    });
  });

  it('T16 gives the same candidate total as T15 but the exact intervals differ', () => {
    expect(compareSyntheticOrdinaryOvertime(week(a(0), a(1), a(2), a(3), c(4), b(5)))).toMatchObject({
      status: 'comparison-only', daily: measure(span(5, 18, 20)), independentWeekly: measure(span(5, 16, 20)),
      dailyWeeklyIntersection: measure(span(5, 18, 20)), dailyWeeklyUnion: measure(span(5, 16, 20)),
      additionalWeekly: measure(span(5, 16, 18)), ordinaryOvertimeCandidate: measure(span(5, 16, 20)),
    });
  });

  it('T17 keeps the Monday daily excess even below the weekly threshold', () => {
    const mon = measure(span(0, 18, 20));
    expect(compareSyntheticOrdinaryOvertime(week(b(0), e(1), e(2), e(3), e(4)))).toMatchObject({
      status: 'comparison-only', worked: { seconds: 38 * hour }, daily: mon, independentWeekly: measure(),
      dailyWeeklyIntersection: measure(), dailyWeeklyUnion: mon, additionalWeekly: measure(),
      ordinaryOvertimeCandidate: mon,
    });
  });

  it('T18 excludes the Saturday break from every result and attributes the last two hours only to daily', () => {
    expect(compareSyntheticOrdinaryOvertime(week(a(0), a(1), a(2), a(3), a(4), b(5)))).toMatchObject({
      status: 'comparison-only', daily: measure(span(5, 18, 20)), independentWeekly: measure(...b(5)),
      dailyWeeklyIntersection: measure(span(5, 18, 20)), dailyWeeklyUnion: measure(...b(5)),
      additionalWeekly: measure(...a(5)), ordinaryOvertimeCandidate: measure(...b(5)),
    });
  });

  it('keeps exact seconds without rounding, including a non-minute threshold', () => {
    const baseline = week([span(0, 9, 17)]);
    const tail = { startSecond: day(0) + 17 * hour - 15, endSecond: day(0) + 17 * hour };
    expect(compareSyntheticOrdinaryOvertime({
      ...baseline, dailyLimitSeconds: 8 * hour - 15,
    })).toMatchObject({ status: 'comparison-only', daily: measure(tail), ordinaryOvertimeCandidate: measure(tail) });
  });

  it('distinguishes missing coverage or a missing/duplicate day from verified zero work', () => {
    const baseline = week();
    expect(compareSyntheticOrdinaryOvertime(baseline)).toMatchObject({
      status: 'comparison-only', worked: measure(), ordinaryOvertimeCandidate: measure(),
    });
    expect(compareSyntheticOrdinaryOvertime({ ...baseline, coverage: 'incomplete' })).toStrictEqual({
      status: 'incomplete', reason: 'coverage',
    });
    for (const days of [baseline.days.slice(0, 6), [baseline.days[1], ...baseline.days.slice(1)]]) {
      expect(compareSyntheticOrdinaryOvertime({ ...baseline, days })).toStrictEqual({
        status: 'incomplete', reason: 'day-boundaries',
      });
    }
  });

  it.each([
    { kind: 'overlap', work: [span(0, 8, 13), span(0, 11, 16)] },
    { kind: 'duplicate', work: [span(0, 8, 13), span(0, 8, 13)] },
    { kind: 'crosses day boundary', work: [span(0, 23, 25)] },
    { kind: 'negative length', work: [span(0, 12, 11)] },
    { kind: 'zero length', work: [span(0, 11, 11)] },
    { kind: 'non-integer timestamp', work: [{ startSecond: NaN, endSecond: day(0) + hour }] },
  ])('rejects $kind without returning a total', ({ work }) => {
    expect(compareSyntheticOrdinaryOvertime(week(work))).toStrictEqual({
      status: 'incomplete', reason: 'work-intervals',
    });
  });

  it.each([-1, NaN, Infinity, 8.5])('rejects an invalid threshold (%s) without treating it as zero', (threshold) => {
    expect(compareSyntheticOrdinaryOvertime({ ...week(), weeklyLimitSeconds: threshold })).toStrictEqual({
      status: 'incomplete', reason: 'thresholds',
    });
  });
});
