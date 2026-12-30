import { describe, expect, it } from 'vitest';
import { ownShiftStartDayLink } from './ownShiftDayNavigation';
import { resolveSelfAttendanceMonth } from './selfAttendanceMonth';

const month = resolveSelfAttendanceMonth('2028-02', new Date())!;
const href = (day: string) => `/app/attendance-v2/me?month=2028-02&sourceDate=${day}#my-attendance-source-title`;

describe('start date navigation from an already displayed monthly schedule', () => {
  it.each([
    ['2028-02-28T15:00:00Z', '2028-02-29'],
    ['2028-02-29T09:00:00+09:00', '2028-02-29'],
    ['2028-02-29T23:00:01+09:00', '2028-02-29'],
    ['2028-01-31T15:00:00Z', '2028-02-01'],
  ])('selects the displayed JST date (not the UTC date) for %s', (startAt, day) => {
    expect(ownShiftStartDayLink(startAt, month)).toEqual({ day, href: href(day) });
  });
  it.each(['2028-02-29T15:00:00Z', '2028-01-31T14:59:59Z', '2028-02-29T10:00:00', 'invalidZ'])('does not link an unsupported date %s', startAt => {
    expect(ownShiftStartDayLink(startAt, month)).toBeNull();
  });
});
