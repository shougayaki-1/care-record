import { reconcileVisit, proposeExtension } from './reconcileVisit';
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
const firstReconciliation = {
  scope, visitId: 'visit-1', visitRevision: 'reconciled-1', reconciliationRevision: 'reconciliation-1',
  provisionRevision: 'provided-1', providedSeconds: 5_400, claimRevision: 'claim-1', approvedClaimSeconds: 3_600,
} as const;
const realized = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-1', sourceRevision: 'reconciled-1',
  serviceJstDate: pin.asOfJstDate, state: 'realized', providedSeconds: 5_400, postedDebitSeconds: 3_600,
  currentWorkRevision: 'work-1', currentReconciliation: firstReconciliation,
  confirmedOfficeBurden: { base: firstReconciliation, seconds: 1_800 },
} as const;
const verifiedWork = {
  scope, activityRevision: pin.activityRevision, visitId: realized.visitId, visitRevision: realized.sourceRevision,
  workRevision: 'work-1', providedSeconds: 5_400, ancillarySeconds: 900, intervals: 'verified_disjoint',
} as const;
const planned = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-2', sourceRevision: 'schedule-1',
  serviceJstDate: '2026-12-23', state: 'planned', estimatedDebitSeconds: 2_400,
} as const;
const forecastInput: ServiceAllowanceEvidence = {
  pin, coverage: 'complete', allowanceSeconds: 5_400, visits: [realized, planned],
};

