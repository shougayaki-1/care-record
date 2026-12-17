import { describe, expect, it } from 'vitest';
import { encode, sha256 } from '@/utils/auditArchive/contracts';
import { candidateV2InventoryDigest, inspectCandidateReadback } from './candidateReceipt';

const when = Date.parse('2026-12-18T00:10:00Z');
const cutoverId = '15200000-0000-4000-8000-000000000004';
const existing = (name: string, generation = '90071992547409931234') =>
  ({ name, generation, size: '7', digest: 'a'.repeat(64) });
const scopeRows = [
  { scope: 'global', sequence: '1', hash: 'b'.repeat(64) },
  { scope: 'org:15200000-0000-4000-8000-000000000005', sequence: '2', hash: 'c'.repeat(64) },
];
const headDigest = sha256(encode(scopeRows.map(row => [row.scope, row.sequence, row.hash])));
const v1Digest = 'e'.repeat(64);
const v2Inventory = new Map([
  ['global/1', '9'.repeat(64)],
  [`${scopeRows[1].scope}/1`, '8'.repeat(64)],
  [`${scopeRows[1].scope}/2`, '7'.repeat(64)],
]);
const v2InventoryDigest = candidateV2InventoryDigest(v2Inventory);
const anchors = {
  cutoverId, ordinal: '1',
  control: existing(`control/local/${cutoverId}/control.json`),
  baseline: existing(`control/local/${cutoverId}/baseline.json`),
  manifest: existing(`archive/local/${cutoverId}/manifests/1.json`),
};
const identity = { environment: 'local', runId: '123', attempt: '1', startedAt: '2026-12-18T00:00:00Z' };
const base = {
  schema: 'audit-verification-candidate:1', status: 'evidence_only', verifierVersion: 'audit-verifier:1',
  ...identity, ...anchors, runUrl: 'https://github.com/shougayaki-1/care-record/actions/runs/123',
  completedAt: '2026-12-18T00:05:00Z',
  coverage: { v1Rows: '2', v1Digest, recomputedV1Rows: '2', anomalousV1Rows: '0', v2Rows: '3',
    v2InventoryDigest, scopes: '2', headsDigest: headDigest, pages: '3', finalPage: true, historicalVerdict: 'unresolved' },
};
const evidence = {
  ...identity, ...anchors, observedManifest: anchors.manifest,
  snapshot: { v1Rows: '2', v1Digest, v2Rows: '3', v2InventoryDigest, heads: scopeRows,
    recomputedV1Rows: '2', anomalousV1Rows: '0', pages: '3', finalPage: true },
  archive: { v1Rows: '2', v1Digest, v2Rows: '3', v2InventoryDigest, heads: [...scopeRows].reverse(),
    complete: true, completeAt: '2026-12-17T23:53:00Z' },
};
function proof(value: unknown = base, data = evidence) {
  const bytes = encode(value);
  const ref = {
    ...existing('verification/local/candidates/123/1.json'),
    size: String(bytes.length), digest: sha256(bytes),
  };
  return { ref, bytes, expected: { ...data, resultReadbackPin: ref } };
}
function inspect(value: ReturnType<typeof proof>) {
  return inspectCandidateReadback(value.ref, value.bytes, value.expected, when);
}
function rejects(call: () => unknown, category: string) {
  expect(call).toThrow(expect.objectContaining({ category }));
}
describe('unissued audit receipt candidate readback', () => {
  it('commits to v2 entries in scope/numeric-order without depending on iteration order', () => {
    const global = new Map([['global/10', 'a'.repeat(64)], ['global/2', 'b'.repeat(64)]]);
    const known = sha256(encode(['audit-verification-v2-inventory:1',
      [['global/2', 'b'.repeat(64)], ['global/10', 'a'.repeat(64)]]]));
    expect(candidateV2InventoryDigest(global)).toBe(known);
    expect(candidateV2InventoryDigest(new Map([...v2Inventory].reverse()))).toBe(v2InventoryDigest);
    const different = new Map(v2Inventory);
    different.set('global/1', 'f'.repeat(64));
    expect(candidateV2InventoryDigest(different)).not.toBe(v2InventoryDigest);
    rejects(() => candidateV2InventoryDigest(new Map([['global/01', 'a'.repeat(64)]])), 'mismatch');
  });
  it('only returns evidence_only after independently pinned, complete coverage is read back', () => {
    expect(inspect(proof())).toEqual({ status: 'evidence_only' });
  });
  it('rejects missing anchors even when both inventories are empty', () => {
    const scenario = proof();
    rejects(() => inspectCandidateReadback(scenario.ref, scenario.bytes,
      { ...scenario.expected, baseline: undefined, snapshot: { ...evidence.snapshot, heads: [] },
        archive: { ...evidence.archive, heads: [] } }, when), 'mismatch');
  });
  it('does not round independent readback pins or accept replaced target generations or altered bytes', () => {
    const fixture = proof();
    rejects(() => inspectCandidateReadback({ ...fixture.ref, generation: '90071992547409931235' },
      fixture.bytes, fixture.expected, when), 'mismatch');
    rejects(() => inspect({ ...fixture, bytes: Buffer.from(fixture.bytes.toString().replace('verifier:1', 'verifier:2')) }), 'mismatch');
    rejects(() => inspect(proof(base, { ...evidence,
      observedManifest: { ...anchors.manifest, generation: '90071992547409931235' } })), 'mismatch');
  });
  it('holds truncated pages, stale or unfinished archives, unresolved v1 coverage, or a newer unarchived tail', () => {
    for (const snapshot of [
      { ...evidence.snapshot, finalPage: false }, { ...evidence.snapshot, pages: '10001' },
      { ...evidence.snapshot, recomputedV1Rows: '1' }, { ...evidence.snapshot, anomalousV1Rows: '1' },
      { ...evidence.snapshot, v2Rows: '4' },
    ]) rejects(() => inspect(proof(base, { ...evidence, snapshot })), 'incomplete');
    for (const archive of [
      { ...evidence.archive, complete: false },
      { ...evidence.archive, completeAt: '2026-12-16T22:04:59Z' },
    ]) rejects(() => inspect(proof(base, { ...evidence, archive })), 'incomplete');
  });
  it('rejects omitted, conflicting and duplicate heads and inventory/summary mismatches', () => {
    for (const archive of [
      { ...evidence.archive, heads: scopeRows.slice(0, 1) },
      { ...evidence.archive, heads: [{ ...scopeRows[0], sequence: '2' }, scopeRows[0]] },
      { ...evidence.archive, heads: [{ ...scopeRows[0], hash: 'd'.repeat(64) }, scopeRows[1]] },
      { ...evidence.archive, v2InventoryDigest: 'd'.repeat(64) },
    ]) rejects(() => inspect(proof(base, { ...evidence, archive })), 'mismatch');
    rejects(() => inspect(proof({ ...base, coverage: { ...base.coverage, scopes: '1' } })), 'mismatch');
  });
  it('cannot represent success or a historical integrity claim', () => {
    for (const bad of [
      { ...base, status: 'success' }, { ...base, environment: 'staging' },
      { ...base, runId: '321' }, { ...base, attempt: '2' },
      { ...base, completedAt: '2026-12-18T00:11:00Z' },
      { ...base, completedAt: '2026-11-31T00:05:00Z' },
      { ...base, coverage: { ...base.coverage, historicalVerdict: 'validated' } },
      { ...base, privateLog: 'synthetic-private-marker' },
    ]) rejects(() => inspect(proof(bad)), 'mismatch');
  });
  it('rejects oversized or ambiguous encodings even with a matching caller pin', () => {
    const fixture = proof();
    for (const bytes of [
      Buffer.alloc(16 * 1024 + 1),
      Buffer.from(fixture.bytes.toString().replace('"status":"evidence_only"', '"status":"success","status":"evidence_only"')),
    ]) {
      const ref = { ...fixture.ref, size: String(bytes.length), digest: sha256(bytes) };
      rejects(() => inspectCandidateReadback(ref, bytes, { ...fixture.expected, resultReadbackPin: ref }, when), 'mismatch');
    }
  });
});
