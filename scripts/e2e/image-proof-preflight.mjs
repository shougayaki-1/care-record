import { spawnSync } from 'node:child_process';
import { assertHostedImageProof, IMAGE_PROOF_BRANCH } from './image-fixture-selection.mjs';

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8', timeout: 15_000, maxBuffer: 8192,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  if (result.status !== 0) throw new Error('image_proof_ref_check_failed');
  return result.stdout.trim();
}

try {
  const { head, base } = assertHostedImageProof(process.env);
  if (git(['rev-parse','HEAD']) !== head || git(['merge-base','HEAD',base]) !== base) {
    throw new Error('image_proof_ref_check_failed');
  }
  const refs = git(['ls-remote','--exit-code','https://github.com/shougayaki-1/care-record.git',
    'refs/heads/main', IMAGE_PROOF_BRANCH]).split('\n').map(row => row.split('\t'));
  if (refs.length !== 2 || !refs.some(([sha, name]) => name === 'refs/heads/main' && sha === base)
      || !refs.some(([sha, name]) => name === IMAGE_PROOF_BRANCH && sha === head)) {
    throw new Error('image_proof_ref_check_failed');
  }
  console.log('image_proof_gate=passed');
} catch {
  // Do not echo actor, commit/ref, input values, or subprocess errors.
  console.error('image_proof_gate=rejected');
  process.exitCode = 1;
}
