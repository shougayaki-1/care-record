import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildEdge, denoVersion } from './build.mjs';

const repositoryLock = readFileSync(new URL('./edge-deno.lock', import.meta.url));
const ok = { status: 0 };
const versionResult = { ...ok, stdout: `deno ${denoVersion} (stable)\n` };

function fakeDeno(path) {
  writeFileSync(join(path, 'deno'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  return path;
}

function cache(t) {
  const path = mkdtempSync(join(tmpdir(), 'care-record-edge-cache-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  writeFileSync(join(path, 'edge-deno.lock'), repositoryLock);
  return path;
}

test('version and both phases run the same absolute executable through the network sandbox', t => {
  const cacheDir = cache(t);
  const binaryDir = cache(t);
  const launchDir = cache(t);
  const binary = join(binaryDir, 'deno-fixed');
  writeFileSync(binary, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  symlinkSync(binary, join(launchDir, 'deno'));
  const phases = [];
  assert.equal(buildEdge({ cacheDir, searchPath: launchDir, host: 'darwin', run(command, args) {
    assert.equal(command, '/usr/bin/sandbox-exec');
    const [program, phase] = args.slice(2);
    if (program === '/usr/bin/true') {
      phases.push('probe');
      return ok;
    }
    assert.equal(program, realpathSync(binary));
    phases.push(phase);
    if (phase === '--version') return versionResult;
    if (phase === 'bundle') writeFileSync(args[args.indexOf('--output') + 1], 'synthetic JS');
    return ok;
  } }), 'edge_build_ok');
  assert.deepEqual(phases, ['probe', '--version', 'check', 'bundle']);
});

test('fixed Deno absence or version mismatch cannot pass', t => {
  const cacheDir = cache(t);
  assert.equal(buildEdge({ cacheDir, searchPath: cache(t), host: 'darwin', run: () => assert.fail('must not spawn') }), 'deno_missing');
  fakeDeno(cacheDir);
  for (const [version, expected] of [
    [{ ...ok, stdout: 'deno 2.9.8\n' }, 'deno_version_mismatch'],
    [{ status: 2 }, 'deno_version_check_failed'],
  ]) {
    assert.deepEqual(simulatedBuild(cacheDir, { '--version': version }), {
      status: expected,
      phases: ['probe', '--version'],
    });
  }
});

test('missing isolated dependency cache fails before executing Deno', t => {
  const searchPath = fakeDeno(cache(t));
  const out = buildEdge({ cacheDir: 'relative', searchPath, host: 'darwin', run: () => assert.fail('must not spawn') });
  assert.equal(out, 'edge_cache_required');
});

test('missing, empty or non-regular Deno lock cannot fall back to dependency discovery', t => {
  const cacheDir = fakeDeno(cache(t));
  const lockPath = join(cacheDir, 'edge-deno.lock');
  const run = () => assert.fail('must not spawn');
  rmSync(lockPath);
  assert.equal(buildEdge({ cacheDir, searchPath: cacheDir, host: 'darwin', run }), 'edge_lock_required');
  writeFileSync(lockPath, '');
  assert.equal(buildEdge({ cacheDir, searchPath: cacheDir, host: 'darwin', run }), 'edge_lock_required');
  rmSync(lockPath);
  const otherFile = join(cacheDir, 'not-approved.lock');
  writeFileSync(otherFile, '{}\n');
  symlinkSync(otherFile, lockPath);
  assert.equal(buildEdge({ cacheDir, searchPath: cacheDir, host: 'darwin', run }), 'edge_lock_required');
});

test('an artifact lock that diverges from the reviewed graph is rejected before sandbox or build', t => {
  const cacheDir = fakeDeno(cache(t));
  const changed = Buffer.from(repositoryLock);
  changed[0] = 0x20;
  for (const unapproved of [Buffer.from('{}'), changed]) {
    writeFileSync(join(cacheDir, 'edge-deno.lock'), unapproved);
    assert.deepEqual(simulatedBuild(cacheDir), {
      status: 'edge_lock_mismatch',
      phases: [],
    });
  }
});

for (const [host, sandbox, prefix] of [
  ['linux', '/usr/bin/unshare', ['--user', '--map-root-user', '--net', '--']],
  ['darwin', '/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default) (deny network*)']],
]) {
  test(`uses fixed real entry and OS sandbox for both Deno phases on ${host}`, t => {
    const cacheDir = cache(t);
    const searchPath = fakeDeno(cache(t));
    const canonicalDeno = realpathSync(join(searchPath, 'deno'));
    const invocations = [];
    assert.equal(buildEdge({ cacheDir, searchPath, host, run(command, args, options) {
      assert.equal(options.env.PATH, searchPath);
      assert.deepEqual(Object.keys(options.env).sort(), ['DENO_DIR', 'DENO_NO_UPDATE_CHECK', 'HOME', 'PATH', 'TMPDIR']);
      assert.equal(command, sandbox);
      assert.deepEqual(args.slice(0, prefix.length), prefix);
      const wrapped = args.slice(prefix.length);
      if (wrapped[0] === '/usr/bin/true') {
        invocations.push({ phase: 'probe', cwd: options.cwd });
        assert.notEqual(options.env.DENO_DIR, cacheDir);
        return ok;
      }
      assert.equal(wrapped[0], canonicalDeno);
      if (wrapped[1] === '--version') {
        assert.notEqual(options.env.DENO_DIR, cacheDir);
        invocations.push({ phase: 'version', cwd: options.cwd });
        return versionResult;
      }
      assert.equal(options.env.DENO_DIR, cacheDir);
      assert.ok(['check', 'bundle'].includes(wrapped[1]));
      invocations.push({ phase: wrapped[1], cwd: options.cwd });
      assert.equal(wrapped.includes('--cached-only'), wrapped[1] === 'check');
      if (wrapped[1] === 'bundle') {
        assert.ok(wrapped.includes('--platform=deno'));
        writeFileSync(wrapped[wrapped.indexOf('--output') + 1], 'synthetic JavaScript bundle\n');
      }
      assert.ok(wrapped.includes('--node-modules-dir=none'));
      const frozenFile = join(options.cwd, 'edge-deno.lock');
      assert.ok(wrapped.includes(`--lock=${frozenFile}`));
      assert.deepEqual(readFileSync(frozenFile), repositoryLock);
      if (wrapped[1] === 'check') writeFileSync(join(cacheDir, 'edge-deno.lock'), '{}');
      assert.ok(wrapped.includes('--frozen-lockfile'));
      assert.ok(!wrapped.includes('--no-lock'));
      assert.ok(wrapped.at(-1).endsWith('/supabase/functions/care-record-mcp/index.ts'));
      return ok;
    } }), 'edge_build_ok');
    assert.deepEqual(invocations.map(({ phase }) => phase), ['probe', 'version', 'check', 'bundle']);
    assert.equal(existsSync(invocations[3].cwd), false);
    assert.equal(existsSync(cacheDir), true);
  });
}

function simulatedBuild(cacheDir, responses = {}) {
  const phases = [];
  const status = buildEdge({ cacheDir, searchPath: cacheDir, host: 'darwin', run(command, args) {
    assert.equal(command, '/usr/bin/sandbox-exec');
    const phase = args[3] ?? 'probe';
    phases.push(phase);
    if (phase === '--version') return responses[phase] ?? versionResult;
    return responses[phase] ?? ok;
  } });
  return { status, phases };
}

test('failed OS sandbox probe stops before either Deno phase', t => {
  assert.deepEqual(simulatedBuild(fakeDeno(cache(t)), { probe: { status: 1 } }), {
    status: 'edge_network_sandbox_unavailable',
    phases: ['probe'],
  });
});

test('reports bounded lock and typecheck reasons, never following Deno advice to update the lock', t => {
  const cacheDir = fakeDeno(cache(t));
  for (const [stderr, status] of [
    ['error: The lockfile is out of date. Run `deno install --frozen=false`', 'edge_lock_outdated'],
    ["error: Failed reading lockfile at '/isolated/edge-deno.lock'", 'edge_lock_unreadable'],
    ['error: TS2307: Cannot find module', 'edge_typecheck_failed'],
  ]) {
    assert.deepEqual(simulatedBuild(cacheDir, { check: { status: 1, stderr } }), {
      status,
      phases: ['probe', '--version', 'check'],
    });
  }
});

test('failed bundle, or successful exit without output, cannot pass', t => {
  const cacheDir = fakeDeno(cache(t));
  for (const responses of [{ bundle: { status: 1 } }, {}]) {
    assert.deepEqual(simulatedBuild(cacheDir, responses), {
      status: 'edge_bundle_failed',
      phases: ['probe', '--version', 'check', 'bundle'],
    });
  }
});

test('reports the fixed bundle-tool cache hint without retrying the offline build', t => {
  assert.deepEqual(simulatedBuild(fakeDeno(cache(t)), { bundle: {
    status: 1,
    stderr: '\x1b[31merror:\x1b[0m Failed loading https://registry.npmjs.org/@esbuild%2fdarwin-arm64 for package "@esbuild/darwin-arm64"',
  } }), {
    status: 'edge_bundle_tool_cache_required',
    phases: ['probe', '--version', 'check', 'bundle'],
  });
});

test('unsupported operating system never launches a Deno command', t => {
  assert.equal(buildEdge({ cacheDir: cache(t), host: 'win32', run: () => assert.fail('must not spawn') }),
    'edge_network_sandbox_unavailable');
});
