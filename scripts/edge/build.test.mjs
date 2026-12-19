import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildEdge, denoVersion } from './build.mjs';

const ok = { status: 0 };
const versionResult = { ...ok, stdout: `deno ${denoVersion} (stable)\n` };

function cache(t) {
  const path = mkdtempSync(join(tmpdir(), 'care-record-edge-cache-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  writeFileSync(join(path, 'edge-deno.lock'), '{}\n');
  return path;
}

test('fixed Deno absence or version mismatch cannot pass', () => {
  assert.equal(buildEdge({ run: () => ({ error: { code: 'ENOENT' } }) }), 'deno_missing');
  assert.equal(buildEdge({ run: () => ({ ...ok, stdout: 'deno 2.9.8\n' }) }), 'deno_version_mismatch');
  assert.equal(buildEdge({ run: () => ({ status: 2 }) }), 'deno_version_check_failed');
});

test('missing isolated dependency cache fails before build commands', () => {
  let calls = 0;
  const out = buildEdge({ cacheDir: 'relative', run: (_command, args) => {
    calls++;
    assert.deepEqual(args, ['--version']);
    return versionResult;
  } });
  assert.equal(out, 'edge_cache_required');
  assert.equal(calls, 1);
});

test('missing, empty or non-regular Deno lock cannot fall back to dependency discovery', t => {
  const cacheDir = cache(t);
  const lockPath = join(cacheDir, 'edge-deno.lock');
  const run = (_command, args) => {
    assert.deepEqual(args, ['--version']);
    return versionResult;
  };
  rmSync(lockPath);
  assert.equal(buildEdge({ cacheDir, run }), 'edge_lock_required');
  writeFileSync(lockPath, '');
  assert.equal(buildEdge({ cacheDir, run }), 'edge_lock_required');
  rmSync(lockPath);
  const otherFile = join(cacheDir, 'not-approved.lock');
  writeFileSync(otherFile, '{}\n');
  symlinkSync(otherFile, lockPath);
  assert.equal(buildEdge({ cacheDir, run }), 'edge_lock_required');
});

test('uses fixed real entry with isolated working directory and offline build flags', t => {
  const cacheDir = cache(t);
  const invocations = [];
  assert.equal(buildEdge({ cacheDir, searchPath: '/synthetic/bin', host: 'linux', run(command, args, options) {
    assert.equal(options.env.PATH, '/synthetic/bin');
    assert.deepEqual(Object.keys(options.env).sort(), ['DENO_DIR', 'DENO_NO_UPDATE_CHECK', 'HOME', 'PATH', 'TMPDIR']);
    invocations.push({ command, args, cwd: options.cwd });
    if (args[0] === '--version') {
      assert.equal(command, 'deno');
      return versionResult;
    }
    assert.equal(options.env.DENO_DIR, cacheDir);
    if (command === '/usr/bin/unshare') {
      assert.deepEqual(args.slice(0, 4), ['--user', '--map-root-user', '--net', '--']);
      if (args[4] === '/usr/bin/true') return ok;
      assert.deepEqual(args.slice(4, 6), ['deno', 'bundle']);
      assert.ok(!args.includes('--cached-only'));
      assert.ok(args.includes('--platform=deno'));
      writeFileSync(args[args.indexOf('--output') + 1], 'synthetic JavaScript bundle\n');
    } else {
      assert.equal(command, 'deno');
      assert.equal(args[0], 'check');
      assert.ok(args.includes('--cached-only'));
    }
    assert.ok(args.includes('--node-modules-dir=none'));
    assert.ok(args.includes(`--lock=${join(cacheDir, 'edge-deno.lock')}`));
    assert.ok(args.includes('--frozen-lockfile'));
    assert.ok(!args.includes('--no-lock'));
    assert.ok(args.at(-1).endsWith('/supabase/functions/care-record-mcp/index.ts'));
    return ok;
  } }), 'edge_build_ok');
  assert.deepEqual(invocations.map(call => call.command), ['deno', 'deno', '/usr/bin/unshare', '/usr/bin/unshare']);
  assert.equal(existsSync(invocations[3].cwd), false);
  assert.equal(existsSync(cacheDir), true);
});

test('failed typecheck, failed bundle or missing output cannot pass', t => {
  const cacheDir = cache(t);
  const testBuild = failAt => buildEdge({ cacheDir, host: 'darwin', run: (command, args) => {
    const phase = command === '/usr/bin/sandbox-exec' ? args.at(3) ?? 'probe' : args[0];
    if (phase === '--version') return versionResult;
    if (phase === failAt) return { status: 1 };
    return ok;
  } });
  assert.equal(testBuild('check'), 'edge_typecheck_failed');
  assert.equal(testBuild('probe'), 'edge_bundle_sandbox_unavailable');
  assert.equal(testBuild('bundle'), 'edge_bundle_failed');
  assert.equal(testBuild(null), 'edge_bundle_failed');
});

test('unsupported operating system never runs bundle unisolated', t => {
  const out = buildEdge({ cacheDir: cache(t), host: 'win32', run(command, args) {
    assert.equal(command, 'deno');
    assert.ok(['--version', 'check'].includes(args[0]));
    return args[0] === '--version' ? versionResult : ok;
  } });
  assert.equal(out, 'edge_bundle_sandbox_unavailable');
});
