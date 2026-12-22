import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkout = new URL('../../', import.meta.url);
const shell = 'scripts/ci/install-local-e2e-dependencies.sh';
const expectedImages = [
  'postgres:17.6.1.139', 'storage-api:v1.61.3', 'realtime:v2.108.0',
  'gotrue:v2.191.0', 'kong:2.8.1', 'postgrest:v14.13', 'mailpit:v1.30.2', 'imgproxy:v3.8.0',
].map(image => 'ghcr.io/supabase/' + image).sort();

function run(t, {
  registry = 'ghcr.io', pullStatus = '0', npmStatus = '0', requireOverlap = false, timeout = true, timeoutStatus = '0',
} = {}) {
  const work = mkdtempSync(join(tmpdir(), 'care-e2e-deps-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const bin = join(work, 'bin');
  mkdirSync(bin);
  const runLog = join(work, 'runs');
  const pullLog = join(work, 'pulls');
  writeFileSync(runLog, '');
  writeFileSync(pullLog, '');
  const stub = (name, body) => writeFileSync(join(bin, name), '#!/bin/bash\n' + body, { mode: 0o755 });
  stub('npm', [
    'test "$#" -eq 1 && test "$1" = ci || exit 90',
    'printf "npm-ci\\n" >> "$RUN_LOG"',
    'if [[ "$REQUIRE_OVERLAP" == 1 ]]; then',
    '  for ((tries=0; tries<50; tries++)); do [[ ! -s "$PULL_LOG" ]] || break; /bin/sleep 0.02; done',
    '  test -s "$PULL_LOG" || exit 91',
    'fi',
    'exit "$NPM_STATUS"',
  ].join('\n'));
  stub('docker', [
    'test "$#" -eq 3 && test "$1" = pull && test "$2" = -q || exit 92',
    'printf "%s\\n" "$3" >> "$PULL_LOG"',
    'exit "$PULL_STATUS"',
  ].join('\n'));
  if (timeout) stub('timeout', [
    'test "$1" = --kill-after=5s && test "$2" = 45s && test "$3" = xargs || exit 93',
    'if [[ "$TIMEOUT_STATUS" != 0 ]]; then exit "$TIMEOUT_STATUS"; fi',
    'shift 2',
    'exec "$@"',
  ].join('\n'));
  // Expose only the utilities needed by the command; PATH omits real Docker/npm/timeout.
  stub('xargs', 'exec /usr/bin/xargs "$@"');
  const result = spawnSync('/bin/bash', [shell], {
    cwd: checkout,
    env: {
      PATH: bin, RUN_LOG: runLog, PULL_LOG: pullLog,
      SUPABASE_INTERNAL_IMAGE_REGISTRY: registry, NPM_STATUS: npmStatus, PULL_STATUS: pullStatus,
      REQUIRE_OVERLAP: requireOverlap ? '1' : '0', TIMEOUT_STATUS: timeoutStatus,
    },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.ifError(result.error);
  return {
    ...result,
    commands: readFileSync(runLog, 'utf8').trim().split('\n').filter(Boolean),
    images: readFileSync(pullLog, 'utf8').trim().split('\n').filter(Boolean).sort(),
  };
}

test('critical and full workflows use the same dependency command without changing the test entry points or CLI version', () => {
  const full = readFileSync(new URL('.github/workflows/ci-mobile-e2e.yml', checkout), 'utf8');
  const workflow = readFileSync(new URL('.github/workflows/ci.yml', checkout), 'utf8');
  const critical = workflow.split('\n  e2e:\n')[1].split('\n  e2e-desktop-1:\n')[0];
  for (const [job, run] of [[critical, 'critical "\${specs[@]}"'], [full, '--ci-mobile-shard "$E2E_SHARD"']]) {
    assert.match(job, /run: bash scripts\/ci\/install-local-e2e-dependencies\.sh\n\s*- uses: supabase\/setup-cli@v1\n\s*with:\n\s*version: 2\.108\.0/);
    assert.ok(job.includes('node scripts/e2e/run-local.mjs ' + run));
    assert.equal((job.match(/install-local-e2e-dependencies\.sh/g) ?? []).length, 1);
  }
});

test('warms only the pinned images while a single unchanged npm ci is in flight', t => {
  const result = run(t, { requireOverlap: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.commands, ['npm-ci']);
  assert.deepEqual(result.images, expectedImages);
  assert.doesNotMatch(result.stdout, /Incomplete prefetch/);
});

test('partial prefetch failure leaves the unchanged CLI to obtain missing images', t => {
  const result = run(t, { pullStatus: '31', requireOverlap: true });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.commands, ['npm-ci']);
  assert.match(result.stdout, /Incomplete prefetch\. Supabase CLI will fetch missing images/);
});

test('timeout also falls back without failing the locked install', t => {
  const result = run(t, { timeoutStatus: '124' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.commands, ['npm-ci']);
  assert.deepEqual(result.images, []);
  assert.match(result.stdout, /Incomplete prefetch\. Supabase CLI will fetch missing images/);
});

test('npm failure remains a required failure even if prefetch starts', t => {
  const result = run(t, { npmStatus: '37', requireOverlap: true });
  assert.equal(result.status, 37, result.stderr);
  assert.deepEqual(result.commands, ['npm-ci']);
});

test('unmatched registry or missing timeout adds no background pulls and cannot fail npm ci', t => {
  for (const options of [{ registry: 'other.invalid' }, { timeout: false }]) {
    const result = run(t, options);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.commands, ['npm-ci']);
    assert.deepEqual(result.images, []);
  }
});
