import { describe, expect, it } from 'vitest';
import { canRepresentDeparture, departureSecond } from './correctionInput';

describe('選択した勤務日の退勤候補', () => {
  const day = '2026-12-31';
  it.each([
    ['2026-12-31T00:00', null], ['2026-12-31T00:00:01', 1],
    ['2026-12-31T17:00', 61200], ['2026-12-31T23:59:59', 86399],
    ['2027-01-01T00:00:00', null], ['2027-01-01T00:00:01', null],
    ['17:00', null], ['2026-12-31T17:00:00.123', null],
  ] as const)('日時 %s は %s（翌日への振替・丸めなし）', (input, expected) => {
    expect(departureSecond(day, input)).toBe(expected);
  });
  it('打刻自体に端数があっても、その端数が相殺される原本は許可する', () => {
    const base = Date.parse(day + 'T00:00:00+09:00');
    const until = base + 18 * 3600000 + 456;
    expect(canRepresentDeparture(9 * 3600000 + 456, until)).toBe(true);
    expect(canRepresentDeparture(9 * 3600000 + 333, until)).toBe(false); // start 09:00:00.123
    expect(canRepresentDeparture(9 * 3600000 - 123, base + 18 * 3600000)).toBe(false);
  });
});
