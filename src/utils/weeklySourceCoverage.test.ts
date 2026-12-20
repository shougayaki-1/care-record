import { describe, expect, it } from 'vitest';
import { compareSyntheticOrdinaryOvertime } from '../../scripts/testing/overtime-v2-synthetic';
import { assessSyntheticWeeklySourceCoverage, type SourceReceipt } from '../../scripts/testing/weekly-source-coverage';

const day = 86_400;
const startSecond = Date.parse('2026-12-28T00:00:00+09:00') / 1000;
const week = { startSecond, endSecond: startSecond + 7 * day };
const emptyComparison = {
  startSecond,
  dailyLimitSeconds: 8 * 3600,
  weeklyLimitSeconds: 40 * 3600,
  days: Array.from({ length: 7 }, (_, offset) => ({ startSecond: startSecond + offset * day, work: [] })),
};
const terminal = { requestedAfter: null, nextCursor: null };
const fetched = (pages = [terminal] as Extract<SourceReceipt, { status: 'fetched' }>['pages']) =>
  ({ status: 'fetched', window: week, pages }) as const;
const evaluate = (plan: SourceReceipt, actual: SourceReceipt = fetched()) =>
  assessSyntheticWeeklySourceCoverage(week, { plan, actual });

describe('#280 T53 synthetic source coverage', () => {
  it('accepts both complete feeds with an explicit terminal page and supports verified zero work in the comparator', () => {
    const result = evaluate(fetched([
      { requestedAfter: null, nextCursor: 'page 2' },
      { requestedAfter: 'page 2', nextCursor: null },
    ]));
    expect(result).toEqual({ plan: { status: 'complete' }, actual: { status: 'complete' } });
    expect(compareSyntheticOrdinaryOvertime({
      ...emptyComparison,
      coverage: result.actual.status,
    })).toMatchObject({ status: 'comparison-only', worked: { seconds: 0, intervals: [] } });
  });

  it('rejects a terminal result limited to the prior calendar day instead of the whole cross-month week', () => {
    const plan = { ...fetched(), window: { ...week, startSecond: startSecond + 3 * day } };
    const result = evaluate(plan);
    expect(result).toEqual({ plan: { status: 'incomplete', reason: 'source-window' }, actual: { status: 'complete' } });
    expect(compareSyntheticOrdinaryOvertime({ ...emptyComparison, coverage: result.plan.status })).toEqual({
      status: 'incomplete', reason: 'coverage',
    });
  });

  it('rejects a result one second short at the end of the required half-open range', () => {
    const actual = { ...fetched(), window: { ...week, endSecond: week.endSecond - 1 } };
    expect(evaluate(fetched(), actual)).toEqual({ plan: { status: 'complete' }, actual: { status: 'incomplete', reason: 'source-window' } });
  });

  it('does not convert a failed or denied read in either feed into zero or invalidate the other complete feed', () => {
    expect(evaluate({ status: 'failed' })).toEqual({ plan: { status: 'incomplete', reason: 'failed' }, actual: { status: 'complete' } });
    expect(evaluate(fetched(), { status: 'forbidden' })).toEqual({
      plan: { status: 'complete' }, actual: { status: 'incomplete', reason: 'forbidden' },
    });
  });

  it.each([
    { name: 'no page', pages: [] },
    { name: 'missing first page', pages: [{ requestedAfter: 'late', nextCursor: null }] },
    { name: 'missing middle page', pages: [{ requestedAfter: null, nextCursor: 'middle' }, { requestedAfter: 'late', nextCursor: null }] },
    { name: 'missing terminal page', pages: [{ requestedAfter: null, nextCursor: 'page 2' }] },
    { name: 'repeat cursor', pages: [{ requestedAfter: null, nextCursor: 'page 2' }, { requestedAfter: 'page 2', nextCursor: 'page 2' }] },
    { name: 'page after terminal', pages: [terminal, terminal] },
    { name: 'blank cursor', pages: [{ requestedAfter: null, nextCursor: ' ' }, { requestedAfter: ' ', nextCursor: null }] },
  ])('marks pagination incomplete: $name', ({ pages }) => {
    expect(evaluate(fetched(pages)).plan).toEqual({ status: 'incomplete', reason: 'pagination' });
  });

  it('rejects an invalid required window despite both feeds reporting a terminal page', () => {
    expect(assessSyntheticWeeklySourceCoverage({ ...week, endSecond: startSecond }, {
      plan: fetched(), actual: fetched(),
    })).toEqual({
      plan: { status: 'incomplete', reason: 'required-window' },
      actual: { status: 'incomplete', reason: 'required-window' },
    });
  });
});
