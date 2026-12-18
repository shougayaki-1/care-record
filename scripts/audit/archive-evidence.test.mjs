import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspectArchiveEvidence } from './archive-evidence.mjs';

const now = Date.parse('2026-12-18T00:00:00.000Z');
const reviewedAt = new Date(now).toISOString();
const digest = 'b'.repeat(64);
const preparation = ['foundation_deployment', 'archive_deployment', 'retention_settings',
  'legacy_preservation', 'identity_separation'];
const operation = ['cutover_and_control_pins', 'complete_archive_readback', 'monitor_and_delivery'];
const packet = (ids = preparation) => ({
  schema: 'audit-archive-evidence:1',
  environment: 'staging',
  checks: Object.fromEntries(ids.map(id =>
    [id, { environment: 'staging', status: 'confirmed', reviewedAt, evidenceSha256: digest }])),
});
const inspect = (input, stage = 'preparation', environment = 'staging') =>
  inspectArchiveEvidence(input, { stage, environment, now });

test('accepts preparation references without claiming operation is ready', () => {
  assert.deepEqual(inspect(packet()), { status: 'evidence_references_complete', missing: [], failed: [] });
  assert.deepEqual(inspect(packet(), 'operation').missing, [...operation, 'archive_receipt_freshness']);
});

test('treats absent, pending, and failed references separately', () => {
  const value = packet();
  delete value.checks.foundation_deployment;
  value.checks.archive_deployment = { environment: 'staging', status: 'pending' };
  value.checks.legacy_preservation = { environment: 'staging', status: 'failed' };
  assert.deepEqual(inspect(value), {
    status: 'evidence_references_incomplete',
    missing: ['foundation_deployment', 'archive_deployment'],
    failed: ['legacy_preservation'],
  });
});

test('rejects references from another environment or unexpected fields', () => {
  const value = packet();
  assert.equal(inspect(value, 'preparation', 'production').status, 'invalid_evidence_packet');
  value.checks.identity_separation.environment = 'production';
  assert.equal(inspect(value).status, 'invalid_evidence_packet');
  value.checks.identity_separation.environment = 'staging';
  value.checks.identity_separation.secret = 'example-not-a-secret';
  assert.deepEqual(inspect(value), { status: 'invalid_evidence_packet' });
});

test('rejects future and invalid time strings and an unbound digest', () => {
  const value = packet();
  const entry = value.checks.identity_separation;
  for (const reviewedAt of ['2026-02-30T00:00:00.000Z', '2026-12-18T00:00:00.001Z', '2026-12-17']) {
    entry.reviewedAt = reviewedAt;
    assert.equal(inspect(value).status, 'invalid_evidence_packet');
  }
  entry.reviewedAt = reviewedAt;
  delete entry.evidenceSha256;
  assert.equal(inspect(value).status, 'invalid_evidence_packet');
});

test('requires a completed readback, not a future receipt or a publisher start timestamp', () => {
  const value = packet([...preparation, ...operation]);
  value.checks.complete_archive_readback = { environment: 'staging', status: 'pending' };
  value.latestCompleteReceiptAt = '2026-12-17T01:00:00.000Z';
  assert.equal(inspect(value, 'operation').status, 'invalid_evidence_packet');
  value.checks.complete_archive_readback = {
    environment: 'staging', status: 'confirmed', evidenceSha256: digest, reviewedAt: '2026-12-17T00:00:00.000Z',
  };
  assert.equal(inspect(value, 'operation').status, 'invalid_evidence_packet');
  value.checks.complete_archive_readback.reviewedAt = reviewedAt;
  assert.equal(inspect(value, 'operation').status, 'evidence_references_complete');
});

test('operation uses the 26-hour boundary without requiring preliminary receipts', () => {
  const value = packet([...preparation, ...operation]);
  value.latestCompleteReceiptAt = new Date(now - 26 * 60 * 60 * 1000).toISOString();
  assert.equal(inspect(value, 'operation').status, 'evidence_references_complete');
  value.latestCompleteReceiptAt = new Date(now - 26 * 60 * 60 * 1000 - 1).toISOString();
  assert.deepEqual(inspect(value, 'operation').failed, ['archive_receipt_freshness']);
  assert.equal(inspect(value).status, 'evidence_references_complete');
});

test('CLI reports fixed errors and never echoes the invalid input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'care-record-archive-evidence-test-'));
  try {
    const path = join(dir, 'packet.json');
    const command = fileURLToPath(new URL('./archive-evidence.mjs', import.meta.url));
    for (const content of ['private-content-marker', ' '.repeat(16 * 1024 + 1), JSON.stringify({ unexpected: 'private-content-marker' })]) {
      writeFileSync(path, content);
      const result = spawnSync(process.execPath, [command, 'staging', 'preparation', path], { encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.equal(result.stderr, '');
      assert.deepEqual(JSON.parse(result.stdout), { status: 'invalid_evidence_packet' });
    }
    if (process.platform !== 'win32') {
      const link = join(dir, 'packet-link.json');
      writeFileSync(path, JSON.stringify(packet()));
      symlinkSync(path, link);
      const result = spawnSync(process.execPath, [command, 'staging', 'preparation', link], { encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.deepEqual(JSON.parse(result.stdout), { status: 'invalid_evidence_packet' });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
