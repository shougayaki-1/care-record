import { describe, expect, it } from 'vitest';
import { parseHolidayCalendarRangeQuery as parse } from './holidayCalendarRangeQuery';

describe('holiday calendar month and explicit range query', () => {
  it('uses the exact civil month including leap day and December boundary', () => {
    expect(parse({month:'2028-02'})).toEqual({from:'2028-02-01',until:'2028-03-01'});
    expect(parse({month:'2027-12'})).toEqual({from:'2027-12-01',until:'2028-01-01'});
    expect(parse({month:'9999-11'})).toEqual({from:'9999-11-01',until:'9999-12-01'});
  });
  it('retains arbitrary intervals without conflating calendar month and legal week', () => {
    expect(parse({from:'2027-12-29',until:'2028-01-03'})).toEqual({from:'2027-12-29',until:'2028-01-03'});
    expect(parse({from:'2028-02-29',until:'2028-03-01'})).toEqual({from:'2028-02-29',until:'2028-03-01'});
    expect(parse(undefined)).toBeUndefined();
  });
  it('holds ambiguous and malformed input before any workbench call', () => {
    for (const q of [{ month:'2028-02\n' },{month:'2028-13'}, {month:'9999-12'}, {month:['2028-02']},
      {month:'2028-02',from:'2028-02-01'}, {from:'2028-02-01'}, {from:'2028-02-30',until:'2028-03-05'}, {month:''},
      {from:'2028-02-01',until:['2028-03-01']}, {from:'2029-01-01',until:'2029-01-01'}]) expect(parse(q)).toBeNull();
  });
});
