import { z } from 'zod';
import { ArchiveFailure, encode, requireCondition, sha256 } from '@/utils/auditArchive/contracts';

// Design §5 and SQL 20261126000002; pages.ts counts heads + event rows.
const documented = {
  snapshotRows: BigInt(200_000), pages: 10_000, pageRows: 500, dbPageBytes: 524_288, httpPageBytes: 1_048_576,
  sqlMs: 10_000, apiMs: 30_000, runMs: 30 * 60_000, syntheticLoadRows: BigInt(100_000),
};
const environments = z.enum(['local', 'staging', 'production']);
const pos = z.string().regex(/^[1-9][0-9]{0,19}$/);
const count = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const elapsed = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);
const envelope = z.strictObject({
  bytes: z.instanceof(Buffer),
  independentPinSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const policySchema = z.strictObject({
  schema: z.literal('audit-snapshot-capacity-policy:1'),
  environment: environments,
  approvedAt: iso, expiresAt: iso, forecastThrough: iso, retentionReviewBy: iso,
  maximumEvidenceAgeMs: elapsed.positive(), maximumLockWaitMs: elapsed,
  storageLimitBytes: pos, reservedBytes: count, otherSharedGrowthBytes: count,
  plannedDistinctAttempts: pos, peakConcurrentDistinctAttempts: pos,
  retention: z.literal('hold_all_no_reclaim'),
});
const baselineSchema = z.strictObject({
  schema: z.literal('audit-snapshot-capacity-baseline:1'),
  environment: environments, observedAt: iso,
  measurementsIncludeIndexesAndToast: z.literal(true),
  sharedRelationsBytes: count, activeRetainedSnapshots: count,
  planInputRowsIncludingHeads: count, planInputScopes: count, largestSqlItemBytes: count,
});
const sampleSchema = z.strictObject({
  schema: z.literal('audit-snapshot-capacity-benchmark:1'),
  environment: environments, observedAt: iso,
  kind: z.literal('isolated_synthetic_end_to_end'),
  measurementsIncludeIndexesAndToast: z.literal(true),
  continuingWritesObserved: z.boolean(),
  snapshotRowsIncludingHeads: pos, scopes: pos, largestSqlItemBytes: pos,
  concurrentDistinctAttempts: pos,
  totalPages: elapsed.positive(), maximumRowsPerPage: elapsed,
  maximumDbPageBytes: elapsed.positive(), maximumHttpPageBytes: elapsed.positive(),
  maxSqlMs: elapsed.positive(), maxApiMs: elapsed.positive(), fullRunMs: elapsed.positive(), maxLockWaitMs: elapsed,
  retainedBytesPerAttemptUpperBound: pos, transientBytesPerAttemptUpperBound: count,
});

// V1 evidence is useful for an isolated estimate, but carries no binding to a
// particular cutover or implementation. Only V2 evidence can answer whether a
// separately selected target is covered.
const scopeSchema = z.strictObject({
  environment: environments,
  cutoverId: z.uuid(),
  verifierRevision: z.string().regex(/^[a-f0-9]{40}$/),
  snapshotContractSha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const scopedPolicySchema = policySchema.extend({
  schema: z.literal('audit-snapshot-capacity-policy:2'), scope: scopeSchema,
});
const scopedBaselineSchema = baselineSchema.extend({
  schema: z.literal('audit-snapshot-capacity-baseline:2'), scope: scopeSchema,
});
const scopedSampleSchema = sampleSchema.extend({
  schema: z.literal('audit-snapshot-capacity-benchmark:2'), scope: scopeSchema,
});
const targetSchema = z.strictObject({
  scope: scopeSchema,
  rowsIncludingHeads: count, scopes: count, largestSqlItemBytes: count,
  distinctAttempts: pos, peakConcurrentDistinctAttempts: pos, forecastThrough: iso,
});

function utc(value: string) {
  const raw = value.includes('.') ? value : value.replace('Z', '.000Z');
  const time = Date.parse(raw);
  return Number.isFinite(time) && new Date(time).toISOString() === raw ? time : NaN;
}

function read<T>(value: unknown, schema: z.ZodType<T>): T {
  const pinned = envelope.safeParse(value);
  requireCondition(pinned.success && pinned.data.bytes.length > 0 && pinned.data.bytes.length <= 16 * 1024
    && sha256(pinned.data.bytes) === pinned.data.independentPinSha256);
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(pinned.data.bytes)); }
  catch { throw new ArchiveFailure('mismatch'); }
  const result = schema.safeParse(raw);
  requireCondition(result.success && pinned.data.bytes.equals(encode(result.data)));
  return result.data;
}

// No network, environment config, DB, automatic cleanup, or scheduler. Pins
// are supplied independently by an operator; they bind bytes, not authority.
export function assessSnapshotCapacity(policyProof: unknown, baselineProof: unknown, sampleProof: unknown,
  expectedEnvironment: unknown, now: number) {
  const parsedEnvironment = environments.safeParse(expectedEnvironment);
  requireCondition(parsedEnvironment.success && Number.isFinite(now));
  const environment = parsedEnvironment.data;
  const policy = read(policyProof, policySchema);
  const baseline = read(baselineProof, baselineSchema);
  const sample = read(sampleProof, sampleSchema);
  return estimate(policy, baseline, sample, environment, now);
}

// Still offline and not a verifier eligibility/success result. A caller needs
// separately fixed target scope and workload, as well as independent pins for
// the approvals and measurements. This does not obtain or attest any of them.
export function assessScopedSnapshotCapacity(policyProof: unknown, baselineProof: unknown, sampleProof: unknown,
  expectedTarget: unknown, now: number) {
  const parsed = targetSchema.safeParse(expectedTarget);
  requireCondition(parsed.success && Number.isFinite(now));
  const target = parsed.data;
  const { scope } = target;
  const policy = read(policyProof, scopedPolicySchema);
  const baseline = read(baselineProof, scopedBaselineSchema);
  const sample = read(sampleProof, scopedSampleSchema);
  for (const evidence of [policy, baseline, sample]) {
    requireCondition(evidence.scope.environment === scope.environment
      && evidence.scope.cutoverId === scope.cutoverId
      && evidence.scope.verifierRevision === scope.verifierRevision
      && evidence.scope.snapshotContractSha256 === scope.snapshotContractSha256);
  }

  const rows = BigInt(target.rowsIncludingHeads);
  const scopes = BigInt(target.scopes);
  const largestItem = BigInt(target.largestSqlItemBytes);
  const forecastThrough = utc(target.forecastThrough);
  requireCondition(scopes <= rows && (rows === BigInt(0) ? largestItem === BigInt(0) : largestItem > BigInt(0))
    && Number.isFinite(forecastThrough) && forecastThrough > now
    && BigInt(target.peakConcurrentDistinctAttempts) <= BigInt(target.distinctAttempts));
  const result = estimate(policy, baseline, sample, scope.environment, now);
  if (rows > BigInt(baseline.planInputRowsIncludingHeads) || scopes > BigInt(baseline.planInputScopes)
    || largestItem > BigInt(baseline.largestSqlItemBytes)
    || BigInt(target.distinctAttempts) > BigInt(policy.plannedDistinctAttempts)
    || forecastThrough > utc(policy.forecastThrough)
    || BigInt(target.peakConcurrentDistinctAttempts) > BigInt(policy.peakConcurrentDistinctAttempts)) {
    return { ...result, status: 'held' as const, holds: [...result.holds, 'target_coverage_incomplete'] };
  }
  return result;
}

function estimate(
  policy: Omit<z.infer<typeof policySchema>, 'schema'>,
  baseline: Omit<z.infer<typeof baselineSchema>, 'schema'>,
  sample: Omit<z.infer<typeof sampleSchema>, 'schema'>,
  environment: z.infer<typeof environments>, now: number,
) {
  requireCondition(policy.environment === environment && baseline.environment === environment && sample.environment === environment);
  const approvedAt = utc(policy.approvedAt);
  const expiresAt = utc(policy.expiresAt);
  const through = utc(policy.forecastThrough);
  const reviewBy = utc(policy.retentionReviewBy);
  const baselineAt = utc(baseline.observedAt);
  const sampleAt = utc(sample.observedAt);
  requireCondition([approvedAt, expiresAt, through, reviewBy, baselineAt, sampleAt].every(Number.isFinite)
    && approvedAt <= now && approvedAt <= expiresAt && approvedAt <= reviewBy && through > now
    && baselineAt <= now && sampleAt <= now);
  const current = BigInt(baseline.sharedRelationsBytes);
  const storageBudget = BigInt(policy.storageLimitBytes) - BigInt(policy.reservedBytes);
  const attempts = BigInt(policy.plannedDistinctAttempts);
  const peakAttempts = BigInt(policy.peakConcurrentDistinctAttempts);
  const plannedRows = BigInt(baseline.planInputRowsIncludingHeads);
  const plannedScopes = BigInt(baseline.planInputScopes);
  const sampledRows = BigInt(sample.snapshotRowsIncludingHeads);
  const sampledScopes = BigInt(sample.scopes);
  requireCondition(storageBudget >= BigInt(0) && peakAttempts <= attempts
    && plannedScopes <= plannedRows && sampledScopes <= sampledRows
    && BigInt(sample.maximumRowsPerPage) <= sampledRows
    && sample.maximumRowsPerPage > 0 && BigInt(sample.maximumRowsPerPage) * BigInt(sample.totalPages) >= sampledRows
    && BigInt(sample.largestSqlItemBytes) < BigInt(sample.maximumDbPageBytes)
    && (plannedRows > BigInt(0) ? BigInt(baseline.largestSqlItemBytes) > BigInt(0) : baseline.largestSqlItemBytes === '0')
    && sample.maxLockWaitMs <= sample.maxSqlMs && sample.maxSqlMs <= sample.fullRunMs && sample.maxApiMs <= sample.fullRunMs);

  const retained = attempts * BigInt(sample.retainedBytesPerAttemptUpperBound);
  const transient = peakAttempts * BigInt(sample.transientBytesPerAttemptUpperBound);
  const forecastPeak = current + retained + transient + BigInt(policy.otherSharedGrowthBytes);
  const holds: string[] = [];
  if (expiresAt < through) holds.push('approval_does_not_cover_horizon');
  if (reviewBy < through) holds.push('retention_review_due');
  if (now - baselineAt > policy.maximumEvidenceAgeMs || now - sampleAt > policy.maximumEvidenceAgeMs) holds.push('evidence_stale');
  // The 100k/multiple-scope/ongoing-write target is the documented rehearsal,
  // distinct from the 200k maximum row budget for an individual scan.
  if (sampledRows < documented.syntheticLoadRows || sampledScopes < BigInt(2)
    || !sample.continuingWritesObserved || sampledRows < plannedRows || sampledScopes < plannedScopes
    || BigInt(sample.largestSqlItemBytes) < BigInt(baseline.largestSqlItemBytes)
    || BigInt(sample.concurrentDistinctAttempts) < peakAttempts) holds.push('rehearsal_coverage_incomplete');
  if (sampledRows > documented.snapshotRows || plannedRows > documented.snapshotRows
    || sample.totalPages > documented.pages || sample.maximumRowsPerPage > documented.pageRows
    || sample.maximumDbPageBytes > documented.dbPageBytes || sample.maximumHttpPageBytes > documented.httpPageBytes
    || sample.maxSqlMs >= documented.sqlMs || sample.maxApiMs >= documented.apiMs || sample.fullRunMs >= documented.runMs) {
    holds.push('documented_pipeline_limit');
  }
  if (sample.maxLockWaitMs > policy.maximumLockWaitMs) holds.push('operator_lock_budget');
  if (forecastPeak > storageBudget) holds.push('operator_storage_budget');

  return {
    status: holds.length ? 'held' as const : 'dry_estimate_only' as const,
    holds,
    sharedRelationsBytes: current.toString(),
    projectedRetainedGrowthBytes: retained.toString(),
    projectedTransientPeakBytes: transient.toString(),
    otherSharedGrowthBytes: policy.otherSharedGrowthBytes,
    projectedPeakBytes: forecastPeak.toString(),
    storageLimitAfterReserveBytes: storageBudget.toString(),
    projectedRetainedSnapshots: (BigInt(baseline.activeRetainedSnapshots) + attempts).toString(),
    assumedReclaimedBytes: '0',
  };
}
