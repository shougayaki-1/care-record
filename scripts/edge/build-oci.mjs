import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { denoVersion, edgeLockFilename, readPinnedEdgeLock } from './build.mjs';

const functionsPath = fileURLToPath(new URL('../../supabase/functions/', import.meta.url));
const immutableImage = /^ghcr\.io\/denoland\/deno@sha256:[a-f0-9]{64}$/;

function canonicalDirectory(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || /[,"\r\n]/u.test(path)) return null;
  try {
    const real = realpathSync(path);
    if (/[,"\r\n]/u.test(real) || !statSync(real).isDirectory()) return null;
    return real;
  } catch {
    return null;
  }
}

function contains(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || !(rel === '..' || rel.startsWith('../') || isAbsolute(rel));
}

const inner = [
  'set -eu',
  'test "$(deno --version | head -n 1 | cut -d " " -f 2)" = "$1" || exit 42',
  `deno check --cached-only --no-config --lock=/${edgeLockFilename} --frozen-lockfile --node-modules-dir=none /edge/care-record-mcp/index.ts`,
  `deno bundle --no-config --lock=/${edgeLockFilename} --frozen-lockfile --node-modules-dir=none --platform=deno --output=/tmp/edge.js /edge/care-record-mcp/index.ts`,
  'test -s /tmp/edge.js',
].join('\n');

export function runOfflineOciBuild({
  cacheDir,
  image,
  searchPath = process.env.PATH ?? '',
  getUser = () => [process.getuid?.(), process.getgid?.()],
  run = spawnSync,
} = {}) {
  if (typeof image !== 'string' || !immutableImage.test(image)) return 'edge_oci_digest_required';
  const cache = canonicalDirectory(cacheDir);
  const source = canonicalDirectory(functionsPath);
  if (!source || !cache || contains(source, cache) || contains(cache, source)) return 'edge_cache_required';
  // Require a dedicated dependency-cache layout rather than accepting an arbitrary host directory.
  const npm = canonicalDirectory(join(cache, 'npm'));
  const remote = canonicalDirectory(join(cache, 'remote'));
  if (!npm || !remote || !contains(cache, npm) || !contains(cache, remote)) return 'edge_cache_required';
  const pinned = readPinnedEdgeLock(cache);
  if (pinned.status === 'edge_lock_required') return 'edge_oci_lock_required';
  if (pinned.status) return pinned.status;
  const [uid, gid] = getUser();
  if (![uid, gid].every(n => Number.isSafeInteger(n) && n > 0)) return 'edge_oci_unprivileged_host_required';

  const scratch = mkdtempSync(join(tmpdir(), 'care-edge-oci-'));
  try {
    const lock = join(scratch, edgeLockFilename);
    writeFileSync(lock, pinned.bytes, { flag: 'wx', mode: 0o600 });
    const result = run('docker', [
      '--host', 'unix:///var/run/docker.sock', 'run', '--rm', '--pull=never', '--network=none',
      '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=256',
      '--user', `${uid}:${gid}`,
      '--mount', `type=bind,src=${source},dst=/edge,readonly`,
      '--mount', `type=bind,src=${cache},dst=/deno-dir`,
      '--mount', `type=bind,src=${lock},dst=/${edgeLockFilename},readonly`,
      '--tmpfs', '/tmp:rw,nodev,nosuid,size=512m', '--workdir', '/tmp',
      '--env', 'HOME=/tmp', '--env', 'DENO_DIR=/deno-dir', '--env', 'DENO_NO_UPDATE_CHECK=1',
      '--entrypoint', '/bin/sh', image, '-ec', inner, 'build-edge', denoVersion,
    ], {
      cwd: scratch,
      env: { PATH: searchPath, HOME: scratch, DOCKER_CONFIG: scratch },
      encoding: 'utf8',
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
    });
    if (result.error?.code === 'ENOENT') return 'edge_docker_missing';
    if (result.error || result.signal || result.status === null) return 'edge_oci_runner_failed';
    if (result.status === 125) return 'edge_oci_image_or_runner_unavailable';
    if (result.status === 42) return 'deno_version_mismatch';
    if (result.status !== 0) return 'edge_oci_build_failed';
    return 'edge_build_ok';
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = runOfflineOciBuild({ cacheDir: process.env.EDGE_DENO_CACHE, image: process.env.EDGE_DENO_OCI_IMAGE });
  console.log(JSON.stringify({ check: 'care-record-edge-build-oci', deno: denoVersion, status }));
  if (status !== 'edge_build_ok') process.exitCode = 1;
}
