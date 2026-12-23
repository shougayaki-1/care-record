import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { splitSyntheticJstBoundaries, type SyntheticWeekStartsOn } from '../../scripts/testing/overtime-jst-boundaries';

const time = (jst: string) => Date.parse(jst + '+09:00') / 1_000;
const span = (start: string, end: string) => ({ startSecond: time(start), endSecond: time(end) });
const nightWindow = { startHour: 22, endHour: 5 };
const monday = { weekStartsOn: 1, nightWindow } as const;

const cases = {
  weekly: [
    span('2026-12-13T20:00:00', '2026-12-13T23:00:00'),
    span('2026-12-14T01:00:00', '2026-12-14T04:00:00'),
  ],
  evening: span('2026-12-14T22:00:00', '2026-12-14T23:00:00'),
  shortEdges: [
    span('2026-12-14T21:59:45', '2026-12-14T22:00:15'),
    span('2026-12-15T04:59:45', '2026-12-15T05:00:15'),
  ],
  overnight: [
    span('2026-12-14T20:00:00', '2026-12-15T01:00:00'),
    span('2026-12-15T02:00:00', '2026-12-15T07:00:00'),
  ],
  newYear: span('2026-12-31T23:00:00', '2027-01-01T02:00:00'),
};

const boundariesUrl = new URL('../../scripts/testing/overtime-jst-boundaries.ts', import.meta.url).href;
const comparisonUrl = new URL('../../scripts/testing/overtime-v2-synthetic.ts', import.meta.url).href;
const child = `
  import { registerHooks } from 'node:module';
  const shims = new Set([${JSON.stringify(boundariesUrl)}, ${JSON.stringify(comparisonUrl)}]);
  const modules = new Set(['jstBoundaries', 'attributedOvertime']);
  registerHooks({ resolve(specifier, context, nextResolve) {
    const fromShim = shims.has(context.parentURL)
      && specifier.startsWith('../../src/features/attendance-v2/comparison-service/kernels/')
      && modules.has(specifier.split('/').at(-1));
    return nextResolve(fromShim ? specifier + '.ts' : specifier, context);
  } });
  const { splitSyntheticJstBoundaries } = await import(${JSON.stringify(boundariesUrl)});
  const { compareSyntheticOrdinaryOvertime } = await import(${JSON.stringify(comparisonUrl)});
  const cases = ${JSON.stringify(cases)};
  const nightWindow = ${JSON.stringify(nightWindow)};
  const daySeconds = 86400;
  const parts = (work, weekStartsOn) => work.flatMap(
    span => [...splitSyntheticJstBoundaries(span, { weekStartsOn, nightWindow })],
  );
  const seconds = spans => spans.reduce((n, span) => n + span.endSecond - span.startSecond, 0);
  function weekly(weekStartsOn) {
    // This fixture is synthetic and complete. It does not establish real data coverage.
    const split = parts(cases.weekly, weekStartsOn);
    return [...new Set(split.map(p => p.calendarWeekStartSecond))].map(startSecond =>
      compareSyntheticOrdinaryOvertime({
        startSecond, coverage: 'complete',
        dailyLimitSeconds: daySeconds, weeklyLimitSeconds: 4 * 3600,
        days: Array.from({ length: 7 }, (_, i) => {
          const start = startSecond + i * daySeconds;
          return {
            startSecond: start,
            work: split.filter(p => p.calendarDayStartSecond === start)
              .map(({ startSecond, endSecond }) => ({ startSecond, endSecond })),
          };
        }),
      }).independentWeekly,
    );
  }
  const overnight = parts(cases.overnight, 1);
  console.log(JSON.stringify({
    hostOffset: new Date(cases.evening.startSecond * 1000).getTimezoneOffset(),
    mondayWeeks: weekly(1),
    sundayWeeks: weekly(0),
    evening: parts([cases.evening], 1).filter(p => p.isNight),
    shortNights: cases.shortEdges.map(s => parts([s], 1).filter(p => p.isNight)),
    overnightWorked: seconds(overnight),
    overnightNight: seconds(overnight.filter(p => p.isNight)),
    newYear: parts([cases.newYear], 1),
  }));
`;

