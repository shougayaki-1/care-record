import { describe, expect, it } from 'vitest';
import { projectVisitAllowanceExample } from './visitAllowanceExamples';

describe('month allowance examples', () => {
  it('keeps provided, ancillary, work, claim, debit and verified burden separate (X01)', () => {
    const { capacity, record, allowanceSeconds } = projectVisitAllowanceExample('confirmed');
    expect(allowanceSeconds).toBe(3_600);
    expect(record).toMatchObject({
      providedSeconds: 5_400, ancillarySeconds: 900, confirmedWorkSeconds: 6_300, confirmedBillableSeconds: 3_600,
      discrepancySeconds: 1_800, confirmedOfficeBurdenSeconds: 1_800, classification: 'confirmed_non_billable',
    });
    expect(capacity.posted).toMatchObject({ state: 'known', value: { remainingSeconds: 0, debitSeconds: 3_600 } });
    expect(capacity.confirmedOfficeBurden).toEqual({ state: 'known', value: 1_800 });
  });

  it.each([['added', 2_400], ['amended', 1_200], ['cancelled', 0]] as const)(
    'projects only the latest effective remaining schedule (%s)', (id, additional) => {
      const { capacity } = projectVisitAllowanceExample(id);
      expect(capacity.forecast).toMatchObject({
        state: 'known', value: { estimatedAdditionalSeconds: additional, excessSeconds: additional, projectedDebitSeconds: 3_600 + additional },
      });
      expect(capacity.posted).toMatchObject({ value: { debitSeconds: 3_600, excessSeconds: 0 } });
      expect(capacity.verifiedWork).toEqual({ state: 'known', value: 6_300 });
    });

  it('retains the declared new work, refuses to carry the old burden basis to the corrected visit', () => {
    const { capacity, record } = projectVisitAllowanceExample('changed');
    expect(record).toMatchObject({
      classification: 'review_needed', providedSeconds: 6_300, confirmedBillableSeconds: 3_600,
      confirmedWorkSeconds: 7_200, discrepancySeconds: 2_700, confirmedOfficeBurdenSeconds: null,
    });
    expect(capacity.verifiedWork).toEqual({ state: 'known', value: 7_200 });
    expect(capacity.confirmedOfficeBurden.state).toBe('held');
  });

  it('keeps posted and work totals when the future visit has no debit estimate', () => {
    const { capacity } = projectVisitAllowanceExample('unknown');
    expect(capacity.verifiedWork).toEqual({ state: 'known', value: 6_300 });
    expect(capacity.posted).toMatchObject({ value: { remainingSeconds: 0 } });
    expect(capacity.forecast).toEqual({ state: 'held', reason: 'unknown_quantity' });
  });
});
