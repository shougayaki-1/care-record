import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-supabase-cli-tracking.mjs', import.meta.url));
const marker = 'supabase/.temp/postgres-version';
const generated = 'supabase/supabase/.temp/postgres-version';
const linkState = 'supabase/.temp/project-ref';
const branchState = 'supabase/supabase/.branches/_current_branch';
const archive = 'supabase/migrations/old/example.sql';
const manual = 'supabase/manual-migrations/example.sql';
const untracked = 'supabase/supabase/.temp/storage-version';
const fixtureBody = 'synthetic fixture\n';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'care-record-cli-tracking-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  function write(path, body = fixtureBody) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), body);
  }
  git('init', '--quiet');
  for (const path of [marker, generated, linkState, archive, manual, untracked]) write(path);
  copyFileSync(new URL('../../supabase/.gitignore', import.meta.url), join(cwd, 'supabase/.gitignore'));
  git('add', '--', 'supabase/.gitignore', archive, manual);
  git('add', '-f', '--', marker, generated, linkState);
  const base = git('write-tree');
  return { cwd, git, write, base, run: (...args) => spawnSync(process.execPath, [script, ...args], {
    cwd, encoding: 'utf8',
  }) };
}

test('inventory lists only tracked cache names and preserves ignored files, source, and the index', (t) => {
  const { cwd, git, base, run } = fixture(t);
  assert.equal(git('check-ignore', '--no-index', marker, untracked, 'supabase/.branches/example'),
    [marker, untracked, 'supabase/.branches/example'].join('\n'));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    `release marker\t"${marker}"`,
    `local link state\t"${linkState}"`,
    `generated cache\t"${generated}"`,
  ]);
  assert.equal(git('write-tree'), base);
  for (const path of [marker, generated, linkState, archive, manual, untracked]) {
    assert.equal(readFileSync(join(cwd, path), 'utf8'), fixtureBody);
  }
});

test('opt-in check accepts existing entries, marker updates, SQL edits, and explicit index-only cleanup', (t) => {
  const { cwd, git, write, base, run } = fixture(t);
  assert.equal(run('--check', base).status, 0);
  for (const path of [marker, archive, manual]) write(path, 'updated synthetic fixture\n');
  git('add', '-u', '--', marker, archive, manual);
  git('rm', '--cached', '--', generated);
  const index = git('write-tree');
  const result = run('--check', base);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
  assert.equal(git('write-tree'), index);
  assert.equal(readFileSync(join(cwd, generated), 'utf8'), fixtureBody);
});

test('opt-in check rejects generated or unknown additions, link updates, and marker deletion', (t) => {
  const { cwd, git, write, base, run } = fixture(t);
  const unknown = 'supabase/.temp/unclassified';
  write(unknown);
  write(branchState);
  write(linkState, 'updated synthetic fixture\n');
  git('add', '-f', '--', unknown, untracked, linkState, branchState);
  git('rm', '--cached', '--', marker);
  const index = git('write-tree');
  const result = run('--check', base);
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    `D release marker\t"${marker}"`,
    `M local link state\t"${linkState}"`,
    `A review required\t"${unknown}"`,
    `A local branch state\t"${branchState}"`,
    `A generated cache\t"${untracked}"`,
  ]);
  assert.equal(git('write-tree'), index);
  assert.equal(readFileSync(join(cwd, marker), 'utf8'), fixtureBody);
  assert.equal(readFileSync(join(cwd, unknown), 'utf8'), fixtureBody);
});

test('comparison rejects cleanup of unreviewed state while allowing the known candidates', (t) => {
  const { cwd, git, write, run } = fixture(t);
  const unknown = 'supabase/.temp/unclassified';
  write(unknown);
  write(branchState);
  git('add', '-f', '--', unknown, branchState);
  const cleanupBase = git('write-tree');

  git('rm', '--cached', '--', unknown, branchState, generated);
  const index = git('write-tree');
  const result = run('--check', cleanupBase);

  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), [
    `D review required	"${unknown}"`,
    `D local branch state	"${branchState}"`,
  ]);
  assert.equal(git('write-tree'), index);
  for (const path of [unknown, branchState, generated, marker, archive, manual]) {
    assert.equal(readFileSync(join(cwd, path), 'utf8'), fixtureBody);
  }
});

