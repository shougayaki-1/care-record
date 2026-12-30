import { expect, it } from 'vitest';
import { matchesReleasedLines } from './grossEvidence';

it('X10 reconciles six lines, no cross-category deduplication or duplicate within a category', () => {
  const values = [220000,10000,85,200,17000,36000,1875,18750,4,8000,32000,8400,306150];
  const records = Array.from({ length: 89 }, (_, i) =>
    i < 85 ? { category: 'visit' as const, no: i+1 } : { category: 'night' as const, no: i-84 });
  expect(matchesReleasedLines(values, records)).toBe(true);
  expect(matchesReleasedLines(values, records.slice(1))).toBe(false);
  expect(matchesReleasedLines(values, [records[1], ...records.slice(1)])).toBe(false);
  for (const index of values.keys()) {
    expect(matchesReleasedLines(values.map((n,i) => n + Number(i === index)), records)).toBe(false);
  }
});
