import { spawnSync } from 'node:child_process';
import {
  accessSync, closeSync, constants, existsSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync,
  realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const denoVersion = '2.9.9';
export const edgeLockFilename = 'edge-deno.lock';
const entry = fileURLToPath(new URL('../../supabase/functions/care-record-mcp/index.ts', import.meta.url));
// The versioned repository lock is the source of truth. A cache artifact
// supplies packages, not a newly selected dependency graph.
export function readPinnedEdgeLock(cacheDir) {
  const pinned = readFileSync(new URL('./edge-deno.lock', import.meta.url));
  let fd;
  try {
    fd = openSync(join(cacheDir, edgeLockFilename), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const lock = fstatSync(fd);
    if (!lock.isFile() || lock.size === 0) return { status: 'edge_lock_required' };
    if (lock.size !== pinned.length) return { status: 'edge_lock_mismatch' };
    const cacheLock = Buffer.alloc(pinned.length + 1);
    let offset = 0;
    while (offset < cacheLock.length) {
      const count = readSync(fd, cacheLock, offset, cacheLock.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== pinned.length || !pinned.equals(cacheLock.subarray(0, offset))) {
      return { status: 'edge_lock_mismatch' };
    }
    // Return the repository bytes, not the artifact's mutable file or path.
    return { bytes: pinned };
  } catch {
    return { status: 'edge_lock_required' };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const sandboxCommands = {
  darwin: ['/usr/bin/sandbox-exec', '-p', '(version 1) (allow default) (deny network*)'],
  linux: ['/usr/bin/unshare', '--user', '--map-root-user', '--net', '--'],
};

function findDeno(searchPath) {
  for (const dir of searchPath.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    try {
      const path = realpathSync(join(dir, 'deno'));
      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch { /* This absolute PATH entry has no executable Deno. */ }
  }
  return null;
}

export function buildEdge({ cacheDir, searchPath = process.env.PATH ?? '', host = process.platform, run = spawnSync } = {}) {
  const sandbox = sandboxCommands[host];
  if (!Array.isArray(sandbox)) return 'edge_network_sandbox_unavailable';
  const deno = findDeno(searchPath);
  if (!deno) return 'deno_missing';
  if (typeof cacheDir !== 'string' || !isAbsolute(cacheDir) || !existsSync(cacheDir) || !statSync(cacheDir).isDirectory()) {
    return 'edge_cache_required';
  }
  const pinned = readPinnedEdgeLock(cacheDir);
  if (pinned.status) return pinned.status;

  const scratch = mkdtempSync(join(tmpdir(), 'care-record-edge-build-'));
  try {
    const env = { PATH: searchPath, HOME: scratch, TMPDIR: scratch, DENO_DIR: scratch, DENO_NO_UPDATE_CHECK: '1' };
    const [executable, ...prefix] = sandbox;
    const offline = (...args) => run(executable, [...prefix, ...args], {
      cwd: scratch, env, encoding: 'utf8', timeout: 120_000, maxBuffer: 1024 * 1024,
    });
    // A version probe is still execution. Run it and both build phases through
    // the same network sandbox and use the same canonical executable path.
    const probe = offline('/usr/bin/true');
    if (probe.status !== 0 || probe.error) return 'edge_network_sandbox_unavailable';
    const version = offline(deno, '--version');
    if (version.status !== 0 || version.error) return 'deno_version_check_failed';
    if (version.stdout?.split(/\r?\n/, 1)[0]?.match(/^deno (\S+)/)?.[1] !== denoVersion) return 'deno_version_mismatch';

    const lock = join(scratch, edgeLockFilename);
    writeFileSync(lock, pinned.bytes, { flag: 'wx', mode: 0o600 });
    const denoArgs = ['--no-config', `--lock=${lock}`, '--frozen-lockfile', '--node-modules-dir=none'];
    env.DENO_DIR = cacheDir;
    const checked = offline(deno, 'check', '--cached-only', ...denoArgs, entry);
    if (checked.error) return 'edge_typecheck_failed';
    if (checked.status !== 0) {
      // Preserve a usable reason without printing dependency paths or diagnostics.
      if (/^error: The lockfile is out of date\b/m.test(checked.stderr ?? '')) return 'edge_lock_outdated';
      if (/^error: Failed reading lockfile\b/m.test(checked.stderr ?? '')) return 'edge_lock_unreadable';
      return 'edge_typecheck_failed';
    }
    const output = join(scratch, 'care-record-mcp.js');
    const bundled = offline(deno, 'bundle', ...denoArgs, '--platform=deno', '--output', output, entry);
    // Deno's platform esbuild bootstrap is not reached by `deno cache`.
    // Give a fixed preparation hint without printing dependency URLs or stderr.
    const bundleError = (bundled.stderr ?? '').replace(/\x1b\[[0-9;]*m/g, '');
    if (!bundled.error && bundled.status !== 0 &&
        /^error: Failed loading https:\/\/registry\.npmjs\.org\/@esbuild%2f[a-z0-9-]+ for package "@esbuild\/[a-z0-9-]+"/im.test(bundleError)) {
      return 'edge_bundle_tool_cache_required';
    }
    if (bundled.status !== 0 || bundled.error || !existsSync(output) || !statSync(output).isFile() || statSync(output).size === 0) {
      return 'edge_bundle_failed';
    }
    return 'edge_build_ok';
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const status = buildEdge({ cacheDir: process.env.EDGE_DENO_CACHE });
  console.log(JSON.stringify({ check: 'care-record-edge-build', deno: denoVersion, status }));
  if (status !== 'edge_build_ok') process.exitCode = 1;
}