test('CI-style comparison catches newly committed CLI state even when the index is clean', (t) => {
  const { git, write, run } = fixture(t);
  const commit = (message) => git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
  commit('baseline with a previously tracked link');
  const baseCommit = git('rev-parse', 'HEAD');

  write(archive, 'updated synthetic migration archive\n');
  git('add', '-u', '--', archive);
  commit('unrelated archived SQL edit');
  assert.equal(run('--check', baseCommit).status, 0);

  write(branchState, 'do not include this synthetic body in CLI output\n');
  git('add', '-f', '--', branchState);
  commit('accidental tracked CLI branch state');
  assert.equal(git('status', '--porcelain'), '');
  const rejected = run('--check', baseCommit);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.equal(rejected.stdout.trim(), `A local branch state\t"${branchState}"`);
  assert.equal(git('status', '--porcelain'), '');
});

test('unknown comparison base or a malformed invocation fails instead of silently passing', (t) => {
  const { run } = fixture(t);
  assert.notEqual(run('--check', '--invalid-base').status, 0);
  assert.equal(run('--check').status, 2);
});


function trackCleanupCandidates(git, write) {
  const names = ['cli-latest', 'gotrue-version', 'linked-project.json', 'pooler-url', 'postgres-version',
    'project-ref', 'rest-version', 'storage-migration', 'storage-version'];
  const expected = ['supabase/.temp', 'supabase/supabase/.temp'].flatMap(dir => names.map(name => dir + '/' + name));
  for (const path of expected) write(path);
  git('add', '-f', '--', ...expected);
}

test('cleanup readiness checks exact candidate set and ignore rules without staging any changes', (t) => {
  const { git, write, run } = fixture(t);
  trackCleanupCandidates(git, write);
  const baseline = git('write-tree');
  assert.match(run('--check-cleanup-ready').stdout, /verified: 17 candidates/);
  assert.equal(run('--check-cleanup-ready').status, 0);
  assert.equal(git('write-tree'), baseline);
  git('rm', '--cached', '--', marker);
  write(branchState);
  git('add', '-f', '--', branchState);
  write('supabase/.gitignore', '\n');
  const divergent = git('write-tree');
  const rejected = run('--check-cleanup-ready');
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.ok(rejected.stdout.includes('missing tracked path\t"' + marker + '"'));
  assert.ok(rejected.stdout.includes('unexpected tracked path\t"' + branchState + '"'));
  assert.ok(rejected.stdout.includes('candidate not ignored'));
  assert.equal(git('write-tree'), divergent);
});


test('cleanup readiness rejects local-only excludes even though Git would ignore every candidate on this computer', (t) => {
  const { git, write, run } = fixture(t);
  trackCleanupCandidates(git, write);
  write('supabase/.gitignore', '\n');
  git('add', '--', 'supabase/.gitignore');
  write('.git/info/exclude', '.temp\n');
  const baseline = git('write-tree');
  assert.equal(git('check-ignore', '--no-index', generated), generated);
  const result = run('--check-cleanup-ready');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /candidate not ignored by repository rule/);
  assert.doesNotMatch(result.stdout + result.stderr, /\.git\/info\/exclude|synthetic fixture/);
  assert.equal(git('write-tree'), baseline);
});

test('cleanup readiness rejects an unstaged ignore fix and an untracked replacement', (t) => {
  const { git, write, run } = fixture(t);
  trackCleanupCandidates(git, write);
  write('supabase/.gitignore', '\n');
  git('add', '--', 'supabase/.gitignore');
  write('supabase/.gitignore', '.temp\n');
  const baseline = git('write-tree');
  assert.equal(git('check-ignore', '--no-index', generated), generated);
  const dirty = run('--check-cleanup-ready');
  assert.equal(dirty.status, 1, dirty.stderr);
  assert.match(dirty.stderr, /Repository cleanup ignore rules must be tracked and match the index/);
  assert.equal(git('write-tree'), baseline);

  git('add', '--', 'supabase/.gitignore');
  git('rm', '--cached', '--', 'supabase/.gitignore');
  const untrackedRules = git('write-tree');
  const untracked = run('--check-cleanup-ready');
  assert.equal(untracked.status, 1, untracked.stderr);
  assert.match(untracked.stderr, /Repository cleanup ignore rules must be tracked and match the index/);
  assert.equal(git('write-tree'), untrackedRules);
});

