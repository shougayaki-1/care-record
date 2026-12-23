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
      'if [[ "$LEADER_WITH_DESCENDANT" == supabase && "$0" == */supabase ]]; then',
      `  /bin/bash -c 'trap "" INT TERM; : > "$MARKERS/descendant.ready"; while :; do printf . >> "$MARKERS/descendant.heartbeat"; /bin/sleep 0.025; done' &`,
      '  printf "%s\n" "$!" > "$MARKERS/descendant.pid"',
      'fi',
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
    DELAY_PARTNER: options.delayPartner ?? '', LEADER_WITH_DESCENDANT: options.leaderWithDescendant ?? '',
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

test('a synchronous spawn fault still joins the started partner and drains its leftover descendants', {
  ...posix, timeout: 8_000,
}, async t => {
  const fx = fixture(t, { overlap: false, delayPartner: 'supabase', leaderWithDescendant: 'supabase' });
  // Preload only this fixture process. Unlike ENOENT, a synchronous spawn
  // failure is thrown before there is a child object or a close event.
  const preload = join(fx.cwd, 'spawn-fault.mjs');
  writeFileSync(preload, [
    "import childProcess from 'node:child_process';",
    "import { syncBuiltinESMExports } from 'node:module';",
    'const spawn = childProcess.spawn;',
    'childProcess.spawn = (command, ...args) => {',
    "  if (command === 'npm') throw new Error('synthetic synchronous spawn failure');",
    '  return spawn(command, ...args);',
    '};',
    'syncBuiltinESMExports();',
  ].join('\n'));
  const child = spawn(process.execPath, ['--import', preload, target], { cwd: fx.cwd, env: fx.env, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', text => { diagnostic += text; });
  const heartbeat = () => readFileSync(join(fx.cwd, 'descendant.heartbeat')).length;
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', status => resolve({ status, partnerFinished: fx.marker('supabase.finished') }));
  });
  try {
    // The old faulty launcher may exit before its already-started partner
    // schedules its child. Wait for that fixture's PID so cleanup can find it.
    for (let i = 0; i < 150 && !(fx.marker('descendant.pid') && fx.marker('descendant.heartbeat')); i += 1) await delay(10);
    assert.equal(fx.marker('descendant.pid'), true, diagnostic);
    assert.ok(heartbeat() > 0);
    assert.deepEqual(await exited, { status: 1, partnerFinished: true }, diagnostic);
    assert.equal(fx.marker('npm.started'), false);
    const atExit = heartbeat();
    await delay(150);
    assert.equal(heartbeat(), atExit, 'no descendant still runs when the helper lets CI proceed');
    assert.match(diagnostic, /Unable to start http-dependency-install/);
    assert.doesNotMatch(diagnostic, /synthetic synchronous spawn failure/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    // Clean up this one synthetic child even when the old implementation
    // fails the regression assertion, never signal a process by name.
    if (fx.marker('descendant.pid') && fx.marker('descendant.heartbeat')) {
      const pid = Number(readFileSync(join(fx.cwd, 'descendant.pid'), 'utf8'));
      const before = heartbeat();
      await delay(80);
      if (Number.isSafeInteger(pid) && pid > 1 && heartbeat() > before) {
        try { process.kill(pid, 'SIGKILL'); } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    }
  }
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

test('cancellation waits for and kills an initial-signal-resistant descendant after both leaders exit', {
  ...posix, timeout: 8_000,
}, async t => {
  const fx = fixture(t, { block: true, leaderWithDescendant: 'supabase' });
  const child = spawn(process.execPath, [target], { cwd: fx.cwd, env: fx.env, stdio: 'ignore' });
  let syntheticPid;
  const heartbeat = () => readFileSync(join(fx.cwd, 'descendant.heartbeat')).length;
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    if (syntheticPid && fx.marker('descendant.heartbeat')) {
      const before = heartbeat();
      await delay(80);
      if (fx.marker('descendant.heartbeat') && heartbeat() > before) {
        try { process.kill(syntheticPid, 'SIGKILL'); } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    }
  });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  for (let i = 0; i < 150 && !(fx.marker('supabase.started') && fx.marker('npm.started')
    && fx.marker('descendant.ready') && fx.marker('descendant.pid') && fx.marker('descendant.heartbeat')); i += 1) await delay(10);
  assert.equal(fx.marker('descendant.ready'), true);
  syntheticPid = Number(readFileSync(join(fx.cwd, 'descendant.pid'), 'utf8'));
  assert.ok(Number.isSafeInteger(syntheticPid) && syntheticPid > 1);
  assert.ok(heartbeat() > 0);

  const started = performance.now();
  child.kill('SIGTERM');
  for (let i = 0; i < 100 && !(fx.marker('supabase.stopped') && fx.marker('npm.stopped')); i += 1) await delay(10);
  assert.equal(fx.marker('supabase.stopped'), true);
  assert.equal(fx.marker('npm.stopped'), true);
  assert.equal(child.exitCode, null, 'both leaders have exited without ending the helper');
  const afterLeaders = heartbeat();
  await delay(120);
  assert.ok(heartbeat() > afterLeaders, 'descendant still ran after both leaders stopped');
  assert.equal(await exited, 143);
  assert.ok(performance.now() - started >= 2_900, 'waited until the scoped forced-stop deadline');
  const afterCleanup = heartbeat();
  await delay(150);
  assert.equal(heartbeat(), afterCleanup, 'no remaining descendant wrote after the cleanup boundary');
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
