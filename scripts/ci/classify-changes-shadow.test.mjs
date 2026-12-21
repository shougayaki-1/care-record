import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { classifyFiles } from './classify-changes.mjs';
import { comparePrScopes, formatScopeComparison, readVerifiedPrPaths } from './classify-changes-shadow.mjs';

// Public names-only fixtures, pulled from the GitHub files lists while reviewing #395.
const recentPrFiles = new Map([
  [
    383,
    [
      "docs/mcp-workspace-list-312.md",
      "scripts/security/mcp-workspace-list.test.mjs"
    ]
  ],
  [
    384,
    [
      "docs/development.md",
      "scripts/ci/check-supabase-cli-tracking.mjs",
      "scripts/ci/check-supabase-cli-tracking.test.mjs",
      "scripts/ci/snapshot-supabase-cli-temp.mjs",
      "scripts/ci/supabase-cli-temp-paths.mjs",
      "vercel.json"
    ]
  ],
  [
    387,
    [
      "docs/audits/record-input-baseline.md",
      "tests/record-ui.spec.ts"
    ]
  ],
  [
    389,
    [
      "docs/edge-build-verification.md",
      "scripts/edge/build.mjs",
      "scripts/edge/build.test.mjs",
      "vercel.json"
    ]
  ],
  [
    391,
    [
      "docs/audits/overtime-v2-synthetic-comparison.md",
      "docs/audits/record-input-baseline.md",
      "docs/development.md",
      "docs/edge-build-verification.md",
      "docs/mcp-workspace-list-312.md",
      "scripts/ci/check-supabase-cli-tracking.mjs",
      "scripts/ci/check-supabase-cli-tracking.test.mjs",
      "scripts/ci/snapshot-supabase-cli-temp.mjs",
      "scripts/ci/supabase-cli-temp-paths.mjs",
      "scripts/edge/build.mjs",
      "scripts/edge/build.test.mjs",
      "scripts/security/mcp-workspace-list.test.mjs",
      "src/components/pdf/ServiceRecordDocument.render.test.tsx",
      "src/lib/ai/mcpCandidateSubmit.test.ts",
      "src/utils/laborPremiumV2Comparison.test.ts",
      "src/utils/statisticsSource.test.ts",
      "tests/record-ui.spec.ts",
      "vercel.json"
    ]
  ],
  [
    392,
    [
      "src/utils/statisticsStaffAttribution.test.ts",
      "src/utils/statisticsStaffAttribution.ts",
      "vercel.json"
    ]
  ],
  [
    393,
    [
      "scripts/testing/weekly-overtime-display.ts",
      "src/utils/weeklyOvertimeDisplay.test.ts",
      "vercel.json"
    ]
  ],
  [
    394,
    [
      "src/utils/laborPremium.test.ts",
      "supabase/functions/_shared/labor-premium.ts",
      "vercel.json"
    ]
  ]
]);

const heavy = ['database', 'databaseUpgrade', 'ui', 'transport', 'e2eAll'];
const full = [...heavy, 'core', 'dependencies', 'secretScan', 'vercelConfig'];

test('real #384 maintenance shortlist drops only the heavy shadow scope', () => {
  const { legacy, candidate } = comparePrScopes(recentPrFiles.get(384));
  for (const key of heavy) {
    assert.equal(legacy[key], true, key);
    assert.equal(candidate[key], false, key);
  }
  for (const key of ['core', 'vercelConfig', 'secretScan']) {
    assert.equal(candidate[key], true, key);
  }
  assert.equal(candidate.e2eCritical, false);
  assert.deepEqual(candidate.e2eFiles, []);
});

test('real mixed #391 and E2E/Edge changes keep legacy scope and coverage', () => {
  for (const number of [383, 387, 389, 391, 392, 393, 394]) {
    const files = recentPrFiles.get(number);
    const { legacy, candidate } = comparePrScopes(files);
    assert.deepEqual(legacy, classifyFiles(files, 'pull_request'), String(number));
    assert.deepEqual(candidate, legacy, String(number));
  }
  assert.equal(comparePrScopes(recentPrFiles.get(391)).candidate.databaseUpgrade, true);
  assert.equal(comparePrScopes(recentPrFiles.get(387)).candidate.e2eAll, true);
  assert.equal(comparePrScopes(recentPrFiles.get(394)).candidate.database, true);
  assert.equal(comparePrScopes(recentPrFiles.get(394)).candidate.e2eCritical, true);
});