test('cleanup readiness accepts normal Git CRLF checkout but still rejects a working-copy rule edit', (t) => {
  const { cwd, git, write, run } = fixture(t);
  trackCleanupCandidates(git, write);
  git('config', 'core.autocrlf', 'true');
  rmSync(join(cwd, 'supabase/.gitignore'));
  git('checkout-index', '--force', '--', 'supabase/.gitignore');
  const worktree = readFileSync(join(cwd, 'supabase/.gitignore'), 'latin1');
  const indexed = git('show', ':supabase/.gitignore');
  assert.match(worktree, /\r\n/);
  assert.doesNotMatch(indexed, /\r\n/);
  assert.equal(git('diff', '--name-only', '--', 'supabase/.gitignore'), '');
  assert.equal(git('check-ignore', '--no-index', generated), generated);

  const baseline = git('write-tree');
  const clean = run('--check-cleanup-ready');
  assert.equal(clean.status, 0, clean.stderr);

  write('supabase/.gitignore', worktree.replace('\r\n', '\n'));
  assert.equal(run('--check-cleanup-ready').status, 1);

  // The edit need not affect these candidate paths to be an unstaged rule change.
  write('supabase/.gitignore', worktree + 'additional-working-copy-rule\r\n');
  assert.equal(git('check-ignore', '--no-index', generated), generated);
  assert.equal(git('diff', '--name-only', '--', 'supabase/.gitignore'), 'supabase/.gitignore');
  const modified = run('--check-cleanup-ready');
  assert.equal(modified.status, 1, modified.stderr);
  assert.match(modified.stderr, /Repository cleanup ignore rules must be tracked and match the index/);
  assert.equal(git('write-tree'), baseline);
});

test('rejects a force-added AI output without opening or listing its generated files', (t) => {
  const { cwd, git, write, base, run } = fixture(t);
  const output = 'ai_context_output/local-snapshot/demonstration.txt';
  write(output, 'synthetic fixture, never printed by the guard\n');
  assert.equal(run('--check', base).status, 0, 'untracked output is not blocked');

  git('add', '-f', '--', output);
  const index = git('write-tree');
  const rejected = run('--check', base);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /Generated AI context output must not be tracked/);
  assert.doesNotMatch(rejected.stdout + rejected.stderr, /demonstration|never printed/);
  assert.equal(git('write-tree'), index);
  assert.equal(readFileSync(join(cwd, output), 'utf8'), 'synthetic fixture, never printed by the guard\n');
});

test('blocked generated roots include case variants and a root itself, but not similarly named source', (t) => {
  const { git, write, base, run } = fixture(t);
  write('src/ai_context_output_reader.ts');
  git('add', '--', 'src/ai_context_output_reader.ts');
  assert.equal(run('--check', base).status, 0);

  const fixtureBlob = git('rev-parse', `:${archive}`);
  git('-c', 'core.ignoreCase=false', 'update-index', '--add', '--cacheinfo', `120000,${fixtureBlob},Ai_Context_Output`);
  assert.equal(run('--check', base).status, 1, 'an indexed symlink at a case-variant output root is blocked');
});

test('rejects new case-variant CLI state and CLI entry replacement without staging anything itself', (t) => {
  const { git, base, run } = fixture(t);
  const fixtureBlob = git('rev-parse', `:${archive}`);
  const entries = [
    ['100644', 'SuPaBaSe/nested/.TeMp/cache-fixture'],
    ['120000', 'supabase/nested/.BrAnChEs'],
    ['120000', 'supabase/extra/.temp'],
  ];
  for (const [mode, path] of entries) {
    git('-c', 'core.ignoreCase=false', 'update-index', '--add', '--cacheinfo', `${mode},${fixtureBlob},${path}`);
  }
  const index = git('write-tree');
  const rejected = run('--check', base);
  assert.equal(rejected.status, 1, rejected.stderr);
  for (const [, path] of entries) assert.ok(rejected.stdout.includes(JSON.stringify(path)));
  assert.equal(git('write-tree'), index);
});