describe('projectServiceAllowance', () => {
  it('X01: separates 09:00–10:30 provision, 10:30–10:45 ancillary work, approved claims and burden', () => {
    const result = projectServiceAllowance(pin, {
      ...forecastInput, allowanceSeconds: 3_600, visits: [{ ...realized, verifiedWork }],
    });
    expect(result).toEqual({
      posted: { state: 'known', value: { debitSeconds: 3_600, remainingSeconds: 0, excessSeconds: 0 } },
      forecast: { state: 'known', value: {
        estimatedAdditionalSeconds: 0, projectedDebitSeconds: 3_600, remainingSeconds: 0, excessSeconds: 0,
      } },
      provided: { state: 'known', value: 5_400 },
      approvedClaim: { state: 'known', value: 3_600 },
      unclaimedProvision: { state: 'known', value: 1_800 },
      verifiedWork: { state: 'known', value: 6_300 },
      confirmedOfficeBurden: { state: 'known', value: 1_800 },
    });
  });

  it('does not cap work or infer office burden from a limit, a posted debit or an approved claim', () => {
    const result = projectServiceAllowance(pin, {
      ...forecastInput, allowanceSeconds: 600,
      visits: [{ ...realized, verifiedWork, postedDebitSeconds: 1_200, confirmedOfficeBurden: null }, planned],
    });
    expect(result.posted).toMatchObject({ value: { excessSeconds: 600 } });
    expect(result.approvedClaim).toEqual({ state: 'known', value: 3_600 });
    expect(result.unclaimedProvision).toEqual({ state: 'known', value: 1_800 });
    expect(result.verifiedWork).toEqual({ state: 'known', value: 6_300 });
    expect(result.confirmedOfficeBurden.state).toBe('held');
  });

  it('holds only dependent totals when work or claim evidence no longer matches', () => {
    const visit = { ...realized, verifiedWork };
    for (const proof of [
      null, { ...verifiedWork, scope: { ...scope, beneficiaryId: 'other' } },
      { ...verifiedWork, visitId: 'other' }, { ...verifiedWork, visitRevision: 'old' },
      { ...verifiedWork, workRevision: '' }, { ...verifiedWork, workRevision: 'old' }, { ...verifiedWork, activityRevision: 'old' },
      { ...verifiedWork, providedSeconds: 3_600 }, { ...verifiedWork, ancillarySeconds: -1 },
      { ...verifiedWork, ancillarySeconds: Number.MAX_SAFE_INTEGER },
      { ...verifiedWork, intervals: 'unresolved' as const },
    ]) {
      const result = projectServiceAllowance(pin, { ...forecastInput, visits: [{ ...visit, verifiedWork: proof }] });
      expect(result.verifiedWork.state).toBe('held');
      expect(result.approvedClaim).toEqual({ state: 'known', value: 3_600 });
      expect(result.confirmedOfficeBurden).toEqual({ state: 'known', value: 1_800 });
    }
    const stale = { ...firstReconciliation, visitRevision: 'old' };
    const result = projectServiceAllowance(pin, { ...forecastInput, visits: [{ ...visit, currentReconciliation: stale }] });
    expect(result.approvedClaim.state).toBe('held');
    expect(result.unclaimedProvision.state).toBe('held');
    expect(result.confirmedOfficeBurden.state).toBe('held');
    expect(result.verifiedWork).toEqual({ state: 'known', value: 6_300 });
  });

  it('holds conflicting per-visit differences rather than offsetting them across visits', () => {
    const claim = { ...firstReconciliation, visitId: 'second', approvedClaimSeconds: 6_000 };
    const second = { ...realized, visitId: claim.visitId, currentReconciliation: claim };
    const result = projectServiceAllowance(pin, { ...forecastInput, visits: [{ ...realized, verifiedWork }, second] });
    expect(result.provided).toEqual({ state: 'known', value: 10_800 });
    expect(result.approvedClaim).toEqual({ state: 'known', value: 9_600 });
    expect(result.unclaimedProvision.state).toBe('held');
    expect(result.verifiedWork.state).toBe('held');
    expect(result.confirmedOfficeBurden.state).toBe('held');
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
    const updatedReconciliation = {
      ...firstReconciliation, visitRevision: 'reconciled-2', reconciliationRevision: 'reconciliation-2',
      provisionRevision: 'provided-2', providedSeconds: 6_300,
    };
    const updated = {
      ...realized, activityRevision: next.activityRevision, sourceRevision: 'reconciled-2',
      providedSeconds: 6_300, postedDebitSeconds: 3_600, currentReconciliation: updatedReconciliation,
      confirmedOfficeBurden: { base: updatedReconciliation, seconds: 2_700 },
    };
    const completedReconciliation = {
      scope, visitId: planned.visitId, visitRevision: 'reconciled-3', reconciliationRevision: 'reconciliation-3',
      provisionRevision: 'provided-3', providedSeconds: 600, claimRevision: 'claim-3', approvedClaimSeconds: 600,
    };
    const completed = {
      ...realized, activityRevision: next.activityRevision, visitId: planned.visitId,
      serviceJstDate: planned.serviceJstDate, sourceRevision: 'reconciled-3',
      providedSeconds: 600, postedDebitSeconds: 600, currentReconciliation: completedReconciliation,
      confirmedOfficeBurden: { base: completedReconciliation, seconds: 0 },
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

  it('holds stale verified burden even when the outer visit revision did not change', () => {
    const before = projectServiceAllowance(pin, forecastInput);
    const after = projectServiceAllowance(pin, {
      ...forecastInput, visits: [{ ...realized, providedSeconds: 6_300 }, planned],
    });
    expect(after.posted).toEqual(before.posted);
    expect(after.forecast).toEqual(before.forecast);
    expect(after.provided).toEqual({ state: 'known', value: 6_300 });
    expect(after.confirmedOfficeBurden).toEqual({ state: 'held', reason: 'unknown_quantity' });
  });

  it('requires the exact underlying provision and approved claim evidence, even with the same difference', () => {
    const before = projectServiceAllowance(pin, forecastInput);
    const reissued = {
      ...firstReconciliation, provisionRevision: 'provided-2', providedSeconds: 6_300,
      claimRevision: 'claim-2', approvedClaimSeconds: 4_500,
    };
    for (const currentReconciliation of [
      null,
      { ...firstReconciliation, scope: { ...scope, officeId: 'other-office' } },
      { ...firstReconciliation, visitId: 'other-visit' },
      { ...firstReconciliation, reconciliationRevision: 'other-reconciliation' },
      { ...firstReconciliation, provisionRevision: 'provided-2' },
      { ...firstReconciliation, claimRevision: 'claim-2' },
      { ...firstReconciliation, approvedClaimSeconds: 3_500 },
      reissued,
    ]) {
      const result = projectServiceAllowance(pin, { ...forecastInput, visits: [{
        ...realized, currentReconciliation, providedSeconds: currentReconciliation?.providedSeconds ?? realized.providedSeconds,
      }, planned] });
      expect(result.confirmedOfficeBurden).toEqual({ state: 'held', reason: 'unknown_quantity' });
      expect(result.posted).toEqual(before.posted);
      expect(result.forecast).toEqual(before.forecast);
    }

    const confirmed = projectServiceAllowance(pin, { ...forecastInput, visits: [{
      ...realized, providedSeconds: reissued.providedSeconds, currentReconciliation: reissued,
      // Keep the ledger debit at 3,600, unlike this independently approved claim of 4,500.
      confirmedOfficeBurden: { base: reissued, seconds: 1_200 },
    }, planned] });
    expect(confirmed.confirmedOfficeBurden).toEqual({ state: 'known', value: 1_200 });
    expect(confirmed.posted).toEqual(before.posted);
    expect(confirmed.forecast).toEqual(before.forecast);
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
        posted: expected, forecast: expected, provided: expected, approvedClaim: expected,
        unclaimedProvision: expected, verifiedWork: expected, confirmedOfficeBurden: expected,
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
      approvedClaim: { state: 'known', value: 0 },
      unclaimedProvision: { state: 'known', value: 0 },
      verifiedWork: { state: 'known', value: 0 },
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

describe('#290 approved visit versions', () => {
  const source = { visitId: realized.visitId, visitRevision: realized.sourceRevision,
    reconciliationRevision: firstReconciliation.reconciliationRevision, provisionRevision: firstReconciliation.provisionRevision,
    claimRevision: firstReconciliation.claimRevision, workRevision: verifiedWork.workRevision };
  const ledger = { ...forecastInput, allowanceSeconds: 3600, visits: [{ ...realized, verifiedWork }, planned] };
  it('X01 reconciles one visit while keeping the remaining forecast', () => {
    expect(reconcileVisit(pin, ledger, source)).toMatchObject({ confirmedWorkSeconds: 6300, confirmedOfficeBurdenSeconds: 1800,
      confirmedBillableSeconds: 3600, providedSeconds: 5400, forecast: { value: { excessSeconds: 2400 } } });
    expect(reconcileVisit(pin, { ...ledger, visits: [{ ...realized, verifiedWork, confirmedOfficeBurden: null }] }, source))
      .toMatchObject({ confirmedOfficeBurdenSeconds: null, attendanceReview: 'hold', provisionSubmission: 'unchanged' });
    for (const field of Object.keys(source))
      expect(reconcileVisit(pin, ledger, { ...source, [field]: 'old' }).status).toBe('held');
  });
  it('X02 separates a 15 minute task from a correction without changing the original', () => {
    const original = structuredClone(source);
    expect(proposeExtension(source, original, 900, 'ancillary_work')).toMatchObject({ action: 'ancillary_candidate', extraSeconds: 900 });
    expect(proposeExtension(source, original, 900, 'service_extension_or_error')).toMatchObject({
      action: 'record_correction_candidate', provisionSubmission: 'unchanged' });
    expect(proposeExtension(source, { ...original, workRevision: 'new' }, 900, 'other').status).toBe('held');
    expect(source).toEqual(original);
  });
});
