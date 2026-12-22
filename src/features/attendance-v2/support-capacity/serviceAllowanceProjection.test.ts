import { describe, expect, it } from 'vitest';
import {
  projectServiceAllowance,
  type ServiceAllowanceEvidence,
  type ServiceAllowanceReadPin,
} from './serviceAllowanceProjection';

const scope = {
  officeId: 'synthetic-office',
  beneficiaryId: 'synthetic-beneficiary',
  allowanceId: 'time-based-service-a',
  unit: 'seconds',
  startJstDate: '2026-12-01',
  endJstDateExclusive: '2027-01-01',
} as const;
const pin: ServiceAllowanceReadPin = {
  scope, asOfJstDate: '2026-12-22', allowanceRevision: 'limit-1', activityRevision: 'activity-1',
};
const realized = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-1', sourceRevision: 'reconciled-1',
  serviceJstDate: pin.asOfJstDate, state: 'realized', providedSeconds: 5_400, postedDebitSeconds: 3_600,
  confirmedOfficeBurden: { sourceRevision: 'reconciled-1', seconds: 1_800 },
} as const;
const planned = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-2', sourceRevision: 'schedule-1',
  serviceJstDate: '2026-12-23', state: 'planned', estimatedDebitSeconds: 2_400,
} as const;
const forecastInput: ServiceAllowanceEvidence = {
  pin, coverage: 'complete', allowanceSeconds: 5_400, visits: [realized, planned],
};

