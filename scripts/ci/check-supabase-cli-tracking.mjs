import { execFileSync } from 'node:child_process';

const cachePathspecs = [
  ':(top,glob)supabase/**/.temp/**',
  ':(top,glob)supabase/**/.branches/**',
];
const releaseMarker = 'supabase/.temp/postgres-version';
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
} else if (args.length === 2 && args[0] === '--check' && args[1]) {
  const base = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${args[1]}^{tree}`], gitOptions).trim();
  const changes = gitFields([
    'diff', '--cached', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv', '--name-status', '-z',
    base, '--', ...cachePathspecs,
  ]);
  for (let index = 0; index < changes.length; index += 2) {
    const [status, path] = changes.slice(index, index + 2);
    const allowed = path === releaseMarker ? status === 'M' : status === 'D';
    if (!allowed) {
      report(`${status} ${classify(path)}`, path);
      process.exitCode = 1;
    }
  }
} else {
  console.error('Usage: node scripts/ci/check-supabase-cli-tracking.mjs [--check <base>]');
  process.exitCode = 2;
}
