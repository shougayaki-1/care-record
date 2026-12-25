import { describe, expect, it } from 'vitest';
import { checkMinimumWorkGap, checkMinimumWorkGapInSeconds } from './minimumWorkGap';

type Request = Parameters<typeof checkMinimumWorkGap>[0];
type Policy = NonNullable<Parameters<typeof checkMinimumWorkGap>[1]>;
type Snapshot = NonNullable<Parameters<typeof checkMinimumWorkGap>[2]['actual']>;
type Duty = NonNullable<Snapshot['duties']>[number];
const scope = { employerId: 'employer-1', workerId: 'worker-1' } as const;
const request: Request = {
  scope, startDateJst: '2027-01-01', policyRevision: 'gap-policy-r1',
  evidenceRevisions: { actual: 'actual-r1', scheduled: 'schedule-r1' },
};
const policy: Policy = {
  scope, revision: 'gap-policy-r1', verification: 'trusted_adapter_verified',
  startDateJst: '2026-12-01', endDateExclusiveJst: '2027-02-01', minimumGapMinutes: 600,
};

function minute(dateJst: string, clock: string): number {
  return Date.parse(dateJst + 'T' + clock + ':00+09:00') / 60_000;
}

function duty(evidence: Snapshot['evidence'], id: string, startMinute: number, endMinute: number): Duty {
  return { scope, evidence, status: 'verified_duty_envelope', dutyId: id, dutyRevision: id + '-r1', startMinute, endMinute };
}

const actualPrevious = duty('actual', 'actual-previous', minute('2026-12-31', '20:00'), minute('2027-01-01', '04:30'));
const actualNext = duty('actual', 'actual-next', minute('2027-01-01', '06:00'), minute('2027-01-01', '10:00'));
const scheduledPrevious = duty('scheduled', 'planned-previous', minute('2026-12-31', '12:00'), minute('2026-12-31', '20:00'));
const scheduledNext = duty('scheduled', 'planned-next', minute('2027-01-01', '06:00'), minute('2027-01-01', '09:00'));

function snapshot(evidence: Snapshot['evidence'], duties: readonly Duty[]): Snapshot & Readonly<{ duties: readonly Duty[] }> {
  return {
    scope, evidence, duties, revision: request.evidenceRevisions[evidence], coverage: 'verified_complete',
    coveredFromMinute: minute('2026-12-31', '14:00'), coveredUntilMinute: minute('2027-01-02', '00:00'),
  };
}
const actual = snapshot('actual', [actualNext, actualPrevious]);
const scheduled = snapshot('scheduled', [scheduledPrevious, scheduledNext]);

