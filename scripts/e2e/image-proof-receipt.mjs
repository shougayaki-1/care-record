import { closeSync, constants, fstatSync, openSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const stages = ['preflight', 'upload', 'saved', 'read_reload', 'leave_expiry'];
const limit = 128;

function readReceipt(fd) {
  const meta = fstatSync(fd);
  if (!meta.isFile() || (meta.mode & 0o777) !== 0o600 || meta.size > limit) throw Error('image_proof_receipt_invalid');
  const bytes = Buffer.alloc(limit + 1);
  const length = readSync(fd, bytes, 0, bytes.length, 0);
  if (length > limit) throw Error('image_proof_receipt_invalid');
  if (length === 0) return [];
  const text = bytes.toString('utf8', 0, length);
  if (!text.endsWith('\n')) throw Error('image_proof_receipt_invalid');
  return text.slice(0, -1).split('\n');
}

export function validateImageProofStages(observed, code) {
  const ordered = observed.length <= stages.length && observed.every((stage, i) => stage === stages[i]);
  const receipt = Object.fromEntries(stages.map((stage, i) => [
    stage, ordered && observed[i] === stage ? 'observed' : 'unconfirmed',
  ]));
  return { ...receipt, outcome: code === 0 && ordered && observed.length === stages.length ? 'passed' : 'not_verified' };
}

export function recordImageProofStage(stage, env = process.env) {
  const path = env.CARE_155_PROOF_RECEIPT;
  if (env.APP_ENV !== 'test' || env.E2E_TEST_ENV !== 'true' || env.CARE_155_HOSTED_IMAGE_PROOF !== 'true'
      || !path || path !== resolve(path) || basename(path) !== 'stages' || !basename(dirname(path)).startsWith('care155-image-proof-')
      || !stages.includes(stage)) throw Error('image_proof_receipt_invalid');
  const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_NOFOLLOW);
  try {
    const recorded = readReceipt(fd);
    if (recorded.some((value, i) => value !== stages[i]) || stage !== stages[recorded.length]) {
      throw Error('image_proof_invalid_stage');
    }
    if (stage === 'upload') {
      // One exclusive claim in this disposable runner, even if two processes
      // reached the browser step by mistake. No shared or durable lock is used.
      writeFileSync(resolve(dirname(path), 'upload-started'), '', { flag: 'wx', mode: 0o600 });
    }
    writeSync(fd, stage + '\n', null, 'utf8');
  } finally { closeSync(fd); }
}

export function readImageProofSummary(path, code) {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return validateImageProofStages(readReceipt(fd), code); }
    finally { closeSync(fd); }
  } catch { return validateImageProofStages([], 1); }
}
