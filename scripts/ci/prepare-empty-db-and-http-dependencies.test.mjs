import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const target = fileURLToPath(new URL('./prepare-empty-db-and-http-dependencies.mjs', import.meta.url));
const ciPath = fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url));
const posix = { skip: process.platform === 'win32' };

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'care-empty-db-prep-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  mkdirSync(join(root, 'supabase'));
  writeFileSync(join(root, 'supabase/config.toml'), options.config ?? 'project_id = "care-record-owner-add-test-123a4"\n');
  for (const name of ['supabase', 'npm']) {
    if (options.missing === name) continue;
    const stub = join(bin, name);
    const expected = name === 'supabase' ? 'db start' : 'ci --omit=dev --ignore-scripts --no-audit --no-fund';
    const other = name === 'supabase' ? 'npm' : 'supabase';
    // The isolated stub receives only marker paths and synthetic exit codes.
    writeFileSync(stub, [
      '#!/bin/bash',
      `if [[ "$*" != '${expected}' ]]; then exit 90; fi`,
      `trap ': > "$MARKERS/${name}.stopped"; exit 143' TERM`,
      `: > "$MARKERS/${name}.started"`,
      'if [[ "$BLOCK" == true ]]; then while :; do /bin/sleep 0.01; done; fi',
      'if [[ "$OVERLAP" == true ]]; then',
      `  for ((i=0;i<100;i++)); do [[ ! -e "$MARKERS/${other}.started" ]] || break; /bin/sleep 0.01; done`,
      `  [[ -e "$MARKERS/${other}.started" ]] || exit 91`,
      'fi',
      `if [[ "$DELAY_PARTNER" == "${name}" ]]; then /bin/sleep 0.20; fi`,
      `: > "$MARKERS/${name}.finished"`,
      `exit "${options[name] ?? 0}"`,
      '',
    ].join('\n'));
    chmodSync(stub, 0o700);
  }
  const env = {
    PATH: bin, MARKERS: root, CI: 'true', GITHUB_ACTIONS: options.github ?? 'true',
    GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: options.attempt ?? '4',
    OVERLAP: options.overlap === false ? 'false' : 'true', BLOCK: options.block === true ? 'true' : 'false',
    DELAY_PARTNER: options.delayPartner ?? '',
  };
  return { cwd: root, env, marker: name => existsSync(join(root, name)) };
}

function run(fx) {
  const result = spawnSync(process.execPath, [target], { cwd: fx.cwd, env: fx.env, encoding: 'utf8', timeout: 5_000 });
  assert.ifError(result.error);
  return result;
}

test('CI runs exactly the same prerequisites in parallel, with both elapsed phases', posix, t => {
  const fx = fixture(t);
  const r = run(fx);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fx.marker('supabase.finished'), true);
  assert.equal(fx.marker('npm.finished'), true);
  assert.match(r.stdout, /^\[empty-db-prep:supabase-start\] \d+\.\d+s ok$/m);
  assert.match(r.stdout, /^\[empty-db-prep:http-dependency-install\] \d+\.\d+s ok$/m);
});

test('DB failure and npm failure are both fatal, and each result waits for both processes', posix, t => {
  for (const [command, status] of [['supabase', 33], ['npm', 41]]) {
    const fx = fixture(t, { [command]: status, delayPartner: command === 'supabase' ? 'npm' : 'supabase' });
    const r = run(fx);
    assert.equal(r.status, status, r.stderr);
    assert.equal(fx.marker('supabase.finished'), true);
    assert.equal(fx.marker('npm.finished'), true);
    assert.match(r.stdout, /failed/);
  }
});

test('a missing executable fails and still joins the other prerequisite', posix, t => {
  const fx = fixture(t, { missing: 'npm', overlap: false });
  const r = run(fx);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Unable to start http-dependency-install/);
  assert.equal(fx.marker('supabase.finished'), true);
});

test('non-Actions, stale or ambiguous disposable project never starts either command', posix, t => {
  for (const options of [
    { github: 'false' }, { attempt: '0' }, { attempt: '5' },
    { config: 'project_id = "care-record"\n' },
    { config: 'project_id = "care-record-owner-add-test-123a4"\nproject_id= "care-record"\n' },
  ]) {
    const fx = fixture(t, options);
    const r = run(fx);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /dedicated disposable/);
    assert.equal(fx.marker('supabase.started'), false);
    assert.equal(fx.marker('npm.started'), false);
  }
});

test('termination reaches both subprocess groups before regression cleanup can proceed', posix, async t => {
  const fx = fixture(t, { block: true });
  const child = spawn(process.execPath, [target], { cwd: fx.cwd, env: fx.env, stdio: 'ignore' });
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM'); });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  for (let i = 0; i < 100 && !(fx.marker('supabase.started') && fx.marker('npm.started')); i += 1) await delay(10);
  assert.equal(fx.marker('supabase.started'), true);
  assert.equal(fx.marker('npm.started'), true);
  child.kill('SIGTERM');
  assert.equal(await exited, 143);
  assert.equal(fx.marker('supabase.stopped'), true);
  assert.equal(fx.marker('npm.stopped'), true);
  assert.equal(fx.marker('supabase.finished'), false);
  assert.equal(fx.marker('npm.finished'), false);
});

test('mandatory workflow retains order and cleanup, and verification proceeds only after both prerequisites', () => {
  const yml = readFileSync(ciPath, 'utf8');
  const job = yml.split('\n  database:\n')[1].split('\n  database-upgrade:\n')[0];
  assert.match(job, /^    if: needs\.scope\.outputs\.database == 'true'$/m);
  assert.doesNotMatch(job, /continue-on-error/);
  const expectedOrder = [
    'Use a disposable project accepted by the concurrency-test guard',
    'run: exec node scripts/ci/prepare-empty-db-and-http-dependencies.mjs',
    'run: supabase db reset',
    'Verify generated database types are current',
    'run: supabase test db',
    'Lint database functions and schema',
    'Verify operator-run audit cutover',
    'Verify concurrent owner operations',
    'Verify internal-work concurrent retries and rollback',
    'Verify audit v2 concurrent allocation',
    'Verify audit verification request retries',
    'run: supabase stop --no-backup',
    'run: git restore --source=HEAD --worktree -- supabase/config.toml',
    'run: node scripts/db/run-session-scope-ci.mjs',
  ];
  let previous = -1;
  for (const phrase of expectedOrder) {
    const i = job.indexOf(phrase);
    assert.ok(i > previous, phrase);
    previous = i;
  }
  assert.ok(job.includes("      - name: Stop local Supabase\n        if: ${{ always() }}\n"));
  assert.doesNotMatch(job, /run: npm ci --omit=dev|run: supabase db start/);
});
