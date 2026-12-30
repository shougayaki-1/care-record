import { describe, expect, it } from 'vitest';
import { checkConfirmedHolidays, checkProposedHolidays, restWindow } from './holidayPeriodCheck';
import { rangeDays, type CalendarAdjustment, type CalendarHead } from './holidayCalendarContract';

const range = { from: '2026-12-21', until: '2027-02-28' };
const days = rangeDays(range).map(day => ({
  day, basis: 'fixed_weekday' as const, evidenceRef: 'day-' + day,
  statutoryHoliday: new Date(day).getUTCDay() === 0, scheduledHoliday: false, officeHoliday: false,
  publicHoliday: day === '2027-01-01', specialPremiumDay: day === '2026-12-31',
}));
const heads: CalendarHead[] = days.map((row, i) => ({
  day: row.day, version: i + 1, row, adjustment: null,
  recordedAt: '2026-11-20T09:00:00+09:00', confirmedAt: '2026-11-21T10:00:00+09:00',
}));
const week = restWindow('week', '2026-12-28')!;
const four = restWindow('four-weeks', '2026-12-23')!;
const premium = restWindow('premium', '2027-01-10')!;
const payroll = restWindow('payroll', '2027-01-01', '2027-02-01')!;
const adjust: CalendarAdjustment = {
  kind: 'predesignated_substitute', originalDay: '2027-01-03', replacementDay: '2027-01-05', evidenceRef: 'pair',
};

describe('N06 independent holiday windows', () => {
  it('keeps the statutory week, four weeks, premium month and payroll period independent', () => {
    expect([week, four, premium, payroll].map(p => p.until))
      .toEqual(['2027-01-04', '2027-01-20', '2027-02-10', '2027-02-01']);
    expect([week, four, premium, payroll].map(p => checkConfirmedHolidays(p, heads, true))).toMatchObject([
      { status: 'comparison', count: 1, shortfall: 0 }, { status: 'comparison', count: 4, shortfall: 0 },
      { status: 'comparison', count: 5, shortfall: null }, { status: 'comparison', count: 5, shortfall: null },
    ]);
    const short = heads.filter(h => h.day !== '2026-12-31');
    expect([week, four, premium, payroll].map(p => checkConfirmedHolidays(p, short, true).status))
      .toEqual(['held', 'held', 'comparison', 'comparison']);
  });

  it('marks the first day after a transfer but keeps retroactive rest out of statutory reassignment', () => {
    const draft = { range, days, adjustments: [adjust], reason: '合成の調整' };
    expect(checkProposedHolidays(week, draft, true)).toMatchObject({ count: 0, shortfall: 1 });
    expect(checkProposedHolidays(four, draft, true)).toMatchObject({ count: 4, shortfall: 0 });
    const after = { ...draft, adjustments: [{ ...adjust, kind: 'retroactive_rest' }] };
    expect(checkProposedHolidays(week, after, true)).toMatchObject({ count: 1, shortfall: 0 });
    expect(checkConfirmedHolidays(week, heads, true)).toMatchObject({ count: 1, days: [{ version: 8 },
      { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }] });
    expect(checkProposedHolidays(week, { ...draft, adjustments: [adjust, adjust] }, true).status).toBe('held');
  });

  it('requires both adjustment receipts and checks the authorized partner outside the selected week', () => {
    const pair: CalendarHead[] = heads.map(h => [adjust.originalDay, adjust.replacementDay].includes(h.day)
      ? { ...h, adjustment: { ...adjust, decidedAt: '2026-11-21T10:00:00+09:00',
        role: h.day === adjust.originalDay ? 'original' : 'replacement' } } : h);
    expect(checkConfirmedHolidays(week, pair, true)).toMatchObject({ count: 0, shortfall: 1 });
    const missing = pair.filter(h => h.day !== adjust.replacementDay);
    expect(checkConfirmedHolidays(week, missing, true)).toEqual({ status: 'held', reason: 'adjustment' });
    expect(checkConfirmedHolidays(premium, missing, true)).toMatchObject({ count: 5 });
    expect(checkConfirmedHolidays(week, [...pair, pair[13]], true)).toEqual({ status: 'held', reason: 'conflict' });
  });

  it('never uses public holidays, special days or an unapproved shift as a substitute', () => {
    const short = days.map(row => ({ ...row, statutoryHoliday: false }));
    expect(checkProposedHolidays(four, { range, days: short, adjustments: [], reason: '明示' }, false))
      .toMatchObject({ count: 0, shortfall: 4 });
    const work = heads.map(h => h.day === '2026-12-31' && h.row
      ? { ...h, row: { ...h.row, basis: 'shift_designation' as const } } : h);
    expect(checkConfirmedHolidays(week, work, false)).toEqual({ status: 'held', reason: 'schedule' });
    expect(checkConfirmedHolidays(payroll, work, false)).toMatchObject({ count: 5 });
  });

  it('rejects invalid bounds without inferring a start day', () => {
    expect(restWindow('premium', '2028-02-29')).toBeNull();
    expect(restWindow('payroll', '2028-02-29', '2028-02-29')).toBeNull();
    expect(restWindow('week', '2027-02-29')).toBeNull();
    expect(restWindow('four-weeks', '9999-12-30')).toBeNull();
    expect(checkConfirmedHolidays({ ...four, until: week.until }, heads, true)).toEqual({ status: 'held', reason: 'range' });
  });
});
