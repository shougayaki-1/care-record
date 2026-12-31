import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeHistoricalCapture, normalizeReleaseCapture, verifyReleaseHistory } from './check-migration-release-history.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const version = n => `200001010000${String(n).padStart(2, '0')}`;
const filename = row => `${row.version}_${row.name}.sql`;

function fixture(t, withHistory = true) {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-migration-preflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const canonicalDir = join(dir, 'canonical');
  const releaseDir = join(dir, 'release');
  const cleanDir = join(dir, 'clean');
  mkdirSync(canonicalDir); mkdirSync(releaseDir); mkdirSync(cleanDir);
  const regular = [1, 2, 5].map(n => {
    const bytes = `synthetic reviewed bytes ${n}`;
    const row = { version: version(n), name: `normal_${n}`, fileSha256: sha(bytes) };
    writeFileSync(join(releaseDir, filename(row)), bytes);
    writeFileSync(join(cleanDir, filename(row)), bytes);
    return row;
  });
  const entries = (withHistory ? [3, 4] : []).map(n => {
    const bytes = `synthetic private bytes ${n}`;
    const row = { version: version(n), name: `historical_${n}`, fileSha256: sha(bytes), statementSha256: [sha(`synthetic statement A ${n}`), sha(`synthetic statement B ${n}`)], approvedAt: '2001-01-01T00:00:00Z', approvalEvidence: 'synthetic approval', appliedEvidence: 'synthetic application' };
    writeFileSync(join(canonicalDir, filename(row)), bytes);
    copyFileSync(join(canonicalDir, filename(row)), join(releaseDir, filename(row)));
    return row;
  });
  const scope = { schemaVersion: 1, environment: withHistory ? 'production' : 'staging', targetFingerprint: sha('synthetic unique environment') };
  const review = { ...scope, candidateSha: 'a'.repeat(40), reviewedAt: '2001-01-02T00:00:00Z', migrations: regular, approvedNewVersions: [version(5)] };
  const observed = { ...scope, candidateSha: review.candidateSha, historyReadAt: '2001-01-03T00:00:00Z', dryRunAt: '2001-01-03T00:01:00Z', history: [{ version: version(1), name: null }, { version: version(2), name: regular[1].name }, ...entries.map(row => ({ version: row.version, name: row.name, statementSha256: [...row.statementSha256] }))], dryRun: [{ version: version(5), name: regular[2].name }] };
  const registry = { ...scope, entries };
  const registryBytes = Buffer.from(JSON.stringify(registry));
  return { dir, cleanDir, canonicalDir, releaseDir, registry, registryBytes, expectedRegistryHash: sha(registryBytes), review, observed };
}

function assertStopped(input, reason) {
  assert.deepEqual(verifyReleaseHistory(input), { ok: false, reason });
}

test('ordinary history and exact historical difference pass; only new versions planned', t => {
  for (const withHistory of [false, true]) {
    const input = fixture(t, withHistory);
    assert.deepEqual(verifyReleaseHistory(input), { ok: true, phase: 'full', regularApplied: 2, historicalKnown: withHistory ? 2 : 0, plannedNew: 1 });
    const early = { ...input, phase: 'history', releaseDir: input.cleanDir };
    const observed = { ...early.observed }; delete observed.dryRun; delete observed.dryRunAt;
    assert.deepEqual(verifyReleaseHistory({ ...early, observed }), { ok: true, phase: 'history', regularApplied: 2, historicalKnown: withHistory ? 2 : 0, plannedNew: 1 });
  }
});

test('UTC microseconds preserve the exact approval, read and dry-run order and the registry pin', t => {
  const input = fixture(t);
  const timestamp = '2001-01-03T00:00:00';
  const approval = suffix => {
    const registry = structuredClone(input.registry);
    registry.entries[0].approvedAt = timestamp + suffix;
    const registryBytes = Buffer.from(JSON.stringify(registry));
    return { ...input, registryBytes, expectedRegistryHash: sha(registryBytes) };
  };
  input.observed.historyReadAt = timestamp + '.123456Z';
  input.observed.dryRunAt = timestamp + '.123457Z';
  for (const suffix of ['Z', '.1Z', '.123Z', '.123455Z', '.123456Z']) {
    const approved = approval(suffix);
    assert.equal(verifyReleaseHistory(approved).ok, true);
    assert.equal(verifyReleaseHistory({ ...approved, phase: 'history', releaseDir: input.cleanDir }).ok, true);
  }
  assertStopped(approval('.123457Z'), 'REGISTRY_ENTRY');
  assertStopped({ ...approval('.123456Z'), expectedRegistryHash: input.expectedRegistryHash }, 'REGISTRY_DIGEST_MISMATCH');
  const approved = approval('.123000Z');
  assertStopped({ ...approved, review: { ...input.review, reviewedAt: timestamp + '.123457Z' } }, 'READBACK_ORDER');
  assertStopped({ ...approved, observed: { ...input.observed, dryRunAt: timestamp + '.123455Z' } }, 'READBACK_ORDER');
  input.observed.historyReadAt = timestamp + '.123Z';
  assert.equal(verifyReleaseHistory(approved).ok, true);
  for (const suffix of ['.123001Z', '.1230000Z', 'Z ', '.1+00:00', '.Z', '.12xZ']) {
    assertStopped(approval(suffix), 'REGISTRY_ENTRY');
  }
  for (const value of ['2001-02-29T00:00:00Z', '2001-01-02T24:00:00Z', null]) {
    assertStopped({ ...approved, review: { ...input.review, reviewedAt: value } }, 'READBACK_ORDER');
  }
});

