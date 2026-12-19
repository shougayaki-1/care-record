import { describe, expect, it } from 'vitest';
import { encode, sha256 } from '@/utils/auditArchive/contracts';
import { assessScopedSnapshotCapacity, assessSnapshotCapacity } from './snapshotCapacity';

const now = Date.parse('2026-12-18T00:10:00Z');
const policy = {
  schema: 'audit-snapshot-capacity-policy:1', environment: 'staging',
  approvedAt: '2026-12-17T22:00:00Z', expiresAt: '2026-12-19T00:10:00Z',
  forecastThrough: '2026-12-18T20:00:00Z', retentionReviewBy: '2026-12-18T23:00:00Z',
  maximumEvidenceAgeMs: 3 * 60 * 60 * 1000, maximumLockWaitMs: 150,
  storageLimitBytes: '9007200254740993', reservedBytes: '50000000', otherSharedGrowthBytes: '0',
  plannedDistinctAttempts: '5', peakConcurrentDistinctAttempts: '2',
  retention: 'hold_all_no_reclaim',
};
const baseline = {
  schema: 'audit-snapshot-capacity-baseline:1', environment: 'staging', observedAt: '2026-12-18T00:08:00Z',
  measurementsIncludeIndexesAndToast: true,
  sharedRelationsBytes: '9007199254740993', activeRetainedSnapshots: '11',
  planInputRowsIncludingHeads: '100100', planInputScopes: '9', largestSqlItemBytes: '11000',
};
const sample = {
  schema: 'audit-snapshot-capacity-benchmark:1', environment: 'staging', observedAt: '2026-12-17T23:20:00Z',
  kind: 'isolated_synthetic_end_to_end', measurementsIncludeIndexesAndToast: true,
  continuingWritesObserved: true,
  snapshotRowsIncludingHeads: '100500', scopes: '12', largestSqlItemBytes: '12000',
  concurrentDistinctAttempts: '2',
  totalPages: 210, maximumRowsPerPage: 500, maximumDbPageBytes: 490000, maximumHttpPageBytes: 650000,
  maxSqlMs: 9000, maxApiMs: 18000, fullRunMs: 1200000, maxLockWaitMs: 120,
  retainedBytesPerAttemptUpperBound: '94371840', transientBytesPerAttemptUpperBound: '25165824',
};
function pinned(value: unknown) {
  const bytes = encode(value);
  return { bytes, independentPinSha256: sha256(bytes) };
}
function assess(p = policy, b = baseline, s = sample) {
  return assessSnapshotCapacity(pinned(p), pinned(b), pinned(s), 'staging', now);
}
describe('offline audit-snapshot capacity and retention estimate', () => {
  it('preserves byte precision, counts all accumulated attempts, and reclaims zero bytes', () => {
    expect(assess()).toEqual({
      status: 'dry_estimate_only',
      holds: [],
      sharedRelationsBytes: baseline.sharedRelationsBytes,
      projectedRetainedGrowthBytes: '471859200',
      projectedTransientPeakBytes: '50331648',
      otherSharedGrowthBytes: '0',
      projectedPeakBytes: '9007199776931841',
      storageLimitAfterReserveBytes: '9007200204740993',
      projectedRetainedSnapshots: '16',
      assumedReclaimedBytes: '0',
    });
  });
  it('never treats malformed, foreign, or mismatched independent proof bytes as a dry pass', () => {
    const approved = pinned(policy);
    const hashedButForeign = pinned({ ...policy, environment: 'production' });
    const malformed = pinned({ ...sample, kind: 'reader_only' });
    expect(() => assessSnapshotCapacity(hashedButForeign, pinned(baseline), pinned(sample), 'staging', now)).toThrow('mismatch');
    expect(() => assessSnapshotCapacity(approved, pinned(baseline), malformed, 'staging', now)).toThrow('mismatch');
    expect(() => assessSnapshotCapacity(approved,
      { ...pinned(baseline), independentPinSha256: 'f'.repeat(64) }, pinned(sample), 'staging', now)).toThrow('mismatch');
    const bytes = Buffer.from(approved.bytes.toString().replace('"retention":', '"retention":"purged","retention":'));
    expect(() => assessSnapshotCapacity({ bytes, independentPinSha256: sha256(bytes) },
      pinned(baseline), pinned(sample), 'staging', now)).toThrow('mismatch');
  });
  it('requires independently reviewed horizon, manual retention review, and time-stamped proof', () => {
    expect(assess({ ...policy, expiresAt: '2026-12-18T00:11:00Z', retentionReviewBy: '2026-12-18T18:00:00Z' },
      { ...baseline, observedAt: '2026-12-17T20:08:00Z' }).holds).toEqual(
      ['approval_does_not_cover_horizon', 'retention_review_due', 'evidence_stale']);
    expect(() => assess(policy, { ...baseline, observedAt: '2026-12-18T00:11:00Z' })).toThrow('mismatch');
    expect(() => assess(policy, { ...baseline, observedAt: '2026-11-31T00:00:00Z' })).toThrow('mismatch');
  });
  it('holds when a rehearsal does not cover planned shape, concurrent attempts, or ongoing writes', () => {
    for (const s of [
      { ...sample, snapshotRowsIncludingHeads: '95000' }, { ...sample, scopes: '1' },
      { ...sample, largestSqlItemBytes: '10999' }, { ...sample, concurrentDistinctAttempts: '1' },
      { ...sample, continuingWritesObserved: false },
    ]) expect(assess(policy, baseline, s).holds).toEqual(['rehearsal_coverage_incomplete']);
    expect(() => assess(policy, baseline, { ...sample, totalPages: 1 })).toThrow('mismatch');
  });
  it('requires measured work durations while allowing zero observed lock wait', () => {
    for (const changes of [{ maxSqlMs: 0 }, { maxApiMs: 0 }, { fullRunMs: 0 }]) {
      expect(() => assess(policy, baseline, { ...sample, ...changes })).toThrow('mismatch');
    }
    expect(assess({ ...policy, maximumLockWaitMs: 0 }, baseline,
      { ...sample, maxLockWaitMs: 0 }).status).toBe('dry_estimate_only');
  });
  it('separates documented worker ceilings from operator storage and lock limits', () => {
    for (const s of [
      { ...sample, maximumRowsPerPage: 501 }, { ...sample, maximumDbPageBytes: 524289 },
      { ...sample, maximumHttpPageBytes: 1048577 }, { ...sample, totalPages: 10001 },
      { ...sample, maxSqlMs: 10000 }, { ...sample, maxApiMs: 30000 },
      { ...sample, fullRunMs: 1800000 }, { ...sample, snapshotRowsIncludingHeads: '201000', totalPages: 403 },
    ]) expect(assess(policy, baseline, s).holds).toEqual(['documented_pipeline_limit']);
    expect(assess({ ...policy, storageLimitBytes: '9007199826931840', maximumLockWaitMs: 119 }).holds)
      .toEqual(['operator_lock_budget', 'operator_storage_budget']);
    const exact = { ...policy, storageLimitBytes: '9007199826931841', maximumLockWaitMs: 120 };
    expect(assess(exact).holds).toEqual([]);
    expect(assess({ ...exact, otherSharedGrowthBytes: '1' }).holds).toEqual(['operator_storage_budget']);
  });
});

