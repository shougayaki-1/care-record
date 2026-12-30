import { expect, it } from 'vitest';
import { visitComparisonCoverage } from './visitComparisonCoverage';
import type { VisitMonthDay } from './visitMonth';

it('partitions only ended days without using an old or pending amount as a comparison', () => {
  const day = { date: '2028-04-01', previousConfirmedSeconds: null };
  const days: VisitMonthDay[] = [
    { ...day, state: 'confirmed', workSeconds: 3_603, visitSeconds: 3_600 },
    { ...day, date: '2028-04-02', state: 'confirmed', workSeconds: 3_600, visitSeconds: 3_600 },
    { ...day, date: '2028-04-03', state: 'nonwork', workSeconds: 0, visitSeconds: null },
    { ...day, date: '2028-04-04', state: 'pending', workSeconds: 3_600, previousConfirmedSeconds: 4_200, visitSeconds: 3_000 },
    { ...day, date: '2028-04-05', state: 'confirmed', workSeconds: 4_200, visitSeconds: null },
    { date: '2028-04-06', state: 'unavailable' },
    { date: '2028-04-07', state: 'not-ended' },
  ];
  expect(visitComparisonCoverage(days)).toEqual({
    elapsed: 6, outside: [{ date: '2028-04-01', seconds: 3 }], aligned: 1, nonwork: 1, unpaired: 3,
  });
});

it('does not treat unverified, returned or future days as having zero difference', () => {
  const days: VisitMonthDay[] = [
    { date: '2028-04-01', state: 'stale', workSeconds: null, previousConfirmedSeconds: null, visitSeconds: 600 },
    { date: '2028-04-02', state: 'returned', workSeconds: null, previousConfirmedSeconds: 3_600, visitSeconds: 600 },
    { date: '2028-04-03', state: 'not-ended' },
  ];
  expect(visitComparisonCoverage(days)).toEqual({ elapsed: 2, aligned: 0, outside: [], nonwork: 0, unpaired: 2 });
});
