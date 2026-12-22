import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./snapshot-supabase-cli-temp.mjs', import.meta.url));
const marker = 'supabase/.temp/postgres-version';
const rootCache = 'supabase/.temp/linked-project.json';
const nested = 'supabase/supabase/.temp/postgres-version';
const unrelated = 'supabase/.temp/do-not-copy';
const synthetic = Buffer.from([0, 1, 255, 10]);
const posix = { skip: process.platform === 'win32' };

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'care-record-cli-snapshot-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const repo = join(tmp, 'repo');
  const backup = join(tmp, 'backup');
  mkdirSync(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  const write = (path, bytes) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), bytes);
  };
  const run = (mode, destination = backup) => spawnSync(process.execPath, [script, mode, destination], {
    cwd: repo, encoding: 'utf8',
  });
  return { tmp, repo, backup, git, run, write };
}

test('saves only intended files privately and restores missing bytes without changing the index or fresher state', posix, t => {
  const { repo, backup, git, run, write } = fixture(t);
  write(marker, 'release marker');
  write(rootCache, synthetic);
  write(nested, synthetic);
  write(unrelated, 'unrelated file');
  git('add', '--', marker, rootCache, nested, unrelated);
  const tree = git('write-tree');

  const save = run('save');
  assert.equal(save.status, 0, save.stderr);
  assert.equal(save.stdout.trim(), 'Saved 2 local CLI file(s).');
  assert.equal(statSync(backup).mode & 0o777, 0o700);
  assert.equal(statSync(join(backup, rootCache)).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(join(backup, rootCache)), synthetic);
  assert.equal(existsSync(join(backup, marker)), false);
  assert.equal(existsSync(join(backup, unrelated)), false);
  assert.equal(run('save').status, 1);

  rmSync(join(repo, rootCache));
  write(nested, 'fresher file');
  const restored = run('restore');
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(restored.stdout.trim(), 'Restored 1 missing file(s); kept 1 existing file(s).');
  assert.deepEqual(readFileSync(join(repo, rootCache)), synthetic);
  assert.equal(readFileSync(join(repo, nested), 'utf8'), 'fresher file');
  assert.equal(readFileSync(join(repo, marker), 'utf8'), 'release marker');
  assert.equal(git('write-tree'), tree);
});

test('rejects directories inside the worktree, linked source files, and directly linked source parents', posix, t => {
  const { repo, tmp, backup, run, write } = fixture(t);
  write(rootCache, synthetic);
  const inside = join(repo, 'inside');
  assert.equal(run('save', inside).status, 1);
  assert.equal(existsSync(inside), false);

  const reference = join(tmp, 'external');
  writeFileSync(reference, 'never read me');
  const source = join(repo, rootCache);
  rmSync(source);
  symlinkSync(reference, source);
  assert.equal(run('save').status, 1);
  assert.equal(existsSync(backup), false);

  rmSync(dirname(source), { recursive: true });
  symlinkSync(tmp, dirname(source));
  assert.equal(run('save').status, 1);
  assert.equal(existsSync(backup), false);
});

test('rejects unsafe, incomplete, or out-of-scope snapshots before restoring any file', posix, t => {
  const { repo, tmp, backup, run, write } = fixture(t);
  write(rootCache, synthetic);
  write(nested, synthetic);
  assert.equal(run('save').status, 0);
  rmSync(join(repo, rootCache));
  rmSync(join(repo, nested));
  const saved = join(backup, nested);

  chmodSync(tmp, 0o777);
  assert.equal(run('restore').status, 1);
  chmodSync(tmp, 0o700);
  chmodSync(backup, 0o755);
  assert.equal(run('restore').status, 1);
  chmodSync(backup, 0o700);
  assert.equal(existsSync(join(repo, rootCache)), false);

  rmSync(saved);
  assert.equal(run('restore').status, 1);
  assert.equal(existsSync(join(repo, rootCache)), false);
  const external = join(tmp, 'external');
  writeFileSync(external, synthetic);
  symlinkSync(external, saved);
  assert.equal(run('restore').status, 1);
  assert.equal(existsSync(join(repo, rootCache)), false);

  const manifest = join(backup, 'manifest.json');
  const original = JSON.parse(readFileSync(manifest, 'utf8'));
  for (const change of [{ files: [rootCache, marker] }, { worktree: tmp }, { files: [rootCache, '../external'] }]) {
    writeFileSync(manifest, JSON.stringify({ ...original, ...change }));
    assert.equal(run('restore').status, 1);
  }
  assert.equal(existsSync(join(repo, rootCache)), false);
});

