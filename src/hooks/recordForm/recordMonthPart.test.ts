import { describe, expect, it } from 'vitest';
import { hasMonthParts, monthPartPath, reportMonthPart, resolveMonthReport } from './recordMonthPart';

const times = {
  start_at: new Date(2026, 11, 31, 23).toISOString(),
  end_at: new Date(2027, 0, 1, 2).toISOString(),
};
const first = { id: 'a', segment_id: null, start_at: times.start_at };
const second = { id: 'b', segment_id: null, start_at: new Date(2027, 0, 1).toISOString() };

describe('month portions of a shift without segments', () => {
  it('finds the matching report only and allows the other side to be new', () => {
    expect(resolveMonthReport([first], times, 'part2')).toBeNull();
    expect(resolveMonthReport([second], times, 'part1')).toBeNull();
    expect(resolveMonthReport([second, first], times, 'part2')).toBe('b');
    expect(resolveMonthReport([second, first], times, 'part1')).toBe('a');
    expect(resolveMonthReport([], times, 'part2')).toBeNull();
  });

  it('uses local midnight and excludes an empty second portion', () => {
    expect(hasMonthParts({ ...times, end_at: second.start_at })).toBe(false);
    expect(hasMonthParts(times)).toBe(true);
    expect(reportMonthPart(times, new Date(2026, 11, 31, 23, 59).toISOString())).toBe('part1');
    expect(reportMonthPart(times, second.start_at)).toBe('part2');
  });

  it('does not treat ambiguous or unclassified rows as an empty destination', () => {
    for (const rows of [
      [first, { ...first, id: 'duplicate' }],
      [{ ...first, segment_id: 'segment' }],
      [{ ...first, start_at: null }],
      [{ ...first, start_at: new Date(2026, 11, 31, 23, 10).toISOString() }],
    ]) {
      expect(() => resolveMonthReport(rows, times, 'part2')).toThrow();
    }
    expect(() => resolveMonthReport([], { ...times, end_at: second.start_at }, 'part2')).toThrow();
    expect(() => resolveMonthReport([], { ...times, end_at: new Date(2027, 1, 2).toISOString() }, 'part2')).toThrow();
  });

  it('keeps the selected key and permits reopening a corrected report by ID', () => {
    const input = { clientId: 'client', shiftId: 'shift', part: 'part2', draftKey: 'second' } as const;
    expect(monthPartPath({ clientId: 'client', shiftId: 'shift', draftKey: 'second', reportId: 'b' }))
      .toBe('/app/record/client?reportId=b&shiftId=shift&draftKey=second');
    expect(monthPartPath(input)).toBe('/app/record/client?shiftId=shift&part=part2&draftKey=second');
    expect(monthPartPath({ ...input, reportId: 'b' })).toBe('/app/record/client?reportId=b&shiftId=shift&part=part2&draftKey=second');
  });
});