test('unknown, mismatched historical names or ordered statements fail closed', t => {
  const input = fixture(t);
  const original = structuredClone(input.observed.history);
  input.observed.history[2].version = version(0);
  input.observed.history.sort((a, b) => a.version.localeCompare(b.version));
  assertStopped(input, 'UNKNOWN_HISTORY');
  input.observed.history = structuredClone(original);
  input.observed.history[2].name = 'different_name';
  assertStopped(input, 'HISTORICAL_FINGERPRINT_MISMATCH');
  input.observed.history = structuredClone(original);
  input.observed.history[2].statementSha256.reverse();
  assertStopped(input, 'HISTORICAL_FINGERPRINT_MISMATCH');
  input.observed.history = structuredClone(original);
  input.observed.history[2].statementSha256.pop();
  assertStopped(input, 'HISTORICAL_FINGERPRINT_MISMATCH');
  input.observed.history = structuredClone(original);
  input.observed.history.pop();
  assertStopped(input, 'HISTORICAL_ENTRY_MISSING');
});

test('missing, changed or unreviewed evidence and canonical file fail', t => {
  const input = fixture(t);
  assertStopped({ ...input, expectedRegistryHash: '0'.repeat(64) }, 'REGISTRY_DIGEST_MISMATCH');
  const changed = structuredClone(input.registry); changed.entries[0].approvalEvidence = '';
  const registryBytes = Buffer.from(JSON.stringify(changed));
  assertStopped({ ...input, registryBytes, expectedRegistryHash: sha(registryBytes) }, 'REGISTRY_ENTRY');
  const canonical = join(input.canonicalDir, filename(input.registry.entries[0]));
  writeFileSync(canonical, 'changed synthetic bytes');
  assertStopped(input, 'CANONICAL_FILE_MISMATCH');
  rmSync(canonical);
  assertStopped(input, 'INPUT_OR_READ_FAILURE');
});

test('cannot reuse another environment, target, candidate or older observation', t => {
  const input = fixture(t);
  for (const [field, value] of [['environment', 'staging'], ['targetFingerprint', sha('wrong project')], ['candidateSha', 'b'.repeat(40)]]) {
    assertStopped({ ...input, observed: { ...input.observed, [field]: value } }, 'SCOPE_MISMATCH');
  }
  assertStopped({ ...input, observed: { ...input.observed, historyReadAt: '2001-01-01T00:00:00Z' } }, 'READBACK_ORDER');
});

test('ordinary history gaps or reordered snapshots are never considered new additions', t => {
  const input = fixture(t);
  assertStopped({ ...input, observed: { ...input.observed, history: input.observed.history.slice(1) } }, 'HISTORY_GAP_OR_REORDER');
  assertStopped({ ...input, observed: { ...input.observed, history: [...input.observed.history].reverse() } }, 'REMOTE_HISTORY_ORDER');
  assertStopped({ ...input, review: { ...input.review, approvedNewVersions: [] } }, 'APPROVED_NEW_SET_MISMATCH');
});

test('planned set must contain only reviewed new versions, no known history, no missing files', t => {
  const input = fixture(t);
  const old = input.observed.history[2];
  assertStopped({ ...input, observed: { ...input.observed, dryRun: [{ version: old.version, name: old.name }, ...input.observed.dryRun] } }, 'DRY_RUN_SET_MISMATCH');
  assertStopped({ ...input, observed: { ...input.observed, dryRun: [] } }, 'DRY_RUN_SET_MISMATCH');
  const extra = join(input.releaseDir, '20000101000008_extra.sql');
  writeFileSync(extra, 'synthetic unknown');
  assertStopped(input, 'RELEASE_FILE_SET');
  rmSync(extra);
  writeFileSync(join(input.releaseDir, filename(input.review.migrations[2])), 'changed synthetic release file');
  assertStopped(input, 'RELEASE_FILE_HASH');
});

test('offline CLI exits nonzero and returns only a reason code, never raw private inputs', t => {
  const input = fixture(t);
  const reviewPath = join(input.dir, 'review-private.json');
  const observedPath = join(input.dir, 'observed-private.json');
  const registryPath = join(input.dir, 'registry-private.json');
  writeFileSync(reviewPath, JSON.stringify(input.review));
  writeFileSync(observedPath, JSON.stringify(input.observed));
  writeFileSync(registryPath, input.registryBytes);
  const args = [fileURLToPath(new URL('./check-migration-release-history.mjs', import.meta.url)), 'full', reviewPath, observedPath, registryPath, input.expectedRegistryHash, input.canonicalDir, input.releaseDir];
  const success = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(success.status, 0);
  assert.deepEqual(JSON.parse(success.stdout), { ok: true, phase: 'full', regularApplied: 2, historicalKnown: 2, plannedNew: 1 });
  assert.equal(success.stderr, '');
  writeFileSync(observedPath, 'invalid PRIVATE_TEST_SENTINEL content');
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout), { ok: false, reason: 'INPUT_OR_READ_FAILURE' });
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes('PRIVATE_TEST_SENTINEL'));
});


