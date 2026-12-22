import { describe, expect, it } from 'vitest';
import { calculateHourlyBaseTrial, type HourlyBaseTrialInput } from './hourlyBaseTrial';

const scope = { workspaceId: 'synthetic-w', officeId: 'o1', workerId: 's1', jstMonth: '2027-01' };
const asOfEpochSecond = Date.parse('2027-01-10T00:00:00+09:00') / 1000;
const januaryStart = Date.parse('2027-01-01T00:00:00+09:00') / 1000;
const januaryEnd = Date.parse('2027-02-01T00:00:00+09:00') / 1000;

function fixture(): HourlyBaseTrialInput {
  return {
    scope,
    confirmedActual: {
      scope, revision: 'actual-v3', kind: 'confirmed_actual', coverage: 'complete',
      paidSeconds: 10 * 3600, asOfEpochSecond,
    },
    baseline: { scope, revision: 'historical-setting-v1', hourlyYen: 1300 },
    proposal: { scope, revision: 'proposal-v2', hourlyYen: 1400 },
    scheduledRemainder: remainder(),
  };
}

function remainder(): NonNullable<HourlyBaseTrialInput['scheduledRemainder']> {
  return {
    scope, revision: 'schedule-v4', kind: 'scheduled_remainder', coverage: 'complete',
    paidSeconds: 2 * 3600, startsAtEpochSecond: asOfEpochSecond, actualRevision: 'actual-v3',
  };
}

function trial(input: HourlyBaseTrialInput) {
  return calculateHourlyBaseTrial(input, 'synthetic_trial');
}

describe('synthetic hourly base-pay trial', () => {
  it('defaults to off, without even reading the input', () => {
    const input = Object.defineProperty({}, 'scope', { get: () => { throw new Error('read'); } });
    expect(calculateHourlyBaseTrial(input as HourlyBaseTrialInput)).toEqual({ status: 'disabled' });
  });

  it('compares exact versions and keeps the JPY 1000 impact read-only and apart from forecast', () => {
    const input = fixture();
    const original = structuredClone(input);
    const result = trial(input);
    expect(result).toMatchObject({
      status: 'trial_only',
      differenceReason: 'hourly_rate_change',
      exactAmountDenominatorSeconds: 3600,
      versions: { actual: 'actual-v3', baselineRate: 'historical-setting-v1', proposedRate: 'proposal-v2' },
      actual: { paidSeconds: 36000, differenceNumeratorYenSeconds: BigInt(1000 * 3600) },
      projection: {
        status: 'estimated', scheduleRevision: 'schedule-v4',
        remainder: { paidSeconds: 7200, differenceNumeratorYenSeconds: BigInt(200 * 3600) },
        combined: { paidSeconds: 43200, differenceNumeratorYenSeconds: BigInt(1200 * 3600) },
      },
      grossPayChecks: 'not_evaluated',
    });
    expect(input).toEqual(original);
  });

  it('does not round one-second or negative rate differences', () => {
    const input = fixture();
    expect(trial({
      ...input, confirmedActual: { ...input.confirmedActual, paidSeconds: 1 },
      proposal: { ...input.proposal, hourlyYen: 1299 },
    })).toMatchObject({
      actual: {
        paidSeconds: 1,
        baselineNumeratorYenSeconds: BigInt(1300),
        proposedNumeratorYenSeconds: BigInt(1299),
        differenceNumeratorYenSeconds: BigInt(-1),
      },
      exactAmountDenominatorSeconds: 3600,
    });
  });

  it('holds incomplete actual coverage even with a configured proposal and future plan', () => {
    const input = fixture();
    expect(trial({
      ...input, confirmedActual: { ...input.confirmedActual, coverage: 'incomplete' },
    })).toEqual({ status: 'held', reason: 'unusable_confirmed_actual' });
  });

  it('never reuses another scope or a conflicting value attributed to one revision', () => {
    const input = fixture();
    const held = { status: 'held', reason: 'unusable_rate_comparison' };
    for (const mismatch of [{ workerId: 's2' }, { officeId: 'o2' }, { jstMonth: '2027-02' }]) {
      expect(trial({
        ...input, proposal: { ...input.proposal, scope: { ...scope, ...mismatch } },
      })).toEqual(held);
    }
    expect(trial({
      ...input, proposal: { ...input.proposal, revision: input.baseline.revision },
    })).toEqual(held);
  });

  it('shows actual only when projection is absent, stale, overlaps, or lacks complete evidence', () => {
    const input = fixture();
    expect(trial({ ...input, scheduledRemainder: undefined })).toMatchObject({
      status: 'trial_only', projection: { status: 'unavailable', reason: 'missing_remainder' },
    });
    for (const usable of [
      { ...remainder(), actualRevision: 'actual-v2' },
      { ...remainder(), startsAtEpochSecond: asOfEpochSecond - 1 },
      { ...remainder(), coverage: 'incomplete' as const },
      { ...remainder(), paidSeconds: januaryEnd - asOfEpochSecond + 1 },
    ]) {
      expect(trial({ ...input, scheduledRemainder: usable })).toMatchObject({
        actual: { paidSeconds: 36000 },
        projection: { status: 'unavailable', reason: 'unusable_remainder' },
      });
    }
  });

  it('does not treat invalid amounts or unscoped source revisions as zero', () => {
    const input = fixture();
    for (const hourlyYen of [Number.NaN, -1, 1300.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(trial({ ...input, proposal: { ...input.proposal, hourlyYen } }))
        .toEqual({ status: 'held', reason: 'unusable_rate_comparison' });
    }
    expect(trial({ ...input, confirmedActual: { ...input.confirmedActual, revision: ' ' } }))
      .toEqual({ status: 'held', reason: 'unusable_confirmed_actual' });
  });

  it('uses the JST boundary for both coverage and duration, independent of process TZ', () => {
    const input = fixture();
    for (const [cutoff, seconds] of [[januaryStart - 1, 0], [januaryStart, 1], [januaryEnd + 1, 0]]) {
      expect(trial({
        ...input, confirmedActual: { ...input.confirmedActual, asOfEpochSecond: cutoff, paidSeconds: seconds },
      })).toEqual({ status: 'held', reason: 'unusable_confirmed_actual' });
    }
    expect(trial({
      ...input, confirmedActual: { ...input.confirmedActual, asOfEpochSecond: januaryStart, paidSeconds: 0 },
    })).toMatchObject({ status: 'trial_only', actual: { paidSeconds: 0 } });
  });
});