const scope = {
  environment: 'staging', cutoverId: '00000000-0000-4000-8000-000000000001',
  verifierRevision: 'a'.repeat(40), snapshotContractSha256: 'b'.repeat(64),
};
const target = {
  scope, rowsIncludingHeads: baseline.planInputRowsIncludingHeads, scopes: baseline.planInputScopes,
  largestSqlItemBytes: baseline.largestSqlItemBytes, distinctAttempts: policy.plannedDistinctAttempts,
  peakConcurrentDistinctAttempts: policy.peakConcurrentDistinctAttempts, forecastThrough: policy.forecastThrough,
};
const scoped = [
  { ...policy, schema: 'audit-snapshot-capacity-policy:2', scope },
  { ...baseline, schema: 'audit-snapshot-capacity-baseline:2', scope },
  { ...sample, schema: 'audit-snapshot-capacity-benchmark:2', scope },
] as const;
function estimateScoped(values: readonly unknown[] = scoped, expected: unknown = target) {
  return assessScopedSnapshotCapacity(pinned(values[0]), pinned(values[1]), pinned(values[2]), expected, now);
}

describe('target-bound offline snapshot capacity evidence', () => {
  it('keeps the same dry estimate for the independently selected, exactly covered target', () => {
    expect(estimateScoped()).toEqual(assess());
    expect(estimateScoped().status).toBe('dry_estimate_only');
  });
  it.each([0, 1, 2])('rejects another cutover, verifier revision, contract, or environment in document %i', index => {
    const original = scoped[index];
    for (const changedScope of [
      { cutoverId: '00000000-0000-4000-8000-000000000002' },
      { verifierRevision: 'c'.repeat(40) },
      { snapshotContractSha256: 'd'.repeat(64) },
      { environment: 'production' },
    ]) {
      const input = scoped.map((document, i) => i === index
        ? { ...original, scope: { ...scope, ...changedScope } } : document);
      expect(() => estimateScoped(input)).toThrow('mismatch');
    }
  });
  it('rejects unbound V1 documents and requires the selected target rather than accepting all three documents by consensus', () => {
    expect(() => estimateScoped([policy, baseline, sample])).toThrow('mismatch');
    expect(() => estimateScoped(scoped, null)).toThrow('mismatch');
    const another = { ...target, scope: { ...scope, verifierRevision: 'e'.repeat(40) } };
    expect(() => estimateScoped(scoped, another)).toThrow('mismatch');
  });
  it('checks the top-level environment and the original pin, and retains original freshness and budget holds', () => {
    expect(() => estimateScoped([{ ...scoped[0], environment: 'production' }, scoped[1], scoped[2]])).toThrow('mismatch');
    const mismatchedPin = pinned(scoped[0]).independentPinSha256;
    expect(() => assessScopedSnapshotCapacity({ ...pinned({ ...scoped[0], storageLimitBytes: '1' }),
      independentPinSha256: mismatchedPin }, pinned(scoped[1]), pinned(scoped[2]), target, now)).toThrow('mismatch');
    expect(estimateScoped([{ ...scoped[0], maximumLockWaitMs: 119 }, { ...scoped[1], observedAt: '2026-12-17T20:00:00Z' }, scoped[2]]).holds)
      .toEqual(['evidence_stale', 'operator_lock_budget']);
  });
  it.each([
    { rowsIncludingHeads: '100101' }, { scopes: '10' }, { largestSqlItemBytes: '11001' },
    { distinctAttempts: '6' }, { peakConcurrentDistinctAttempts: '3' }, { forecastThrough: '2026-12-18T20:00:00.001Z' },
  ])('holds a workload not covered by the approved evidence: %j', change => {
    expect(estimateScoped(scoped, { ...target, ...change })).toMatchObject({
      status: 'held', holds: ['target_coverage_incomplete'],
    });
  });
  it('rejects inconsistent independently selected workload dimensions', () => {
    expect(() => estimateScoped(scoped, { ...target, rowsIncludingHeads: '0' })).toThrow('mismatch');
    expect(() => estimateScoped(scoped, { ...target, largestSqlItemBytes: '0' })).toThrow('mismatch');
    expect(() => estimateScoped(scoped, { ...target, distinctAttempts: '1' })).toThrow('mismatch');
    expect(() => estimateScoped(scoped, { ...target, forecastThrough: '2026-12-18T00:10:00Z' })).toThrow('mismatch');
  });
});
