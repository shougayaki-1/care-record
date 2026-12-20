import assert from 'node:assert/strict';
import { test } from 'vitest';
import { buildStagingPreparationDraft } from '../../../scripts/audit/staging-preparation-draft.mjs';

const now = Date.parse('2026-12-19T01:00:00.000Z');
const start = '2026-12-19T00:40:00.000Z';
const reviewedAt = '2026-12-19T00:30:00.000Z';
const evidenceSha256 = 'b'.repeat(64);
const invalid = { status: 'invalid_staging_preparation_draft' };

function input() {
  const proof = () => ({ environment: 'staging', status: 'confirmed', reviewedAt, evidenceSha256 });
  return { monitoringStartedAt: start, evidence: { schema: 'audit-archive-evidence:1', environment: 'staging', checks: {
    foundation_deployment: proof(), archive_deployment: proof(), retention_settings: proof(),
    legacy_preservation: proof(), identity_separation: proof(),
  } } };
}

test('returns only the canonical pre-cutover candidate, with no destination, pin or receipt', () => {
  const source = input();
  const before = structuredClone(source);
  assert.deepEqual(buildStagingPreparationDraft(source, now), {
    status: 'staging_preparation_draft_only',
    draft: { schema: 'audit-control:1', environment: 'staging', cutoverId: 'pre-cutover',
      baselineFinalized: false, baseline: null, monitoringStartedAt: start },
  });
  assert.deepEqual(source, before);
});

test('reports missing and failed references without preparing a draft', () => {
  const source = input();
  const { foundation_deployment: omitted, ...checks } = source.evidence.checks;
  assert.equal(omitted.status, 'confirmed');
  const evidence = { ...source.evidence, checks: { ...checks,
    identity_separation: { environment: 'staging', status: 'failed' },
  } };
  assert.deepEqual(buildStagingPreparationDraft({ ...source, evidence }, now), {
    status: 'staging_preparation_references_incomplete',
    missing: ['foundation_deployment'], failed: ['identity_separation'],
  });
});

test('rejects evidence for another environment, including individual cross-environment references', () => {
  const source = input();
  source.evidence.environment = 'production';
  assert.deepEqual(buildStagingPreparationDraft(source, now), invalid);
  source.evidence.environment = 'staging';
  source.evidence.checks.legacy_preservation.environment = 'production';
  assert.deepEqual(buildStagingPreparationDraft(source, now), invalid);
});

test('rejects future or malformed timestamps and caller-supplied operational fields', () => {
  for (const monitoringStartedAt of [
    '2026-12-19T01:00:00.001Z', '2026-12-19T00:40:00Z', '2026-02-30T00:00:00.000Z',
  ]) {
    assert.deepEqual(buildStagingPreparationDraft({ ...input(), monitoringStartedAt }, now), invalid);
  }
  assert.deepEqual(buildStagingPreparationDraft(input(), NaN), invalid);
  assert.deepEqual(buildStagingPreparationDraft({ ...input(), cutoverId: 'unexpected' }, now), invalid);
});

test('does not infer permission from malformed or future-dated reference data', () => {
  const source = input();
  source.evidence.checks.legacy_preservation.reviewedAt = '2026-12-19T01:00:00.001Z';
  assert.deepEqual(buildStagingPreparationDraft(source, now), invalid);
  source.evidence.checks.legacy_preservation.reviewedAt = reviewedAt;
  source.evidence.checks.legacy_preservation.evidenceSha256 = 'missing-shape';
  assert.deepEqual(buildStagingPreparationDraft(source, now), invalid);
});
