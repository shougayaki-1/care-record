const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const TARGET_DIRS = new Set([
  'app', 'src', 'components', 'lib', 'utils', 'hooks', 'types',
  'interfaces', 'prisma', 'supabase', 'actions',
]);
const IGNORED_DIRS = new Set([
  'node_modules', '.next', '.git', '.temp', '.branches', '.vercel',
  'storybook-static', 'ai_context_output', 'coverage',
]);
const ALLOWED_EXTENSIONS = new Set([
  '.cjs', '.css', '.html', '.js', '.json', '.jsx', '.md', '.mjs',
  '.prisma', '.sql', '.toml', '.ts', '.tsx', '.txt', '.yml', '.yaml',
]);
const SKIP_FILENAMES = new Set(['pdf-font.ts', 'package-lock.json', 'yarn.lock']);
const OUTPUT_ROOT = 'ai_context_output';

function parseArgs(args) {
  const options = { dryRun: false, writeUnified: true, maxBytes: 200 * 1024 };
  for (const arg of args) {
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--split-only') options.writeUnified = false;
    else if (arg.startsWith('--max-file-size=')) {
      options.maxBytes = Number(arg.slice('--max-file-size='.length));
      if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > 16 * 1024 * 1024) {
        throw new Error('--max-file-size must be an integer between 1 and 16777216 bytes');
      }
    } else {
      throw new Error('Unknown argument. Use --dry-run, --split-only or --max-file-size=BYTES.');
    }
  }
  return options;
}

function git(args, cwd, maxBuffer = 32 * 1024 * 1024) {
  return execFileSync('git', args, { cwd, maxBuffer });
}

function assertOutputUntracked(root, commit) {
  // Read only path metadata, never a staged/exported blob or the cache itself.
  // Git spelling is case-sensitive even on a case-insensitive worktree.
  const listPaths = (args) => execFileSync('git', args, {
    cwd: root, stdio: 'pipe', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' },
  }).toString('utf8').split('\0');
  const matchesOutputRoot = (filePath) => filePath.split('/', 1)[0].toLowerCase() === OUTPUT_ROOT;
  let tracked;
  try {
    // A staged deletion does not change HEAD. Check each source separately.
    tracked = listPaths(['ls-tree', '-z', '--name-only', commit]).some(matchesOutputRoot)
      || listPaths(['ls-files', '--cached', '--full-name', '-z']).some(matchesOutputRoot);
  } catch {
    throw new Error('Unable to verify whether AI snapshot output is tracked. No snapshot was written.');
  }
  if (tracked) {
    throw new Error('Generated AI snapshot paths are tracked in HEAD or the Git index. Review the tracking before exporting.');
  }
}

function entriesAt(root, commit, options) {
  const entries = git(['ls-tree', '-lrz', commit], root).toString('utf8').split('\0');
  return entries.flatMap((entry) => {
    if (!entry) return [];
    const separator = entry.indexOf('\t');
    if (separator < 0) throw new Error('Invalid Git tree entry.');
    const [mode, type, oid, sizeText] = entry.slice(0, separator).trim().split(/ +/);
    const filePath = entry.slice(separator + 1);
    const segments = filePath.split('/');
    const fileName = segments.at(-1).toLowerCase();
    const size = Number(sizeText);

    if (type !== 'blob' || !['100644', '100755'].includes(mode) ||
        !TARGET_DIRS.has(segments[0]) || !Number.isSafeInteger(size) || size < 0 || size > options.maxBytes ||
        segments.some((segment) => !segment || segment === '.' || segment === '..' ||
          /[\\:\uFFFD]/.test(segment) || IGNORED_DIRS.has(segment)) ||
        filePath.startsWith('supabase/migrations/old/') ||
        filePath.startsWith('supabase/supabase/') ||
        /^\.env(?:\.|$)/.test(fileName) || SKIP_FILENAMES.has(fileName) ||
        !ALLOWED_EXTENSIONS.has(path.extname(fileName))) {
      return [];
    }
    return [{ filePath, oid, size }];
  });
}

function openSnapshotDirectory(root, commit) {
  const out = path.join(root, OUTPUT_ROOT);
  try {
    fs.mkdirSync(out, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if (!fs.lstatSync(out).isDirectory()) {
    throw new Error('Snapshot output root must be a real directory.');
  }
  // Each export occupies a new directory. Never overwrite or delete an older export.
  return fs.mkdtempSync(path.join(out, commit.slice(0, 12) + '-'));
}

function main(args) {
  const options = parseArgs(args);
  const root = git(['rev-parse', '--show-toplevel'], process.cwd()).toString().trimEnd();
  const commit = git(['rev-parse', '--verify', 'HEAD^{commit}'], root).toString().trim();
  assertOutputUntracked(root, commit);
  const entries = entriesAt(root, commit, options);

  if (options.dryRun) {
    console.log(`Dry run: ${entries.length} eligible committed files at ${commit}; no files written.`);
    return;
  }

  const out = openSnapshotDirectory(root, commit);
  const split = path.join(out, 'split');
  fs.mkdirSync(split, { mode: 0o700 });
  const unified = options.writeUnified ? fs.openSync(path.join(out, 'all_source_code.txt'), 'wx', 0o600) : null;
  const files = [];

  try {
    for (const { filePath, oid, size } of entries) {
      const content = git(['cat-file', 'blob', oid], root, Math.max(size + 1, 4096));
      if (content.length !== size || content.includes(0)) continue;
      const dest = path.join(split, ...filePath.split('/')) + '.txt';
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      fs.writeFileSync(dest, content, { flag: 'wx', mode: 0o600 });
      if (unified !== null) {
        fs.writeSync(unified, `\n--- START OF FILE ${filePath} ---\n\n`);
        fs.writeFileSync(unified, content);
        fs.writeSync(unified, '\n\n');
      }
      files.push({ path: filePath, blob: oid, bytes: size });
    }
  } finally {
    if (unified !== null) fs.closeSync(unified);
  }

  const manifest = { sourceCommit: commit, files };
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(`Local snapshot: ${path.relative(root, out)} (${files.length} files from ${commit}). Review before sharing.`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`Snapshot was not completed: ${error.message}`);
    process.exitCode = 1;
  }
}
