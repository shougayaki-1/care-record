import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const collector = fileURLToPath(new URL('../../collect_code.js', import.meta.url));
const ignoreFile = fileURLToPath(new URL('../../.gitignore', import.meta.url));
const sourceData = 'committed code\n';

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ai-context-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'repo');
  mkdirSync(root);
  mkdirSync(path.join(root, 'src'));
  mkdirSync(path.join(root, 'supabase', '.temp'), { recursive: true });
  mkdirSync(path.join(root, 'supabase', 'migrations', 'old'), { recursive: true });
  mkdirSync(path.join(root, 'supabase', 'supabase', '.temp'), { recursive: true });
  writeFileSync(path.join(root, 'src', 'fixture.ts'), sourceData);
  writeFileSync(path.join(root, 'src', '.env.json'), 'private synthetic marker\n');
  writeFileSync(path.join(root, 'supabase', '.temp', 'linked-project.json'), 'not a Git fixture input\n');
  writeFileSync(path.join(root, 'supabase', 'supabase', '.temp', 'linked-project.json'), 'nested excluded fixture\n');
  writeFileSync(path.join(root, 'supabase', 'migrations', 'old', 'archived.sql'), 'old excluded fixture\n');
  const outside = path.join(dir, 'outside.txt');
  writeFileSync(outside, 'outside excluded fixture\n');
  symlinkSync(outside, path.join(root, 'src', 'link.txt'));

  git(root, 'init', '-q');
  git(root, 'add', '.');
  git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'synthetic fixture');
  const commit = git(root, 'rev-parse', 'HEAD');
  const blob = git(root, 'rev-parse', 'HEAD:src/fixture.ts');
  return { root, dir, commit, blob };
}

function run(root, ...args) {
  return spawnSync(process.execPath, [collector, ...args], { cwd: root, encoding: 'utf8' });
}

function snapshots(root) {
  const base = path.join(root, 'ai_context_output');
  return readdirSync(base).map((file) => path.join(base, file));
}

test('exports only eligible committed blobs and records exact Git provenance', (t) => {
  const { root, commit, blob } = fixture(t);
  writeFileSync(path.join(root, 'src', 'fixture.ts'), 'worktree-only edit\n');
  writeFileSync(path.join(root, 'src', 'untracked.ts'), 'untracked fixture\n');
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const [out] = snapshots(root);
  assert.equal(path.basename(out).slice(0, 12), commit.slice(0, 12));
  assert.deepEqual(JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8')), {
    sourceCommit: commit,
    files: [{ path: 'src/fixture.ts', blob, bytes: Buffer.byteLength(sourceData) }],
  });
  assert.equal(readFileSync(path.join(out, 'split/src/fixture.ts.txt'), 'utf8'), sourceData);
  assert.equal(readFileSync(path.join(out, 'all_source_code.txt'), 'utf8'),
    '\n--- START OF FILE src/fixture.ts ---\n\n' + sourceData + '\n\n');
});

test('dry run and invalid input create no output', (t) => {
  const { root } = fixture(t);
  const result = run(root, '--dry-run', '--max-file-size=1');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0 eligible committed files/);
  assert.notEqual(run(root, '--max-file-size=1.5').status, 0);
  assert.equal(existsSync(path.join(root, 'ai_context_output')), false);
});

test('repeat exports and split-only preserve existing output', (t) => {
  const { root } = fixture(t);
  assert.equal(run(root, '--split-only').status, 0);
  const [original] = snapshots(root);
  assert.equal(existsSync(path.join(original, 'all_source_code.txt')), false);
  const note = path.join(original, 'user-note.txt');
  writeFileSync(note, 'keep this existing note');
  assert.equal(run(root, '--split-only').status, 0);
  assert.equal(snapshots(root).length, 2);
  assert.equal(readFileSync(note, 'utf8'), 'keep this existing note');
});

test('an output symlink is not followed or removed', (t) => {
  const { root, dir } = fixture(t);
  const outside = path.join(dir, 'external-output');
  mkdirSync(outside);
  const original = path.join(root, 'ai_context_output');
  symlinkSync(outside, original);
  const result = run(root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /output root must be a real directory/);
  assert.deepEqual(readdirSync(outside), []);
  assert.ok(existsSync(original));
});

test('ignore rules target generated snapshots and both CLI state locations, not SQL', (t) => {
  const { root } = fixture(t);
  copyFileSync(ignoreFile, path.join(root, '.gitignore'));
  for (const file of ['ai_context_output/fresh/manifest.json', 'supabase/.temp/new-cache',
    'supabase/supabase/.temp/new-cache']) {
    assert.equal(spawnSync('git', ['check-ignore', '--no-index', '-q', file], { cwd: root }).status, 0);
  }
  assert.equal(spawnSync('git', ['check-ignore', '--no-index', '-q', 'supabase/migrations/old/archived.sql'],
    { cwd: root }).status, 1);
});