test('maintenance filtering is exact, including when files are renamed or require DB coverage', () => {
  const maintenance = recentPrFiles.get(384);
  for (const path of [
    '.github/workflows/ci.yml',
    'scripts/ci/snapshot-supabase-cli-temp-rewritten.mjs',
    'scripts/db/run-session-scope-ci.mjs',
    'supabase/.temp/postgres-version',
    'supabase/migrations/20261221000000_fixture.sql',
    'scripts/audit/fixture.mjs',
    'src/utils/permissions.ts',
    'package-lock.json',
  ]) {
    const { legacy, candidate } = comparePrScopes([...maintenance, path]);
    assert.deepEqual(candidate, legacy, path);
    assert.equal(candidate.databaseUpgrade, true, path);
    assert.equal(candidate.e2eAll, true, path);
  }
});

test('unknown or partly unknown names conservatively recommend full scope', () => {
  const cases = [
    ['engine/status-writer.mjs'],
    ['infra/terraform/example.tf'],
    ['new-root.js', 'docs/CI.md'],
    ['examples/vercel.json', ...recentPrFiles.get(384)],
  ];
  for (const names of cases) {
    const { legacy, candidate, reason } = comparePrScopes(names);
    assert.ok(legacy);
    assert.match(reason, /unclassified/);
    for (const key of full) assert.equal(candidate[key], true, key);
    assert.equal(candidate.e2eCritical, false);
  }
});

test('unavailable, malformed and empty inputs never pass as docs-only', () => {
  for (const paths of [
    null, [], new Array(2), [undefined], ['../vercel.json'], ['/vercel.json'], ['src//x.ts'],
    ['a\nb'], ['docs/testing.md', false],
  ]) {
    const { legacy, candidate, reason } = comparePrScopes(paths);
    assert.equal(legacy, null);
    assert.match(reason, /diff unavailable or empty/);
    for (const key of full) assert.equal(candidate[key], true, key);
  }
});

test('root collector selects core without relaxing other checks; docs-only keeps secret scan', () => {
  const { legacy, candidate } = comparePrScopes([
    'collect_code.js',
    'supabase/migrations/20261221000000_fixture.sql',
  ]);
  assert.equal(candidate.core, true);
  assert.equal(candidate.databaseUpgrade, true);
  assert.deepEqual(candidate, { ...legacy, core: true });
  const single = comparePrScopes(['collect_code.js']);
  assert.equal(single.legacy.core, false);
  assert.equal(single.candidate.core, true);
  assert.equal(single.candidate.secretScan, true);
  const docs = comparePrScopes(['README.md', 'docs/testing.md']);
  assert.deepEqual(docs.candidate, docs.legacy);
  assert.equal(docs.candidate.core, false);
  assert.equal(docs.candidate.secretScan, true);
});

