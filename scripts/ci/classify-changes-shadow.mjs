import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyFiles } from './classify-changes.mjs';

const prEvent = 'pull_request';
const shaPattern = /^[0-9a-f]{40}$/;
const cliMaintenance = new Set([
  'scripts/ci/check-supabase-cli-tracking.mjs',
  'scripts/ci/check-supabase-cli-tracking.test.mjs',
  'scripts/ci/snapshot-supabase-cli-temp.mjs',
  'scripts/ci/snapshot-supabase-cli-temp.test.mjs',
  'scripts/ci/supabase-cli-temp-paths.mjs',
]);
const isDoc = path => /^docs\/.+\.md$/i.test(path) || ['README.md', 'CLAUDE.md', 'AGENTS.md', 'SECURITY.md'].includes(path);
const describeChecks = scope => Object.entries(scope).filter(([, value]) => value === true).map(([key]) => key).join(', ') || 'none';

function isRepoPath(path) {
  return typeof path === 'string' && path.length > 0
    && !/[\u0000-\u001f\u007f]/u.test(path)
    && !path.split('/').some(part => !part || part === '.' || part === '..');
}

function fullPrScope() {
  return { ...classifyFiles([], 'workflow_dispatch'), secretScan: true };
}

function hasKnownScope(path) {
  if (isDoc(path) || path === 'collect_code.js') return true;
  // The registered selector, not a second broad directory allowlist, defines what has coverage.
  return Object.entries(classifyFiles([path], prEvent)).some(([key, value]) => key !== 'secretScan' && value === true);
}

// This comparison is advisory only. Nothing consumes it as a job-selection output.
export function comparePrScopes(paths) {
  if (!Array.isArray(paths) || paths.length === 0 || !Array.from(paths).every(isRepoPath)) {
    return { reason: 'diff unavailable or empty; recommend full scope', legacy: null, candidate: fullPrScope() };
  }

  // Legacy uses Git's default line/quoting format rather than raw NUL-delimited paths.
  // Do not claim parity for any name whose representation could differ.
  if (paths.some(path => /[^\x20-\x7e]|["\\]/u.test(path))) {
    return { reason: 'legacy filename quoting is ambiguous; recommend full scope', legacy: null, candidate: fullPrScope() };
  }

  const legacy = classifyFiles(paths, prEvent);
  if (!paths.every(hasKnownScope)) {
    return { reason: 'unclassified path; recommend full scope', legacy, candidate: fullPrScope() };
  }

  if (paths.some(path => cliMaintenance.has(path)) && paths.every(path => (
    cliMaintenance.has(path) || isDoc(path) || path === 'vercel.json'
  ))) {
    // Only pure, enumerated CLI inventory/snapshot maintenance is considered here.
    // Changes to the actual tracked Supabase state, release marker, runtime or workflow do not qualify.
    return {
      reason: 'CLI maintenance only; retain core, Vercel contract and secret scan',
      legacy,
      candidate: {
        ...legacy,
        core: true,
        vercelConfig: true,
        database: false,
        databaseUpgrade: false,
        ui: false,
        transport: false,
        e2eCritical: false,
        e2eAll: false,
        e2eFiles: [],
      },
    };
  }

  if (paths.includes('collect_code.js')) {
    return { reason: 'root collector; retain legacy checks and select core', legacy, candidate: { ...legacy, core: true } };
  }

  return { reason: 'same scope; retain legacy selection', legacy, candidate: legacy };
}

export function readVerifiedPrPaths({ baseSha, headSha, mergeSha }, cwd = process.cwd()) {
  if (![baseSha, headSha, mergeSha].every(sha => typeof sha === 'string' && shaPattern.test(sha))) return null;
  const git = (...args) => execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1' },
    maxBuffer: 2 * 1024 * 1024,
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    if (git('rev-parse', '--verify', 'HEAD^{commit}').toString().trim() !== mergeSha) return null;
    // A PR merge ref has exactly these two parents, even on the depth-two checkout.
    if (git('show', '-s', '--format=%P', mergeSha).toString().trim() !== baseSha + ' ' + headSha) return null;
    const bytes = git('diff', '--name-only', '-z', '--no-renames', '--no-relative',
      '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', baseSha, mergeSha, '--');
    if (bytes.length === 0) return [];
    const fields = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).split('\0');
    if (fields.pop() !== '' || !fields.every(isRepoPath)) return null;
    return fields;
  } catch {
    return null;
  }
}

export function formatScopeComparison({ reason, legacy, candidate }) {
  return [
    '## Draft Fast Check: advisory scope comparison',
    '',
    'This is not a merge check. The existing required CI is unchanged.',
    '',
    '- Decision: ' + reason + '.',
    '- Legacy scope (replay): ' + (legacy ? describeChecks(legacy) : 'not assessed') + '.',
    '- Shadow scope (not executed): ' + describeChecks(candidate) + '.',
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const paths = readVerifiedPrPaths({
    baseSha: process.env.SHADOW_PR_BASE_SHA,
    headSha: process.env.SHADOW_PR_HEAD_SHA,
    mergeSha: process.env.SHADOW_MERGE_SHA,
  });
  const summary = formatScopeComparison(comparePrScopes(paths));
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}