test('verify checks a private snapshot without writing back or changing the index', posix, t => {
  const { repo, backup, git, run, write } = fixture(t);
  write(marker, 'keep release marker');
  write(rootCache, synthetic);
  write(nested, synthetic);
  git('add', '--', marker, rootCache, nested);
  const tree = git('write-tree');
  assert.equal(run('save').status, 0);

  rmSync(join(repo, rootCache));
  write(nested, 'new synthetic state');
  const stored = join(backup, rootCache);
  const stats = statSync(stored);
  const verified = run('verify');
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(verified.stdout.trim(), 'Snapshot layout verified: 1 missing destination(s); 1 existing destination(s) kept.');
  assert.equal(existsSync(join(repo, rootCache)), false);
  assert.equal(readFileSync(join(repo, nested), 'utf8'), 'new synthetic state');
  assert.equal(readFileSync(join(repo, marker), 'utf8'), 'keep release marker');
  assert.equal(statSync(stored).mtimeMs, stats.mtimeMs);
  assert.equal(git('write-tree'), tree);
});

test('verify rejects missing or unsafe snapshot entries without exposing paths or creating destinations', posix, t => {
  const { repo, backup, run, write } = fixture(t);
  write(rootCache, synthetic);
  assert.equal(run('save').status, 0);
  rmSync(join(repo, rootCache));
  const saved = join(backup, rootCache);
  chmodSync(saved, 0o000);
  assert.equal(run('verify').status, 1);
  chmodSync(saved, 0o644);
  assert.equal(run('verify').status, 1);
  rmSync(saved);
  const rejected = run('verify');
  assert.equal(rejected.status, 1);
  assert.doesNotMatch(rejected.stdout + rejected.stderr, /linked-project\.json|care-record-cli-snapshot/);
  assert.equal(existsSync(join(repo, rootCache)), false);
});

test('verify rejects a directory or symlink at an existing destination without modifying either side', posix, t => {
  const { repo, tmp, backup, git, run, write } = fixture(t);
  write(rootCache, synthetic);
  write(nested, synthetic);
  git('add', '--', rootCache, nested);
  const tree = git('write-tree');
  assert.equal(run('save').status, 0);

  const destination = join(repo, nested);
  const missing = join(repo, rootCache);
  const external = join(tmp, 'external');
  writeFileSync(external, 'untouched synthetic file');
  rmSync(missing);
  rmSync(destination);
  mkdirSync(destination);
  const directory = run('verify');
  assert.equal(directory.status, 1);
  assert.doesNotMatch(directory.stdout + directory.stderr, /postgres-version|external/);
  assert.equal(statSync(destination).isDirectory(), true);
  assert.equal(existsSync(missing), false);

  rmSync(destination, { recursive: true });
  symlinkSync(external, destination);
  const link = run('verify');
  assert.equal(link.status, 1);
  assert.doesNotMatch(link.stdout + link.stderr, /postgres-version|external/);
  assert.equal(existsSync(missing), false);
  assert.equal(lstatSync(destination).isSymbolicLink(), true);
  assert.equal(readFileSync(external, 'utf8'), 'untouched synthetic file');
  assert.deepEqual(readFileSync(join(backup, nested)), synthetic);
  assert.equal(git('write-tree'), tree);

  // Restore is still explicitly operator-invoked and does not replace any
  // existing entry, even one that preflight would ask the operator to check.
  const restored = run('restore');
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(restored.stdout.trim(), 'Restored 1 missing file(s); kept 1 existing file(s).');
  assert.deepEqual(readFileSync(missing), synthetic);
  assert.equal(readFileSync(external, 'utf8'), 'untouched synthetic file');
  assert.equal(git('write-tree'), tree);
});
