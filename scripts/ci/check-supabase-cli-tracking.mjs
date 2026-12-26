import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { cachePaths, marker as releaseMarker } from './supabase-cli-temp-paths.mjs';

const repositoryIgnoreRules = 'supabase/.gitignore';
const cachePathspecs = [
  ':(top,icase,glob)supabase/**/.temp',
  ':(top,icase,glob)supabase/**/.temp/**',
  ':(top,icase,glob)supabase/**/.branches',
  ':(top,icase,glob)supabase/**/.branches/**',
];
const aiOutputPathspecs = [
  ':(top,icase,glob)ai_context_output',
  ':(top,icase,glob)ai_context_output/**',
];
const linkStateNames = new Set(['linked-project.json', 'pooler-url', 'project-ref']);
const generatedNames = new Set([
  'cli-latest', 'gotrue-version', 'postgres-version', 'rest-version', 'storage-migration', 'storage-version',
]);
const gitOptions = { encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' } };

function classify(path) {
  if (path === releaseMarker) return 'release marker';
  if (path.includes('/.branches/')) return 'local branch state';
  const name = path.slice(path.lastIndexOf('/.temp/') + '/.temp/'.length);
  if (linkStateNames.has(name)) return 'local link state';
  if (generatedNames.has(name)) return 'generated cache';
  return 'review required';
}

function gitFields(args) {
  return execFileSync('git', args, gitOptions).split('\0').slice(0, -1);
}

function matchesIndexedIgnoreRules(indexed, worktree) {
  if (indexed.equals(worktree)) return true;
  // Permit a normal Git LF-to-CRLF checkout, not arbitrary content/filters.
  // latin1 maps each byte to one code unit so only the line endings can change.
  if (indexed.includes(0x0d)) return false;
  return Buffer.from(indexed.toString('latin1').replaceAll('\n', '\r\n'), 'latin1').equals(worktree);
}

function report(category, path) {
  console.log(`${category}\t${JSON.stringify(path)}`);
}

const args = process.argv.slice(2);
if (args.length === 0) {
  for (const path of new Set(gitFields(['ls-files', '--cached', '--full-name', '-z', '--', ...cachePathspecs]))) {
    report(classify(path), path);
  }
} else if (args.length === 1 && args[0] === '--check-cleanup-ready') {
  const expected = new Set([releaseMarker, ...cachePaths]);
  const tracked = new Set(gitFields(['ls-files', '--cached', '--full-name', '-z', '--', ...cachePathspecs]));
  const indexRules = spawnSync('git', ['show', `:${repositoryIgnoreRules}`], {
    env: gitOptions.env, stdio: ['ignore', 'pipe', 'ignore'],
  });
  let rulesMatchIndex = false;
  try {
    rulesMatchIndex = indexRules.status === 0
      && lstatSync(repositoryIgnoreRules).isFile()
      && matchesIndexedIgnoreRules(indexRules.stdout, readFileSync(repositoryIgnoreRules));
  } catch {
    // A missing, unreadable or unstable working copy cannot prove portability.
  }
  if (!rulesMatchIndex) {
    console.error('Repository cleanup ignore rules must be tracked and match the index.');
    process.exitCode = 1;
  }
  const result = spawnSync('git', ['check-ignore', '--no-index', '--verbose', '-z', '--stdin'], {
    ...gitOptions, input: cachePaths.join('\0') + '\0',
  });
  if (result.error || ![0, 1].includes(result.status)) {
    console.error('Unable to check cleanup ignore rules.');
    process.exit(1);
  }
  const matches = result.stdout.split('\0').slice(0, -1);
  const ignored = new Set();
  for (let i = 0; i < matches.length; i += 4) {
    const [source, line, pattern, path] = matches.slice(i, i + 4);
    if (source === repositoryIgnoreRules && line && pattern && !pattern.startsWith('!')) ignored.add(path);
  }
  for (const [label, paths] of [
    ['unexpected tracked path', [...tracked].filter(path => !expected.has(path))],
    ['missing tracked path', [...expected].filter(path => !tracked.has(path))],
    ['candidate not ignored by repository rule', cachePaths.filter(path => !ignored.has(path))],
  ]) {
    for (const path of paths) {
      report(label, path);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`Cleanup inventory verified: ${cachePaths.length} candidates; release marker retained.`);
} else if (args.length === 2 && args[0] === '--check' && args[1]) {
  const base = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${args[1]}^{tree}`], gitOptions).trim();
  // Test tracked paths, not generated file contents, and do not disclose file names.
  // Case variants and files/symlinks at the root itself are covered as well as descendants.
  const output = spawnSync('git', ['ls-files', '--cached', '--full-name', '-z', '--', ...aiOutputPathspecs], {
    env: gitOptions.env, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024,
  });
  if (output.error || output.status !== 0) {
    console.error('Unable to verify generated AI context tracking.');
    process.exitCode = 1;
  } else if (output.stdout.length > 0) {
    console.error('Generated AI context output must not be tracked.');
    process.exitCode = 1;
  }

  const changes = gitFields([
    'diff', '--cached', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv', '--name-status', '-z',
    base, '--', ...cachePathspecs,
  ]);
  for (let index = 0; index < changes.length; index += 2) {
    const [status, path] = changes.slice(index, index + 2);
    const allowed = path === releaseMarker ? status === 'M' : status === 'D' && cachePaths.includes(path);
    if (!allowed) {
      report(`${status} ${classify(path)}`, path);
      process.exitCode = 1;
    }
  }
} else {
  console.error('Usage: node scripts/ci/check-supabase-cli-tracking.mjs [--check <base> | --check-cleanup-ready]');
  process.exitCode = 2;
}