describe('issue #279 synthetic-only JST boundaries', () => {
  it.each([
    ['Asia/Tokyo', -540],
    ['UTC', 0],
    ['America/Los_Angeles', 480],
  ] as const)('matches exact boundaries and totals in a real %s Node process', (TZ, offset) => {
    const expectedPart = (range: ReturnType<typeof span>, day: string, week: string,
      calendarYear: number, calendarMonth: number, isNight: boolean) => ({
      ...range, calendarDayStartSecond: time(day), calendarWeekStartSecond: time(week),
      calendarYear, calendarMonth, isNight,
    });
    const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', child], {
      env: { NODE_ENV: 'test', TZ },
      encoding: 'utf8',
      timeout: 5_000,
    }));
    const mondayStart = '2026-12-14T00:00:00';
    expect(result).toStrictEqual({
      hostOffset: offset,
      mondayWeeks: [{ seconds: 0, intervals: [] }, { seconds: 0, intervals: [] }],
      sundayWeeks: [{ seconds: 120 * 60, intervals: [span('2026-12-14T02:00:00', '2026-12-14T04:00:00')] }],
      evening: [expectedPart(cases.evening, mondayStart, mondayStart, 2026, 12, true)],
      shortNights: [
        [expectedPart(span('2026-12-14T22:00:00', '2026-12-14T22:00:15'),
          mondayStart, mondayStart, 2026, 12, true)],
        [expectedPart(span('2026-12-15T04:59:45', '2026-12-15T05:00:00'),
          '2026-12-15T00:00:00', mondayStart, 2026, 12, true)],
      ],
      overnightWorked: 600 * 60,
      overnightNight: 360 * 60,
      newYear: [
        expectedPart(span('2026-12-31T23:00:00', '2027-01-01T00:00:00'),
          '2026-12-31T00:00:00', '2026-12-28T00:00:00', 2026, 12, true),
        expectedPart(span('2027-01-01T00:00:00', '2027-01-01T02:00:00'),
          '2027-01-01T00:00:00', '2026-12-28T00:00:00', 2027, 1, true),
      ],
    });
  });

  it('does not round or lose seconds and treats midnight as exclusive end', () => {
    const beforeNewYear = span('2026-12-31T23:59:59', '2027-01-01T00:00:00');
    const pieces = [...splitSyntheticJstBoundaries(beforeNewYear, monday)];
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ ...beforeNewYear, calendarMonth: 12, isNight: true });
  });

  it('supports an explicit non-wrapping custom window without making it the default', () => {
    const work = span('2026-12-14T08:59:59', '2026-12-14T11:00:01');
    const pieces = [...splitSyntheticJstBoundaries(work, {
      weekStartsOn: 1, nightWindow: { startHour: 9, endHour: 11 },
    })];
    expect(pieces.map(({ startSecond, endSecond, isNight }) => [endSecond - startSecond, isNight]))
      .toStrictEqual([[1, false], [7_200, true], [1, false]]);
  });

  it('rejects invalid intervals and ambiguous settings instead of returning a zero', () => {
    const { startSecond, endSecond } = cases.evening;
    for (const bad of [{ startSecond, endSecond: startSecond }, { startSecond: startSecond + 0.5, endSecond },
      { startSecond: NaN, endSecond }, { startSecond, endSecond: Number.MAX_SAFE_INTEGER }]) {
      expect(() => [...splitSyntheticJstBoundaries(bad, monday)]).toThrow(RangeError);
    }
    expect(() => [...splitSyntheticJstBoundaries(cases.evening, {
      weekStartsOn: 7 as SyntheticWeekStartsOn, nightWindow,
    })]).toThrow(RangeError);
    for (const bad of [{ startHour: 22, endHour: 22 }, { startHour: -1, endHour: 5 }]) {
      expect(() => [...splitSyntheticJstBoundaries(cases.evening, {
        weekStartsOn: 1, nightWindow: bad,
      })]).toThrow(RangeError);
    }
  });
});
