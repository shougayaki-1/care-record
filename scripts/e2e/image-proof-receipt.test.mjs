import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { readImageProofSummary, recordImageProofStage, validateImageProofStages } from './image-proof-receipt.mjs';

test('fixed enum receipt accepts the normal completed flow with no payload or path in the summary', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'care155-image-proof-'));
  try {
    const path = resolve(dir, 'stages');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const env = { APP_ENV: 'test', E2E_TEST_ENV: 'true', CARE_155_HOSTED_IMAGE_PROOF: 'true', CARE_155_PROOF_RECEIPT: path };
    for (const stage of ['preflight','upload','saved','read_reload','leave_expiry']) recordImageProofStage(stage, env);
    assert.equal(readFileSync(path, 'utf8'), 'preflight\nupload\nsaved\nread_reload\nleave_expiry\n');
    assert.deepEqual(readImageProofSummary(path, 0), { preflight: 'observed', upload: 'observed', saved: 'observed',
      read_reload: 'observed', leave_expiry: 'observed', outcome: 'passed' });
    assert.equal(readImageProofSummary(path, 1).outcome, 'not_verified');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('a partial run is not proof of a save or an expiry', () => {
  assert.deepEqual(validateImageProofStages(['preflight','upload'], 0), {
    preflight: 'observed', upload: 'observed', saved: 'unconfirmed',
    read_reload: 'unconfirmed', leave_expiry: 'unconfirmed', outcome: 'not_verified',
  });
});
test('the stage recorder refuses a second upload event before a second browser action can start', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'care155-image-proof-'));
  try {
    const path = resolve(dir, 'stages');
    writeFileSync(path, '', { mode: 0o600, flag: 'wx' });
    const env = { APP_ENV: 'test', E2E_TEST_ENV: 'true', CARE_155_HOSTED_IMAGE_PROOF: 'true', CARE_155_PROOF_RECEIPT: path };
    recordImageProofStage('preflight', env);
    recordImageProofStage('upload', env);
    assert.throws(() => recordImageProofStage('upload', env), /invalid_stage/);
    assert.equal(readFileSync(path, 'utf8'), 'preflight\nupload\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