describe('projectServiceAllowance', () => {
  it('keeps X01 provision, actual allowance debit, and explicitly verified office burden separate', () => {
    const result = projectServiceAllowance(pin, { ...forecastInput, allowanceSeconds: 3_600, visits: [realized] });
    expect(result).toEqual({
      posted: { state: 'known', value: { debitSeconds: 3_600, remainingSeconds: 0, excessSeconds: 0 } },
      forecast: { state: 'known', value: {
        estimatedAdditionalSeconds: 0, projectedDebitSeconds: 3_600, remainingSeconds: 0, excessSeconds: 0,
      } },
      provided: { state: 'known', value: 5_400 },
      confirmedOfficeBurden: { state: 'known', value: 1_800 },
    });
  });

  it('adds only supplied estimates and distinguishes posted headroom from forecast overage', () => {
    const result = projectServiceAllowance(pin, forecastInput);
    expect(result.posted).toEqual({ state: 'known', value: { debitSeconds: 3_600, remainingSeconds: 1_800, excessSeconds: 0 } });
    expect(result.forecast).toEqual({ state: 'known', value: {
      estimatedAdditionalSeconds: 2_400, projectedDebitSeconds: 6_000, remainingSeconds: 0, excessSeconds: 600,
    } });
    const reordered = { ...forecastInput, visits: [planned, realized] };
    expect(projectServiceAllowance(pin, reordered)).toEqual(result);
  });

  it('recomputes a correction, realization and cancellation from the latest full snapshot only', () => {
    const next = { ...pin, asOfJstDate: '2026-12-23', activityRevision: 'activity-2' };
    const updated = {
      ...realized, activityRevision: next.activityRevision, sourceRevision: 'reconciled-2',
      providedSeconds: 6_300, postedDebitSeconds: 3_600,
      confirmedOfficeBurden: { sourceRevision: 'reconciled-2', seconds: 2_700 },
    };
    const completed = {
      ...realized, activityRevision: next.activityRevision, visitId: planned.visitId,
      serviceJstDate: planned.serviceJstDate, sourceRevision: 'reconciled-3',
      providedSeconds: 600, postedDebitSeconds: 600,
      confirmedOfficeBurden: { sourceRevision: 'reconciled-3', seconds: 0 },
    };
    const edited: ServiceAllowanceEvidence = {
      ...forecastInput, pin: next, visits: [updated, completed],
    };
    const result = projectServiceAllowance(next, edited);
    expect(result.forecast).toEqual({ state: 'known', value: {
      estimatedAdditionalSeconds: 0, projectedDebitSeconds: 4_200, remainingSeconds: 1_200, excessSeconds: 0,
    } });
    expect(result.provided).toEqual({ state: 'known', value: 6_900 });
    expect(result.confirmedOfficeBurden).toEqual({ state: 'known', value: 2_700 });
    expect(projectServiceAllowance(next, forecastInput).posted).toEqual({ state: 'held', reason: 'missing_or_mismatched_snapshot' });

    const cancelled: ServiceAllowanceEvidence = {
      ...edited, visits: [updated, { ...planned, state: 'cancelled_unrealized', activityRevision: next.activityRevision } as const],
    };
    expect(projectServiceAllowance(next, cancelled).forecast).toEqual({ state: 'known', value: {
      estimatedAdditionalSeconds: 0, projectedDebitSeconds: 3_600, remainingSeconds: 1_800, excessSeconds: 0,
    } });
  });

  it('holds duplicate effective IDs, including planned and realized versions of the same visit', () => {
    for (const extra of [realized, { ...planned, visitId: realized.visitId }]) {
      const result = projectServiceAllowance(pin, { ...forecastInput, visits: [realized, extra] });
      expect(result.posted).toEqual({ state: 'held', reason: 'duplicate_visit' });
      expect(result.forecast).toEqual(result.posted);
      expect(result.confirmedOfficeBurden).toEqual(result.posted);
    }
  });

  it('never derives unknown debits, estimates or burden, including after a revision change', () => {
    const unknownBurden = { ...realized, sourceRevision: 'reconciled-2' };
    const forecast = projectServiceAllowance(pin, {
      ...forecastInput, visits: [unknownBurden, { ...planned, estimatedDebitSeconds: null }],
    });
    expect(forecast.posted.state).toBe('known');
    expect(forecast.forecast).toEqual({ state: 'held', reason: 'unknown_quantity' });
    expect(forecast.confirmedOfficeBurden).toEqual({ state: 'held', reason: 'unknown_quantity' });
    const noDebit = projectServiceAllowance(pin, {
      ...forecastInput, visits: [{ ...realized, postedDebitSeconds: null }, planned],
    });
    expect(noDebit.posted).toEqual({ state: 'held', reason: 'unknown_quantity' });
    expect(noDebit.forecast).toEqual(noDebit.posted);
    expect(noDebit.provided).toEqual({ state: 'known', value: 5_400 });
    expect(noDebit.confirmedOfficeBurden).toEqual({ state: 'known', value: 1_800 });
  });

  it('holds incomplete, absent or mismatched scope and revisions without returning other scope data', () => {
    const absent = projectServiceAllowance(pin, null);
    const cases: readonly (readonly [ServiceAllowanceEvidence, string])[] = [
      [{ ...forecastInput, coverage: 'incomplete', visits: [] }, 'incomplete_coverage'],
      [{ ...forecastInput, pin: { ...pin, allowanceRevision: 'old' } }, 'missing_or_mismatched_snapshot'],
      [{ ...forecastInput, pin: { ...pin, scope: { ...scope, beneficiaryId: 'other' } } }, 'missing_or_mismatched_snapshot'],
      [{ ...forecastInput, visits: [{ ...realized, scope: { ...scope, officeId: 'private-other' } }] }, 'invalid_visit'],
      [{ ...forecastInput, visits: [{ ...realized, activityRevision: 'old' }] }, 'invalid_visit'],
    ];
    expect(absent.posted).toEqual({ state: 'held', reason: 'missing_or_mismatched_snapshot' });
    for (const [input, reason] of cases) {
      const expected = { state: 'held', reason };
      expect(projectServiceAllowance(pin, input)).toEqual({
        posted: expected, forecast: expected, provided: expected, confirmedOfficeBurden: expected,
      });
    }
  });

  it('uses a half-open JST date range with no local timezone or implicit state/date roll-over', () => {
    const closingPin = { ...pin, asOfJstDate: scope.endJstDateExclusive };
    const last = { ...realized, serviceJstDate: '2026-12-31' };
    expect(projectServiceAllowance(closingPin, { ...forecastInput, pin: closingPin, visits: [last] }).posted.state).toBe('known');
    for (const invalid of [
      { ...last, serviceJstDate: '2027-01-01' },
      { ...last, serviceJstDate: '2026-12-32' },
      { ...last, serviceJstDate: '2026-11-30' },
      { ...planned, serviceJstDate: '2026-12-21' },
      last,
    ]) {
      expect(projectServiceAllowance(pin, { ...forecastInput, visits: [invalid] }).posted)
        .toEqual({ state: 'held', reason: 'invalid_visit' });
    }
  });

  it('returns explicit zero only for known inputs, and holds invalid or overflowing amounts', () => {
    expect(projectServiceAllowance(pin, { ...forecastInput, allowanceSeconds: 0, visits: [] })).toEqual({
      posted: { state: 'known', value: { debitSeconds: 0, remainingSeconds: 0, excessSeconds: 0 } },
      forecast: { state: 'known', value: {
        estimatedAdditionalSeconds: 0, projectedDebitSeconds: 0, remainingSeconds: 0, excessSeconds: 0,
      } },
      provided: { state: 'known', value: 0 },
      confirmedOfficeBurden: { state: 'known', value: 0 },
    });
    for (const bad of [null, NaN, Infinity, -1, 0.5]) {
      expect(projectServiceAllowance(pin, { ...forecastInput, allowanceSeconds: bad }).posted)
        .toEqual({ state: 'held', reason: 'unknown_quantity' });
    }
    const overflow = projectServiceAllowance(pin, {
      ...forecastInput, visits: [realized, { ...planned, estimatedDebitSeconds: Number.MAX_SAFE_INTEGER }],
    });
    expect(overflow.posted.state).toBe('known');
    expect(overflow.forecast).toEqual({ state: 'held', reason: 'unknown_quantity' });
    expect(projectServiceAllowance(pin, { ...forecastInput, visits: [{
      ...realized, confirmedOfficeBurden: { ...realized.confirmedOfficeBurden, seconds: 5_401 },
    }] }).confirmedOfficeBurden).toEqual({ state: 'held', reason: 'unknown_quantity' });
  });
});
