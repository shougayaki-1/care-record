import { describe, expect, it } from 'vitest';
import { dailyReviewHref, dailyReviewQuery, dailyReviewReturn } from './dailyReviewReturn';
const day = '2026-06-30';
const now = new Date('2026-06-30T23:59:00+09:00');

describe('daily review return', () => {
  it('carries only the authorized case day to the fixed daily queue', () => {
    expect(dailyReviewReturn({ returnDate: day }, day, now)).toEqual({
      href: dailyReviewHref(day), query: dailyReviewQuery(day),
    });
    expect(dailyReviewHref(day)).toBe('/app/attendance-v2/initial-reviews?workDate=2026-06-30');
    expect(dailyReviewQuery(day)).toBe('?returnDate=2026-06-30');
  });
  it('rejects mismatched, held, malformed, external, future, repeated and mixed origins', () => {
    for (const params of [
      undefined, {}, { returnDate: '2026-06-29' }, { returnDate: 'https://example.com' },
      { returnDate: [day, day] }, { returnDate: day, returnMonth: '2026-06' },
      { returnDate: day, returnDay: day }, { returnDate: day, returnAfter: 'cursor' }, { returnDate: day, returnKind: 'initial' },
    ]) expect(dailyReviewReturn(params, day, now)).toBeNull();
    expect(dailyReviewReturn({ returnDate: day }, undefined, now)).toBeNull();
    expect(dailyReviewReturn({ returnDate: '2026-07-01' }, '2026-07-01', now)).toBeNull();
    expect(dailyReviewReturn({ returnDate: '2026-06-31' }, '2026-06-31', now)).toBeNull();
  });
});