test('rejects staged generated output without reading its contents or changing existing files', (t) => {
  const { root, commit } = fixture(t);
  copyFileSync(ignoreFile, path.join(root, '.gitignore'));
  const snapshot = 'ai_context_output/fresh/manifest.json';
  const data = 'private synthetic export fixture\n';
  mkdirSync(path.dirname(path.join(root, snapshot)), { recursive: true });
  writeFileSync(path.join(root, snapshot), data);
  git(root, 'add', '-f', '--', snapshot);
  const tree = git(root, 'write-tree');
  for (const mode of ['--dry-run', '--split-only']) {
    const result = run(root, mode);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Generated AI snapshot paths are tracked/);
    assert.doesNotMatch(result.stdout + result.stderr, /private synthetic export fixture|manifest\.json/);
  }
  assert.equal(git(root, 'write-tree'), tree);
  assert.equal(git(root, 'rev-parse', 'HEAD'), commit);
  assert.equal(readFileSync(path.join(root, snapshot), 'utf8'), data);
  assert.equal(snapshots(root).length, 1);
});

test('checks HEAD independently of the staged paths and does not remove a tracked output-root file', (t) => {
  const { root } = fixture(t);
  const generated = 'ai_context_output';
  const file = path.join(root, generated);
  writeFileSync(file, 'existing synthetic root file\n');
  git(root, 'add', '-f', '--', generated);
  git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'synthetic committed output');
  git(root, 'rm', '--cached', '--', generated);
  const checkoutTree = git(root, 'write-tree');

  const result = run(root, '--dry-run');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Generated AI snapshot paths are tracked/);
  assert.equal(git(root, 'write-tree'), checkoutTree);
  assert.equal(readFileSync(file, 'utf8'), 'existing synthetic root file\n');
});

test('only the exact root boundary is checked; tracked team examples and guidance remain ordinary sources', (t) => {
  const { root } = fixture(t);
  const examples = 'ai_context_output_examples/README.md';
  const guidance = 'AGENTS.md';
  mkdirSync(path.dirname(path.join(root, examples)));
  writeFileSync(path.join(root, examples), 'tracked team example fixture\n');
  writeFileSync(path.join(root, guidance), 'tracked team guidance fixture\n');
  git(root, 'add', '--', examples, guidance);
  const before = git(root, 'write-tree');
  const result = run(root, '--dry-run');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 eligible committed files/);
  assert.equal(git(root, 'write-tree'), before);
  assert.equal(existsSync(path.join(root, 'ai_context_output')), false);
});

test('holds a case-aliased generated directory in the Git index without disclosing names or contents', (t) => {
  const { root } = fixture(t);
  const tracked = 'AI_CONTEXT_OUTPUT/fixture\nAO.json';
  const file = path.join(root, tracked);
  mkdirSync(path.dirname(file));
  writeFileSync(file, 'synthetic export content');
  git(root, 'add', '-f', '--', tracked);
  const before = git(root, 'write-tree');
  const result = run(root, '--split-only');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Generated AI snapshot paths are tracked/);
  assert.doesNotMatch(result.stdout + result.stderr, /AO\.json|synthetic export content/);
  assert.equal(readFileSync(file, 'utf8'), 'synthetic export content');
  assert.deepEqual(readdirSync(path.dirname(file)), [path.basename(file)]);
  assert.equal(git(root, 'write-tree'), before);
});

test('holds a case-aliased root from HEAD even when its removal is staged', (t) => {
  const { root } = fixture(t);
  const tracked = 'Ai_Context_Output';
  const file = path.join(root, tracked);
  writeFileSync(file, 'synthetic tracked root fixture\n');
  git(root, 'add', '-f', '--', tracked);
  git(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'synthetic case alias');
  git(root, 'rm', '--cached', '--', tracked);
  const before = git(root, 'write-tree');
  const result = run(root, '--dry-run');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Generated AI snapshot paths are tracked/);
  assert.equal(readFileSync(file, 'utf8'), 'synthetic tracked root fixture\n');
  assert.equal(git(root, 'write-tree'), before);
});

test('NUL-separated names do not misidentify lookalike, nested or newline-bearing team paths', (t) => {
  const { root } = fixture(t);
  const fixtures = ['AI_CONTEXT_OUTPUT_EXAMPLES/sample.md', 'docs/AI_CONTEXT_OUTPUT/example.md', 'team\nAI_CONTEXT_OUTPUT/example.md'];
  for (const file of fixtures) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), 'synthetic non-output fixture\n');
  }
  git(root, 'add', '--', ...fixtures);
  const before = git(root, 'write-tree');
  const result = run(root, '--dry-run');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(root, 'write-tree'), before);
  assert.equal(existsSync(path.join(root, 'ai_context_output')), false);
});

test('an inventory Git error stops before writing and does not expose Git diagnostics', (t) => {
  const { root } = fixture(t);
  const index = path.join(root, '.git', 'index');
  const expected = 'synthetic invalid index content';
  writeFileSync(index, expected);
  const result = run(root, '--split-only');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Unable to verify whether AI snapshot output is tracked/);
  assert.doesNotMatch(result.stdout + result.stderr, /fatal:|synthetic invalid index content/);
  assert.equal(readFileSync(index, 'utf8'), expected);
  assert.equal(existsSync(path.join(root, 'ai_context_output')), false);
});