describe('minimum work gap with explicit evidence (#300)', () => {
  it('keeps scheduled and actual evidence independent across the JST New Year boundary', () => {
    const result = checkMinimumWorkGap(request, policy, { actual, scheduled });
    expect(result.actual).toEqual({
      status: 'checked', evidenceRevision: 'actual-r1', checkedDutyStarts: 1, warnings: [{
        previous: { dutyId: 'actual-previous', dutyRevision: 'actual-previous-r1' },
        next: { dutyId: 'actual-next', dutyRevision: 'actual-next-r1' }, gapMinutes: 90,
      }],
    });
    expect(result.scheduled).toEqual({ status: 'checked', evidenceRevision: 'schedule-r1', checkedDutyStarts: 1, warnings: [] });
    const smaller = checkMinimumWorkGap(request, { ...policy, minimumGapMinutes: 90 }, { actual, scheduled });
    expect(smaller.actual).toMatchObject({ status: 'checked', warnings: [] });
  });

  it('does not extend the whole-minute API to silently accept fractional-minute inputs', () => {
    const fractional = { ...actualNext, startMinute: actualNext.startMinute - 1 / 60 };
    expect(checkMinimumWorkGap(request, policy, { actual: snapshot('actual', [actualPrevious, fractional]), scheduled }).actual)
      .toEqual({ status: 'held', reason: 'unverified_duty' });
  });

  it('checks a midnight duty start against the previous JST day and never assumes a missing predecessor is zero', () => {
    const previous = duty('actual', 'evening', minute('2026-12-31', '15:00'), minute('2026-12-31', '23:45'));
    const next = duty('actual', 'midnight', minute('2027-01-01', '00:00'), minute('2027-01-01', '04:00'));
    const full = checkMinimumWorkGap(request, policy, { actual: snapshot('actual', [previous, next]), scheduled });
    expect(full.actual).toMatchObject({ warnings: [{ gapMinutes: 15 }] });

    const uncovered = { ...snapshot('actual', [next]), coveredFromMinute: minute('2027-01-01', '00:00') };
    const held = checkMinimumWorkGap(request, policy, { actual: uncovered, scheduled });
    expect(held.actual).toEqual({ status: 'held', reason: 'insufficient_coverage' });
    expect(held.scheduled).toMatchObject({ status: 'checked', warnings: [] });
  });

  it('holds partial, unknown, empty-but-unverified, or absent coverage, even if rows suggest a long gap', () => {
    const cases = [
      { ...actual, coveredUntilMinute: minute('2027-01-01', '21:00') },
      { ...actual, coverage: 'incomplete' as const },
      { ...actual, coverage: 'unknown' as const, duties: [] },
      null,
    ];
    for (const snapshot of cases) {
      expect(checkMinimumWorkGap(request, policy, { actual: snapshot, scheduled }).actual)
        .toEqual({ status: 'held', reason: 'insufficient_coverage' });
    }
    expect(checkMinimumWorkGap(request, policy, { actual: { ...actual, duties: [] }, scheduled }).actual)
      .toEqual({ status: 'no_duty_start_on_date', evidenceRevision: 'actual-r1' });
    // An overnight carry-in can still be work on this date. Only duty starts are assessed here.
    expect(checkMinimumWorkGap(request, policy, { actual: { ...actual, duties: [actualPrevious] }, scheduled }).actual)
      .toEqual({ status: 'no_duty_start_on_date', evidenceRevision: 'actual-r1' });
  });

  it('preserves early hold ordering in both minute and second reads and never treats missing rows as zero duties', () => {
    const second = { scope, evidence: 'actual' as const, revision: 'actual-r1', coverage: 'verified_complete' as const,
      coveredFromSecond: actual.coveredFromMinute * 60, coveredUntilSecond: actual.coveredUntilMinute * 60, duties: null };
    const minuteInput = { ...actual, duties: null };
    const calls = [
      (p: Policy | null, patch: Partial<Snapshot>) => checkMinimumWorkGap(request, p,
        { actual: { ...minuteInput, ...patch }, scheduled }).actual,
      (p: Policy | null, patch: Partial<Snapshot>) => checkMinimumWorkGapInSeconds(request, p,
        { actual: { ...second, scope: patch.scope ?? second.scope, coverage: patch.coverage ?? second.coverage }, scheduled: null }).actual,
    ];
    for (const read of calls) {
      expect(read(null, { coverage: 'unknown' })).toEqual({ status: 'held', reason: 'unverified_policy' });
      expect(read(policy, { scope: { ...scope, employerId: 'other' }, coverage: 'unknown' }))
        .toEqual({ status: 'held', reason: 'stale_evidence' });
      expect(read(policy, { coverage: 'unknown' })).toEqual({ status: 'held', reason: 'insufficient_coverage' });
      expect(read(policy, {})).toEqual({ status: 'held', reason: 'unverified_duty' });
    }
    expect(checkMinimumWorkGap(request, policy, { actual: { ...minuteInput, duties: [] }, scheduled }).actual)
      .toEqual({ status: 'no_duty_start_on_date', evidenceRevision: 'actual-r1' });
    expect(checkMinimumWorkGapInSeconds(request, policy, { actual: { ...second, duties: [] }, scheduled: null }).actual)
      .toEqual({ status: 'no_duty_start_on_date', evidenceRevision: 'actual-r1' });
  });

  it('never opens evidence before policy or loads duties before scope and coverage pass', () => {
    const unused = {
      get actual(): null { throw new Error('read evidence during policy hold'); },
      get scheduled(): null { throw new Error('read evidence during policy hold'); },
    };
    for (const check of [checkMinimumWorkGap, checkMinimumWorkGapInSeconds]) {
      expect(check(request, null, unused).actual).toEqual({ status: 'held', reason: 'unverified_policy' });
    }
    const unavailableRows = { ...actual, coverage: 'unknown' as const,
      get duties(): never { throw new Error('read duties before coverage'); } };
    const wrongScope = { ...actual, scope: { ...scope, workerId: 'other' },
      get duties(): never { throw new Error('read duties before scope'); } };
    const insufficientRange = { ...actual, coveredUntilMinute: actual.coveredFromMinute,
      get duties(): never { throw new Error('read duties before sufficient range'); } };
    expect(checkMinimumWorkGap(request, policy, { actual: unavailableRows, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'insufficient_coverage' });
    expect(checkMinimumWorkGap(request, policy, { actual: wrongScope, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'stale_evidence' });
    expect(checkMinimumWorkGap(request, policy, { actual: insufficientRange, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'insufficient_coverage' });
    expect(checkMinimumWorkGapInSeconds(request, policy, {
      actual: { scope, evidence: 'actual', revision: 'actual-r1', coverage: 'incomplete',
        coveredFromSecond: 0, coveredUntilSecond: 0,
        get duties(): never { throw new Error('read second duties before coverage'); },
      }, scheduled: null,
    }).actual).toEqual({ status: 'held', reason: 'insufficient_coverage' });
  });

  it('will not fill actuals with planned records, an earlier version, or the wrong scoped snapshot', () => {
    for (const wrong of [scheduled, { ...actual, revision: 'actual-r0' }, { ...actual, scope: { ...scope, employerId: 'other' } }]) {
      expect(checkMinimumWorkGap(request, policy, { actual: wrong, scheduled }).actual)
        .toEqual({ status: 'held', reason: 'stale_evidence' });
    }
    const contaminated = { ...actual, duties: [...actual.duties, scheduledNext] };
    expect(checkMinimumWorkGap(request, policy, { actual: contaminated, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'unverified_duty' });
  });

  it('isolates the affected worker and employer and holds ambiguous duty evidence only for that scope', () => {
    const proven = checkMinimumWorkGap(request, policy, { actual, scheduled });
    const unrelated = [
      { ...actualNext, scope: { ...scope, workerId: 'worker-2' }, status: 'unverified' as const },
      { ...actualNext, scope: { ...scope, employerId: 'employer-2' }, status: 'unverified' as const },
    ];
    expect(checkMinimumWorkGap(request, policy, {
      actual: { ...actual, duties: [...actual.duties, ...unrelated] }, scheduled,
    })).toEqual(proven);
    const overlapping = duty('actual', 'overlapping', actualNext.startMinute - 1, actualNext.endMinute - 1);
    expect(checkMinimumWorkGap(request, policy, { actual: { ...actual, duties: [...actual.duties, overlapping] }, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'conflicting_duties' });
    expect(checkMinimumWorkGap(request, policy, { actual: { ...actual, duties: [actualNext, actualNext] }, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'conflicting_duties' });
  });

  it('requires a verified, in-force policy version without inventing a default threshold', () => {
    const cases = [null, { ...policy, verification: 'unverified' as const }, { ...policy, revision: 'policy-r0' },
      { ...policy, endDateExclusiveJst: '2027-01-01' }, { ...policy, minimumGapMinutes: 0 }];
    for (const candidate of cases) {
      expect(checkMinimumWorkGap(request, candidate, { actual, scheduled })).toMatchObject({
        actual: { status: 'held', reason: 'unverified_policy' }, scheduled: { status: 'held', reason: 'unverified_policy' },
      });
    }
    expect(checkMinimumWorkGap({ ...request, startDateJst: '2027-02-30' }, policy, { actual, scheduled }).actual)
      .toEqual({ status: 'held', reason: 'invalid_day' });
  });
});