function makeMerge(t, mutate) {
  const tmp = mkdtempSync(join(tmpdir(), 'care-ci-shadow-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const origin = join(tmp, 'origin');
  const checkout = join(tmp, 'checkout');
  mkdirSync(origin);
  const env = {
    PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const originGit = (...args) => git(origin, ...args);
  const migration = 'supabase/migrations/20261221000000_fixture.sql';
  originGit('init', '-q', '-b', 'main');
  originGit('config', 'user.email', 'fixture@example.invalid');
  originGit('config', 'user.name', 'CI fixture');
  writeFileSync(join(origin, 'vercel.json'), '{}');
  mkdirSync(dirname(join(origin, migration)), { recursive: true });
  writeFileSync(join(origin, migration), '-- synthetic path-only fixture\n');
  originGit('add', '.');
  originGit('commit', '-qm', 'Create base');
  const baseSha = originGit('rev-parse', 'HEAD');
  originGit('switch', '-qc', 'feature');
  mutate(originGit, origin, migration);
  originGit('add', '-A');
  originGit('commit', '-qm', 'Create head');
  const headSha = originGit('rev-parse', 'HEAD');
  originGit('switch', '-q', 'main');
  originGit('merge', '--quiet', '--no-ff', '--no-edit', 'feature');
  const mergeSha = originGit('rev-parse', 'HEAD');
  git(tmp, 'clone', '--quiet', '--depth=2', pathToFileURL(origin).href, checkout);
  assert.equal(git(checkout, 'rev-parse', '--is-shallow-repository'), 'true');
  return { tmp, env, checkout, baseSha, headSha, mergeSha, migration };
}

test('the real CLI checks exact depth-two merge provenance and includes both rename sides and deletion', (t) => {
  const fixture = makeMerge(t, (git, cwd, migration) => {
    mkdirSync(join(cwd, 'docs'));
    git('mv', 'vercel.json', 'docs/retired.md');
    git('rm', migration);
  });
  const { tmp, checkout, env, baseSha, headSha, mergeSha, migration } = fixture;
  assert.deepEqual(readVerifiedPrPaths(fixture, checkout), ['docs/retired.md', migration, 'vercel.json']);
  assert.equal(readVerifiedPrPaths({ baseSha: headSha, headSha: baseSha, mergeSha }, checkout), null);
  assert.equal(readVerifiedPrPaths({ baseSha, headSha, mergeSha: '0'.repeat(40) }, checkout), null);
  assert.equal(readVerifiedPrPaths({ baseSha: '--all', headSha, mergeSha }, checkout), null);
  assert.equal(readVerifiedPrPaths(fixture, tmp), null);

  const entry = fileURLToPath(new URL('./classify-changes-shadow.mjs', import.meta.url));
  const summary = join(tmp, 'summary.md');
  const forbidden = join(tmp, 'forbidden-output');
  const run = expectedHead => execFileSync(process.execPath, [entry], {
    cwd: checkout,
    env: {
      ...env,
      GITHUB_OUTPUT: forbidden,
      GITHUB_STEP_SUMMARY: summary,
      SHADOW_PR_BASE_SHA: baseSha,
      SHADOW_PR_HEAD_SHA: expectedHead,
      SHADOW_MERGE_SHA: mergeSha,
    },
  }).toString();
  const normal = run(headSha);
  assert.equal(readFileSync(summary, 'utf8'), normal);
  assert.match(normal, /not a merge check/);
  assert.match(normal, /Legacy scope.*databaseUpgrade/);
  assert.match(normal, /Shadow scope \(not executed\).*databaseUpgrade/);
  assert.doesNotMatch(normal, /vercel\.json|fixture\.sql/);
  assert.match(run('f'.repeat(40)), /Legacy scope \(replay\): not assessed/);
  assert.throws(() => readFileSync(forbidden), { code: 'ENOENT' });
});

test('git paths with log control characters cannot appear in the report', (t) => {
  const fixture = makeMerge(t, (_git, cwd) => {
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(join(cwd, 'docs/untrusted\nname.md'), '');
  });
  assert.equal(readVerifiedPrPaths(fixture, fixture.checkout), null);
  const summary = formatScopeComparison(comparePrScopes(null));
  assert.doesNotMatch(summary, /untrusted|name\.md/);
  assert.match(summary, /recommend full scope/);
});

test('a real Git C-quoted filename makes legacy comparison inconclusive', (t) => {
  const name = 'docs/雪.md';
  const fixture = makeMerge(t, (_git, cwd) => {
    mkdirSync(join(cwd, 'docs'));
    writeFileSync(join(cwd, name), '');
  });
  assert.deepEqual(readVerifiedPrPaths(fixture, fixture.checkout), [name]);
  const quoted = execFileSync('git', ['-c', 'core.quotePath=true', 'diff', '--no-renames',
    '--name-only', fixture.baseSha, 'HEAD'], {
    cwd: fixture.checkout, env: fixture.env, encoding: 'utf8',
  }).trim();
  assert.match(quoted, /^"docs\//);
  assert.notEqual(quoted, name);
  for (const unconfirmed of [name, 'docs/has"quote.md', 'docs/has\\backslash.md']) {
    const { legacy, candidate, reason } = comparePrScopes([unconfirmed, 'docs/testing.md']);
    assert.equal(legacy, null);
    assert.match(reason, /quoting is ambiguous/);
    for (const key of full) assert.equal(candidate[key], true, key);
  }
});
