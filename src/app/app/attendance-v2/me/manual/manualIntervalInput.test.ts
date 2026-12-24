import { describe, expect, it } from 'vitest';
import { checkManualClockIntervals, isManualWorkDate, type ManualClockInterval } from './manualIntervalInput';

const date = '2028-02-29';
const toEpoch = (clock: string) => Date.parse(`${date}T${clock}+09:00`) / 1_000;
const work = (from: string, until: string): ManualClockInterval => ({ kind: 'work', from, until });
const pause = (from: string, until: string): ManualClockInterval => ({ kind: 'break', from, until });

describe('first manual input uses one explicit JST day', () => {
  it('preserves integer seconds and keeps explicit work and break intervals distinct', () => {
    expect(checkManualClockIntervals(date, [work('09:00:01', '12:02'), pause('12:02', '12:45'), work('12:45', '16:59:33')])).toEqual({
      intervals: [
        { kind: 'work', startSecond: toEpoch('09:00:01'), endSecond: toEpoch('12:02:00') },
        { kind: 'break', startSecond: toEpoch('12:02:00'), endSecond: toEpoch('12:45:00') },
        { kind: 'work', startSecond: toEpoch('12:45:00'), endSecond: toEpoch('16:59:33') },
      ],
    });
  });

  it('allows exclusive 24:00 as the endpoint, not as a starting clock or next workday', () => {
    expect(checkManualClockIntervals(date, [work('23:59:58', '24:00:00')])).toEqual({
      intervals: [{ kind: 'work', startSecond: toEpoch('23:59:58'), endSecond: toEpoch('23:59:58') + 2 }],
    });
    expect(checkManualClockIntervals(date, [work('24:00', '24:00')])).toMatchObject({ issue: 'incomplete' });
    expect(checkManualClockIntervals(date, [work('22:00', '02:00')])).toMatchObject({ issue: 'nonpositive' });
  });

  it.each([
    [[], 'count'],
    [[work('', '10:00')], 'incomplete'],
    [[work('00:00', '00:00')], 'nonpositive'],
    [[work('09:00', '12:00'), work('12:01', '17:00')], 'gap'],
    [[work('09:00', '13:00'), pause('12:00', '12:30'), work('12:30', '16:00')], 'overlap'],
    [[pause('09:00', '10:00'), work('10:00', '12:00')], 'boundary-kind'],
    [[work('09:00', '11:00'), pause('11:00', '11:20')], 'boundary-kind'],
    [Array.from({ length: 33 }, () => work('01:00', '02:00')), 'count'],
  ] as const)('rejects an unconfirmed or invalid set of intervals %#', (rows, issue) => {
    expect(checkManualClockIntervals(date, rows)).toMatchObject({ issue });
  });

  it('rejects malformed or nonexistent dates, never normalizes them', () => {
    expect(isManualWorkDate('2027-02-29')).toBe(false);
    expect(isManualWorkDate('2028-02-29')).toBe(true);
    expect(isManualWorkDate('2028-02-29T00:00:00Z')).toBe(false);
  });
});
