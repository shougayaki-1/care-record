import { describe, expect, it } from 'vitest';
import { calendarInput, confirmedStatutory, rangeDays, type CalendarDay } from './holidayCalendarContract';
const range = { from: '2027-01-30', until: '2027-02-02' };
const days: CalendarDay[] = rangeDays(range).map((day, i) => ({ day, basis: 'rule_designation', evidenceRef: '合成規則',
  statutoryHoliday: i === 0, scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false }));
const input = { range, days, adjustments: [], reason: '合成確認' };
describe('person day calendar input, not automatic inference', () => {
  it('covers every date including month boundary and leap day', () => {
    expect(rangeDays(range)).toEqual(['2027-01-30','2027-01-31','2027-02-01']);
    expect(rangeDays({from:'2028-02-28',until:'2028-03-01'})).toEqual(['2028-02-28','2028-02-29']);
    expect(calendarInput.safeParse(input).success).toBe(true);
  });
  it('holds missing, unknown, duplicate, out of order, invalid dates, extra approved hints', () => {
    for (const candidate of [
      {...input,days:days.slice(1)}, {...input,days:[days[0],days[0],days[2]]}, {...input,days:[...days].reverse()},
      {...input,days:[{...days[0],statutoryHoliday:null},...days.slice(1)]},
      {...input,days:[{...days[0],basis:'sunday'},...days.slice(1)]},
      {...input,days:[{...days[0],evidenceRef:''},...days.slice(1)]},
      {...input,days:[{...days[0],approved:true},...days.slice(1)]},
    ]) expect(calendarInput.safeParse(candidate).success).toBe(false);
    expect(rangeDays({from:'2027-02-29',until:'2027-03-01'})).toEqual([]);
  });
  it('requires both dates and distinct adjustment evidence and semantics', () => {
    const pair = { kind:'predesignated_substitute', originalDay:days[0].day, replacementDay:days[1].day, evidenceRef:'合成振替' };
    expect(calendarInput.safeParse({...input,adjustments:[pair]}).success).toBe(true);
    for (const changes of [[{...pair,replacementDay:'2027-02-02'}],[{...pair,replacementDay:pair.originalDay}],
      [pair,{...pair,replacementDay:days[2].day}],[{...pair,kind:'retroactive_rest',originalDay:days[1].day,replacementDay:days[0].day}]]) {
      expect(calendarInput.safeParse({...input,adjustments:changes}).success).toBe(false);
    }
    expect(confirmedStatutory(days[0],{kind:'predesignated_substitute',role:'original'})).toBe(false);
    expect(confirmedStatutory(days[1],{kind:'predesignated_substitute',role:'replacement'})).toBe(true);
    expect(confirmedStatutory(days[0],{kind:'retroactive_rest',role:'original'})).toBe(true);
  });
});
