import { expect, it } from 'vitest';
import { compareSyntheticWeeklyOvertimeForDisplay } from '../../scripts/testing/weekly-overtime-display';

const day = 86_400;
const hour = 3600;
const start = Date.parse('2026-12-28T00:00:00+09:00') / 1000;
const january = start + 4 * day;
const window = { startSecond: start, endSecond: start + 7 * day };
const receipt = { status: 'fetched', window, pages: [{ requestedAfter: null, nextCursor: null }] } as const;
const span = (i: number, from: number, to: number) => ({
  startSecond: start + i * day + from * hour, endSecond: start + i * day + to * hour,
});
const work = (ranges: ReturnType<typeof span>[], weeklyLimitHours: number) => ({
  dailyLimitSeconds: 8 * hour, weeklyLimitSeconds: weeklyLimitHours * hour,
  days: Array.from({ length: 7 }, (_, i) => ({
    startSecond: start + i * day, work: ranges.filter((range) => range.startSecond >= start + i * day
      && range.startSecond < start + (i + 1) * day),
  })),
});
const displayJanuary = { ...window, startSecond: january };

it('T22–24 allocates after whole-week comparison, preserving the sum and separating feeds', () => {
  const plan = { receipt, work: work([span(3, 9, 15), span(4, 9, 15)], 10) };
  const actual = { receipt, work: work([span(4, 9, 15)], 10) };
  const december = compareSyntheticWeeklyOvertimeForDisplay(start, { ...window, endSecond: january }, { plan, actual });
  const jan = compareSyntheticWeeklyOvertimeForDisplay(start, displayJanuary, { plan, actual });
  const all = compareSyntheticWeeklyOvertimeForDisplay(start, window, { plan, actual });
  expect(december.plan).toEqual({ status: 'comparison-only', intervals: [], seconds: 0 });
  expect(jan.plan).toEqual({ status: 'comparison-only', intervals: [span(4, 13, 15)], seconds: 7200 });
  expect(all.plan).toEqual(jan.plan);
  expect(jan.actual).toEqual(december.plan);
});

it('R03 needs the full prior week prefix, not just the final December day', () => {
  const ranges = Array.from({length: 5}, (_, i) => [span(i, 9, 12), span(i, 13, 18)]).flat();
  const plan = { receipt, work: work([...ranges, span(5, 9, 11)], 40) };
  expect(compareSyntheticWeeklyOvertimeForDisplay(start, displayJanuary, { plan, actual: plan }).plan)
    .toEqual({ status: 'comparison-only', intervals: [span(5, 9, 11)], seconds: 7200 });
});

it('T53 withholds only the incomplete feed and never converts missing coverage into zero', () => {
  const plan = { receipt: { ...receipt, window: { ...window, startSecond: january - day } },
    work: work([], 40) };
  const actual = { receipt, work: work([], 40) };
  expect(compareSyntheticWeeklyOvertimeForDisplay(start, displayJanuary, { plan, actual })).toEqual({
    plan: { status: 'incomplete', reason: 'source-window' },
    actual: { status: 'comparison-only', intervals: [], seconds: 0 },
  });
});

it('rejects an empty display range rather than counting it as zero', () => {
  const feed = { receipt, work: work([], 40) };
  expect(compareSyntheticWeeklyOvertimeForDisplay(start, { startSecond: january, endSecond: january },
    { plan: feed, actual: feed }).plan).toEqual({ status: 'incomplete', reason: 'display-window' });
});
