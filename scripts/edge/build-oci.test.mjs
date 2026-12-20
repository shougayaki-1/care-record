import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { runOfflineOciBuild } from './build-oci.mjs';

const repositoryLock = readFileSync(new URL('./edge-deno.lock', import.meta.url));
const image = 'ghcr.io/denoland/deno@sha256:' + '1'.repeat(64);
const getUser = () => [1001, 1001];

function makeCache(t) {
  const cache = mkdtempSync(join(tmpdir(), 'test-care-edge-cache-'));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  mkdirSync(join(cache, 'npm'));
  mkdirSync(join(cache, 'remote'));
  writeFileSync(join(cache, 'edge-deno.lock'), repositoryLock);
  return cache;
}

test('uses a single offline Docker build with the preloaded immutable image', t => {
  const cacheDir = makeCache(t);
  let calls = 0;
  const status = runOfflineOciBuild({ image, cacheDir, getUser, searchPath: '/usr/bin', run(command, args, opts) {
    calls++;
    assert.equal(command, 'docker');
    assert.deepEqual(args.slice(0, 6), ['--host', 'unix:///var/run/docker.sock', 'run', '--rm', '--pull=never', '--network=none']);
    assert.ok(args.includes('--read-only'));
    assert.ok(args.includes('--cap-drop=ALL'));
    assert.ok(args.includes('--security-opt=no-new-privileges'));
    assert.ok(args.includes('1001:1001'));
    const mounts = args.flatMap((value, index) => value === '--mount' ? [args[index + 1]] : []);
    assert.equal(mounts.length, 3);
    assert.match(mounts[0], /dst=\/edge,readonly$/u);
    assert.match(mounts[1], /dst=\/deno-dir$/u);
    assert.equal(mounts[2], `type=bind,src=${join(opts.cwd, 'edge-deno.lock')},dst=/edge-deno.lock,readonly`);
    assert.deepEqual(readFileSync(join(opts.cwd, 'edge-deno.lock')), repositoryLock);
    assert.match(args[args.length - 3], /deno check --cached-only/u);
    assert.match(args[args.length - 3], /deno bundle --no-config/u);
    assert.equal(args[args.length - 3].match(/--lock=\/edge-deno\.lock --frozen-lockfile/g)?.length, 2);
    assert.match(args[args.length - 3], /test -s \/tmp\/edge\.js/u);
    assert.equal(args.at(-1), '2.9.9');
    assert.deepEqual(Object.keys(opts.env).sort(), ['DOCKER_CONFIG', 'HOME', 'PATH']);
    return { status: 0 };
  } });
  assert.equal(calls, 1);
  assert.equal(status, 'edge_build_ok');
});

test('does not invoke Docker for an unpinned image, missing cache or lock, or privileged host UID/GID', t => {
  const cacheDir = makeCache(t);
  const run = () => assert.fail('Docker must not be invoked');
  assert.equal(runOfflineOciBuild({ image: 'ghcr.io/denoland/deno:2.9.9', getUser, cacheDir, run }), 'edge_oci_digest_required');
  assert.equal(runOfflineOciBuild({ image, getUser, cacheDir: join(cacheDir, 'missing'), run }), 'edge_cache_required');
  assert.equal(runOfflineOciBuild({ image, getUser: () => [0, 0], cacheDir, run }), 'edge_oci_unprivileged_host_required');
  writeFileSync(join(cacheDir, 'edge-deno.lock'), '{}');
  assert.equal(runOfflineOciBuild({ image, getUser, cacheDir, run }), 'edge_lock_mismatch');
  rmSync(join(cacheDir, 'edge-deno.lock'));
  assert.equal(runOfflineOciBuild({ image, getUser, cacheDir, run }), 'edge_oci_lock_required');
});

test('propagates ordinary unavailable-runtime and build failures, without scoring them as passed', t => {
  const cacheDir = makeCache(t);
  const fixtures = [
    [{ status: 125 }, 'edge_oci_image_or_runner_unavailable'],
    [{ status: 42 }, 'deno_version_mismatch'],
    [{ status: 1 }, 'edge_oci_build_failed'],
    [{ error: { code: 'ENOENT' } }, 'edge_docker_missing'],
    [{ status: null, signal: 'SIGTERM' }, 'edge_oci_runner_failed'],
  ];
  for (const [result, expected] of fixtures) {
    assert.equal(runOfflineOciBuild({ image, getUser, cacheDir, run: () => result }), expected);
  }
});
