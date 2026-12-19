import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { IMAGE_PROOF_SPEC, selectImageFixture } from './image-fixture-selection.mjs';
import { readImageProofSummary } from './image-proof-receipt.mjs';

let directory;
try {
  selectImageFixture(process.env, 'all', [IMAGE_PROOF_SPEC]);
  directory = mkdtempSync(resolve(tmpdir(), 'care155-image-proof-'));
  const stages = resolve(directory, 'stages');
  writeFileSync(stages, '', { mode: 0o600, flag: 'wx' });
  const proc = spawn(process.execPath, ['scripts/e2e/run-local.mjs', 'all', IMAGE_PROOF_SPEC], {
    env: { ...process.env, CARE_155_PROOF_RECEIPT: stages },
    // Browser, server and storage output contains no public proof; never record it.
    stdio: 'ignore',
  });
  const code = await new Promise(resolve => {
    proc.once('error', () => resolve(1));
    proc.once('close', code => resolve(code));
  });
  const result = readImageProofSummary(stages, code);
  for (const [key, value] of Object.entries(result)) console.log(`image_proof_${key}=${value}`);
  if (result.outcome !== 'passed') process.exitCode = 1;
} catch {
  console.error('image_proof_outcome=blocked');
  process.exitCode = 1;
} finally {
  if (directory) rmSync(directory, { recursive: true, force: true });
}
