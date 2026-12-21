import { execFileSync, spawnSync } from 'node:child_process';
import { cachePaths, marker as releaseMarker } from './supabase-cli-temp-paths.mjs';

const cachePathspecs = [
  ':(top,glob)supabase/**/.temp/**',
  ':(top,glob)supabase/**/.branches/**',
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
  const result = spawnSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
    ...gitOptions, input: cachePaths.join('\0') + '\0',
  });
  if (result.error || ![0, 1].includes(result.status)) {
    console.error('Unable to check local ignore rules.');
    process.exit(1);
  }
  const ignored = new Set(result.stdout.split('\0').slice(0, -1));
  for (const [label, paths] of [
    ['unexpected tracked path', [...tracked].filter(path => !expected.has(path))],
    ['missing tracked path', [...expected].filter(path => !tracked.has(path))],
    ['candidate not ignored', cachePaths.filter(path => !ignored.has(path))],
  ]) {
    for (const path of paths) {
      report(label, path);
      process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log(`Cleanup inventory verified: ${cachePaths.length} candidates; release marker retained.`);
} else if (args.length === 2 && args[0] === '--check' && args[1]) {
  const base = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${args[1]}^{tree}`], gitOptions).trim();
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