test('existing capture format imports manifest paths, history columns and ordered statement fingerprints without manual rows', t => {
  const input = fixture(t);
  const all = [...input.review.migrations, ...input.registry.entries].sort((a, b) => a.version.localeCompare(b.version));
  const paths = all.map(row => ({ path: `supabase/migrations/${filename(row)}`, sha256: row.fileSha256 }));
  const manifest = { environment: input.review.environment, sourceHead: input.review.candidateSha, paths, pending: input.observed.dryRun.map(filename) };
  const context = { candidateSha: input.review.candidateSha, environment: input.review.environment, targetFingerprint: input.review.targetFingerprint, reviewedAt: input.review.reviewedAt, historyReadAt: input.observed.historyReadAt, dryRunAt: input.observed.dryRunAt };
  const receipt = { history: all.map(row => [row.version, input.observed.history.some(h => h.version === row.version) ? row.version : '']), pending: input.observed.dryRun.map(filename) };
  const metadata = { rows: input.registry.entries.map(row => ({ version: row.version, name: row.name, statement_count: row.statementSha256.length, statements_fingerprint: sha('synthetic aggregate') })) };
  const fingerprints = { rows: input.registry.entries.flatMap(row => row.statementSha256.map((hash, i) => ({ version: row.version, statement_position: i + 1, statement_sha256: hash, statement_bytes: 11 }))).reverse() };
  const normalized = normalizeReleaseCapture({ phase: 'full', context, manifest, receipt, metadata, fingerprints, registry: input.registry });
  assert.deepEqual(verifyReleaseHistory({ ...input, ...normalized }), { ok: true, phase: 'full', regularApplied: 2, historicalKnown: 2, plannedNew: 1 });
  const malformed = structuredClone(fingerprints); malformed.rows.pop();
  assert.throws(() => normalizeHistoricalCapture(metadata, malformed), { code: 'CAPTURE_STATEMENT_COUNT' });
  const badTable = structuredClone(receipt); badTable.history[0][0] = '';
  assert.throws(() => normalizeReleaseCapture({ phase: 'full', context, manifest, receipt: badTable, metadata, fingerprints, registry: input.registry }), { code: 'CAPTURE_LOCAL_MISMATCH' });
  const badManifest = structuredClone(manifest); badManifest.paths.find(row => row.path.endsWith(filename(input.registry.entries[0]))).sha256 = 'f'.repeat(64);
  assert.throws(() => normalizeReleaseCapture({ phase: 'full', context, manifest: badManifest, receipt, metadata, fingerprints, registry: input.registry }), { code: 'CAPTURE_OVERLAY_MISMATCH' });
  const config = { context, canonicalDir: input.canonicalDir, releaseDir: input.releaseDir, registryPath: join(input.dir, 'registry.json') };
  writeFileSync(config.registryPath, input.registryBytes);
  for (const [name, value] of Object.entries({ manifest, receipt, metadata, fingerprints })) {
    const path = join(input.dir, `${name}.json`); const bytes = JSON.stringify(value); writeFileSync(path, bytes); config[name] = { path, sha256: sha(bytes) };
  }
  const configPath = join(input.dir, 'capture-config.json'); writeFileSync(configPath, JSON.stringify(config));
  const args = [fileURLToPath(new URL('./check-migration-release-history.mjs', import.meta.url)), 'capture', 'full', configPath, input.expectedRegistryHash];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(result.status, 0); assert.deepEqual(JSON.parse(result.stdout), { ok: true, phase: 'full', regularApplied: 2, historicalKnown: 2, plannedNew: 1 });
  // The same existing receipt files and reviewed digest variables can be used
  // directly; the caller does not have to construct a descriptor at all.
  const direct = [fileURLToPath(new URL('./check-migration-release-history.mjs', import.meta.url)), 'direct', 'full', context.environment, context.candidateSha, context.targetFingerprint, context.reviewedAt, context.historyReadAt, context.dryRunAt,
    ...['manifest', 'receipt', 'metadata', 'fingerprints'].flatMap(key => [config[key].path, config[key].sha256]), config.registryPath, input.expectedRegistryHash, input.canonicalDir, input.releaseDir];
  rmSync(configPath);
  const directResult = spawnSync(process.execPath, direct, { encoding: 'utf8' });
  assert.equal(directResult.status, 0); assert.equal(directResult.stdout, result.stdout);
  writeFileSync(config.metadata.path, 'unreviewed PRIVATE_SAMPLE');
  const failed = spawnSync(process.execPath, direct, { encoding: 'utf8' });
  assert.equal(failed.status, 1); assert.deepEqual(JSON.parse(failed.stdout), { ok: false, reason: 'CAPTURE_DIGEST_MISMATCH' });
  assert.equal(failed.stderr, '');
});
