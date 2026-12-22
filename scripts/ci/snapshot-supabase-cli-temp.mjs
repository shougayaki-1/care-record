import { execFileSync } from 'node:child_process';
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { cachePaths } from './supabase-cli-temp-paths.mjs';

const manifest = 'manifest.json';
const maxBytes = 64 * 1024;

function statIfPresent(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function privateEntry(stat) {
  return stat.uid === process.getuid() && (stat.mode & 0o077) === 0;
}

function childPath(root, path, { create = false, privateDirectories = false } = {}) {
  const segments = path.split('/');
  let parent = root;
  for (const segment of segments.slice(0, -1)) {
    parent = join(parent, segment);
    const stat = statIfPresent(parent);
    if (!stat) {
      if (create) mkdirSync(parent, { mode: 0o700 });
      else return null;
    } else if (!stat.isDirectory() || (privateDirectories && !privateEntry(stat))) {
      throw new Error('Unsafe snapshot or working-tree directory.');
    }
  }
  return join(parent, segments.at(-1));
}

function readSmallFile(path, requirePrivate = false) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || (requirePrivate && !privateEntry(stat)) || stat.size > maxBytes) {
      throw new Error('Unsupported state file (expected a small regular file).');
    }
    const bytes = Buffer.alloc(maxBytes + 1);
    let offset = 0;
    while (offset <= maxBytes) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset > maxBytes) throw new Error('State file exceeded the size limit.');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

function containedIn(root, path) {
  const subpath = relative(root, path);
  return subpath === '' || (subpath !== '..' && !subpath.startsWith('..' + sep) && !isAbsolute(subpath));
}

function run(command, argument) {
  if (!process.getuid || !constants.O_NOFOLLOW) throw new Error('This helper requires a POSIX filesystem.');
  const repo = realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd());
  const supplied = resolve(argument);
  const parent = realpathSync(dirname(supplied));
  const parentStat = lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.uid !== process.getuid() || (parentStat.mode & 0o022) !== 0) {
    throw new Error('Snapshot parent must be controlled by the current user.');
  }
  const out = join(parent, basename(supplied));
  if (containedIn(repo, out)) throw new Error('Choose a snapshot directory outside this worktree.');

  if (command === 'save') {
    const files = new Map();
    for (const path of cachePaths) {
      const source = childPath(repo, path);
      if (source && statIfPresent(source)) files.set(path, readSmallFile(source));
    }
    mkdirSync(out, { mode: 0o700 });
    for (const [path, bytes] of files) {
      writeFileSync(childPath(out, path, { create: true, privateDirectories: true }), bytes,
        { flag: 'wx', mode: 0o600 });
    }
    writeFileSync(join(out, manifest), JSON.stringify({ version: 1, worktree: repo, files: [...files.keys()] }) + '\n',
      { flag: 'wx', mode: 0o600 });
    console.log('Saved ' + files.size + ' local CLI file(s).');
    return;
  }

  const dir = lstatSync(out);
  if (!dir.isDirectory() || !privateEntry(dir)) throw new Error('Snapshot directory is not private.');
  const data = JSON.parse(readSmallFile(join(out, manifest), true).toString('utf8'));
  if (data?.version !== 1 || data.worktree !== repo || !Array.isArray(data.files)
    || new Set(data.files).size !== data.files.length || data.files.some(path => !cachePaths.includes(path))) {
    throw new Error('Snapshot is invalid or belongs to another worktree.');
  }
  const pending = new Map();
  let skipped = 0;
  for (const path of data.files) {
    const source = childPath(out, path, { privateDirectories: true });
    if (!source) throw new Error('Snapshot is incomplete.');
    let bytes;
    if (command === 'verify') {
      const stat = lstatSync(source);
      if (!stat.isFile() || !privateEntry(stat) || (stat.mode & 0o400) === 0 || stat.size > maxBytes) {
        throw new Error('Unsupported snapshot entry.');
      }
    } else {
      bytes = readSmallFile(source, true);
    }
    const destination = childPath(repo, path);
    const destinationStat = destination && statIfPresent(destination);
    if (destinationStat) {
      // Keep restore's no-overwrite behavior. The preflight must not certify
      // a directory, symlink, or other non-file as recovered CLI state.
      if (command === 'verify' && !destinationStat.isFile()) {
        throw new Error('Unsupported working-tree state entry.');
      }
      skipped += 1;
    } else {
      pending.set(path, bytes);
    }
  }
  if (command === 'verify') {
    console.log('Snapshot layout verified: ' + pending.size + ' missing destination(s); ' + skipped + ' existing destination(s) kept.');
    return;
  }
  for (const [path, bytes] of pending) {
    writeFileSync(childPath(repo, path, { create: true }), bytes, { flag: 'wx', mode: 0o600 });
  }
  console.log('Restored ' + pending.size + ' missing file(s); kept ' + skipped + ' existing file(s).');
}

const [command, argument, ...extra] = process.argv.slice(2);
if (!['save', 'verify', 'restore'].includes(command) || !argument || extra.length) {
  console.error('Usage: node scripts/ci/snapshot-supabase-cli-temp.mjs <save|verify|restore> <private-directory>');
  process.exitCode = 2;
} else {
  try {
    run(command, argument);
  } catch {
    // Files and flags may reveal connection metadata. Keep all failure output generic.
    console.error('CLI state snapshot failed. Check the worktree, paths, ownership, and permissions.');
    process.exitCode = 1;
  }
}
