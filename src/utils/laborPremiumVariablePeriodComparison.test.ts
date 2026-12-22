import { describe, expect, it } from 'vitest';
import { compareSyntheticVariablePeriod, type PreclassifiedSyntheticWork } from '../../scripts/testing/overtime-variable-period-comparison';

const at = (jst: string) => Date.parse(`${jst}:00+09:00`) / 1_000;
const february = { startSecond: at('2027-02-01T00:00'), endSecond: at('2027-03-01T00:00') };
const march = { startSecond: february.endSecond, endSecond: at('2027-04-01T00:00') };
const settings = { regime: 'one-month-variable' as const, schedule: 'preconfirmed-synthetic' as const,
  coverage: 'complete-synthetic' as const, weeklyLimitSeconds: 40 * 3600 };
const span = (day: number, from: string, to: string, classification: PreclassifiedSyntheticWork['classification'] = 'remaining') => ({
  startSecond: at(`2027-02-${String(day).padStart(2, '0')}T${from}`),
  endSecond: at(`2027-02-${String(day).padStart(2, '0')}T${to}`), classification,
});
const workDay = (day: number, end: string) => [span(day, '09:00', '12:00'), span(day, '13:00', end)];
const fourWeeks = (day22Extended: boolean) => Array.from({ length: 28 }, (_, i) => i + 1).flatMap((day) => {
  if ((day - 1) % 7 >= 5) return [];
  if (day === 5) return workDay(day, '20:00'); // W42: the first Friday is a preconfirmed 10h day.
  if (day === 26 && day22Extended) return workDay(day, '16:00'); // W38 scheduled Friday (G).
  if (day === 22 && day22Extended) return [...workDay(day, '18:00'), span(day, '18:00', '20:00', 'daily')];
  return workDay(day, '18:00');
});

describe('issue #295 offline additional variable-period comparison', () => {
  it('T40 assigns only the last two eligible hours to the non-official tail comparison', () => {
    expect(compareSyntheticVariablePeriod({ ...settings, window: february, work: fourWeeks(false) })).toEqual({
      status: 'comparison-only', ruleId: 'comparison-variable-period-tail',
      workedSeconds: 162 * 3600, excludedDailySeconds: 0, excludedAdditionalWeeklySeconds: 0,
      eligibleSeconds: 162 * 3600, periodCap: { numeratorSeconds: 160 * 3600 * 7, denominator: 7 },
      additionalPeriod: { numeratorSeconds: 120 * 60 * 7, denominator: 7 },
      tailComparison: [{ startSecond: at('2027-02-26T16:00'), startFractionSevenths: 0,
        endSecond: at('2027-02-26T18:00') }],
    });
  });

  it('T41 excludes the earlier daily interval before calculating the period cap', () => {
    const actual = compareSyntheticVariablePeriod({ ...settings, window: february, work: fourWeeks(true).reverse() });
    expect(actual).toMatchObject({ status: 'comparison-only', workedSeconds: 162 * 3600,
      excludedDailySeconds: 120 * 60, eligibleSeconds: 160 * 3600,
      additionalPeriod: { numeratorSeconds: 0, denominator: 7 }, tailComparison: [] });
  });

  it('T42 withholds an unconfirmed schedule and never falls back to ordinary rules', () => {
    const base = { ...settings, window: february, work: fourWeeks(false) };
    expect(compareSyntheticVariablePeriod({ ...base, schedule: 'unconfirmed' }))
      .toEqual({ status: 'incomplete', reason: 'schedule' });
    expect(compareSyntheticVariablePeriod({ ...base, regime: 'ordinary' }))
      .toEqual({ status: 'incomplete', reason: 'regime' });
    expect(compareSyntheticVariablePeriod({ ...base, coverage: 'incomplete' }))
      .toEqual({ status: 'incomplete', reason: 'coverage' });
  });

  it('T43 preserves a 1240/7-hour cap, and a nonintegral cutoff is never rounded', () => {
    const parts = Array.from({ length: 31 }, (_, i) => i).flatMap((index) => index % 7 >= 5 ? [] : [{
      startSecond: march.startSecond + 86_400 * index + 9 * 3_600,
      endSecond: march.startSecond + 86_400 * index + 15 * 3_600,
      classification: 'remaining' as const,
    }]);
    expect(compareSyntheticVariablePeriod({ ...settings, window: march, work: parts })).toMatchObject({
      status: 'comparison-only', workedSeconds: 138 * 3600,
      periodCap: { numeratorSeconds: 1240 * 3600, denominator: 7 }, additionalPeriod: { numeratorSeconds: 0 },
    });
    expect(compareSyntheticVariablePeriod({ ...settings, weeklyLimitSeconds: 1, window: march, work: [{
      startSecond: march.startSecond, endSecond: march.startSecond + 6, classification: 'remaining',
    }] })).toMatchObject({ status: 'comparison-only', periodCap: { numeratorSeconds: 31, denominator: 7 },
      additionalPeriod: { numeratorSeconds: 11, denominator: 7 },
      tailComparison: [{ startSecond: march.startSecond + 4, startFractionSevenths: 3, endSecond: march.startSecond + 6 }],
    });
  });

  it('does not charge already allocated weekly time toward the additional period tail', () => {
    const input = [...fourWeeks(false).slice(0, -1), span(26, '13:00', '16:00'),
      span(26, '16:00', '18:00', 'additional-weekly')];
    expect(compareSyntheticVariablePeriod({ ...settings, window: february, work: input })).toMatchObject({
      status: 'comparison-only', workedSeconds: 162 * 3600, excludedAdditionalWeeklySeconds: 120 * 60,
      eligibleSeconds: 160 * 3600, tailComparison: [],
    });
  });

  it('rejects a partial month, overlapping categories and unallocated outside-period work instead of clipping', () => {
    const base = { ...settings, window: february, work: fourWeeks(false) };
    expect(compareSyntheticVariablePeriod({ ...base, window: { ...february, startSecond: february.startSecond + 1 } }))
      .toEqual({ status: 'incomplete', reason: 'window' });
    expect(compareSyntheticVariablePeriod({ ...base, work: [...base.work, span(1, '10:00', '11:00', 'daily')] }))
      .toEqual({ status: 'incomplete', reason: 'work' });
    expect(compareSyntheticVariablePeriod({ ...base, work: [{ ...span(1, '00:00', '01:00'),
      startSecond: february.startSecond - 1 }] })).toEqual({ status: 'incomplete', reason: 'work' });
  });
});
