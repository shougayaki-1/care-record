import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const gate = workflow.match(/jq -e '([\s\S]*?)'/)[1];
const jobs = workflow.match(/needs: \[scope, ([^\]]+)\]/)[1].split(', ').concat('scope');
function result(overrides = {}, outputs = {}) {
  const needs = Object.fromEntries(jobs.map(job => [job, { result: 'success' }]));
  needs.scope.outputs = { core: 'true', database: 'true', databaseUpgrade: 'true',
    ui: 'true', transport: 'true', e2eCritical: 'false', e2eAll: 'true', dependencies: 'true', secretScan: 'true', ...outputs };
  for (const [job, value] of Object.entries(overrides)) needs[job].result = value;
  const process = spawnSync('jq', ['-e', gate], { input: JSON.stringify(needs), encoding: 'utf8' });
  if (process.error) throw process.error;
  assert.ok([0, 1].includes(process.status), process.stderr);
  return process.status === 0;
}

test('normal CI runs on Draft promotion as well as the default PR activity types', () => {
  const triggers = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.match(triggers, /^  pull_request:\n(?:    # [^\n]+\n)?    types: \[opened, synchronize, reopened, ready_for_review\]\n  push:\n    branches: \[main\]\n  workflow_dispatch:\n  schedule:\n    - cron: '[^'\n]+'/);
  assert.match(workflow, /^concurrency:\n  group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n  cancel-in-progress: true$/m);
  assert.doesNotMatch(triggers, /pull_request_target|paths(?:-ignore)?:/);
});

test('required CI gate accepts successful checks and rejects failures and cancellations', () => {
  assert.equal(result(), true);
  for (const job of jobs) {
    for (const status of ['failure', 'cancelled']) assert.equal(result({ [job]: status }), false, `${job}: ${status}`);
  }
});
test('selected jobs cannot be silently skipped', () => {
  for (const job of jobs) assert.equal(result({ [job]: 'skipped' }), job === 'e2e', job);
});
test('documentation-only runs accept unselected skipped jobs', () => {
  const overrides = Object.fromEntries(jobs.filter(job => !['scope', 'secret-scan'].includes(job)).map(job => [job, 'skipped']));
  const outputs = Object.fromEntries(['core', 'database', 'databaseUpgrade', 'ui', 'transport', 'e2eCritical', 'e2eAll', 'dependencies'].map(key => [key, 'false']));
  assert.equal(result(overrides, outputs), true);
});
test('critical E2E remains required when full E2E is not selected', () => {
  assert.equal(result({ e2e: 'skipped' }, { e2eAll: 'false', e2eCritical: 'true' }), false);
});
test('production action contracts cannot be skipped when Storybook is not selected', () => {
  assert.equal(result({ ui: 'skipped' }, { ui: 'false', transport: 'true' }), false);
  assert.equal(result({}, { ui: 'false', transport: 'true' }), true);
});


test('the selected Vercel contract runs inside the required scope job, without ignoring failures', () => {
  const scope = workflow.split('  scope:\n')[1].split('  lint-security:\n')[0];
  assert.match(scope, /id: changes\s+run: node scripts\/ci\/classify-changes\.mjs\s+- name: Verify tracked Vercel cron and deployment settings offline\s+if: steps\.changes\.outputs\.vercelConfig == 'true'\s+run: node --test scripts\/ci\/vercel-config\.test\.mjs/);
  assert.doesNotMatch(scope, /continue-on-error/);
});

test('the required scope job rejects tracked CLI state before selecting heavy jobs', () => {
  const scope = workflow.split('  scope:\n')[1].split('  lint-security:\n')[0];
  assert.match(scope, /- name: Verify tracked Supabase CLI file boundary\s+if: github\.event_name == 'pull_request' \|\| github\.event_name == 'push'/);
  assert.match(scope, /CLI_TRACKING_BASE: \$\{\{ github\.event\.pull_request\.base\.sha \|\| github\.event\.before \}\}/);
  assert.match(scope, /run: node scripts\/ci\/check-supabase-cli-tracking\.mjs --check "\$CLI_TRACKING_BASE"\s+- name: Select checks from changed files/);
  assert.doesNotMatch(scope, /continue-on-error/);
  assert.equal(result({ scope: 'failure' }), false);
});

test('config-only scope verification cannot be bypassed by skipping all heavyweight jobs', () => {
  const overrides = Object.fromEntries(jobs.filter(job => !['scope', 'secret-scan'].includes(job)).map(job => [job, 'skipped']));
  const outputs = Object.fromEntries(['core', 'database', 'databaseUpgrade', 'ui', 'transport', 'e2eCritical', 'e2eAll', 'dependencies'].map(key => [key, 'false']));
  assert.equal(result(overrides, outputs), true);
  assert.equal(result({ ...overrides, scope: 'failure' }, outputs), false);
});


test('full Mobile requires both direct jobs while critical Chromium does not require Mobile', () => {
  const mobile = { 'e2e-mobile-1': 'skipped', 'e2e-mobile-2': 'skipped' };
  assert.equal(result(mobile), false);
  assert.equal(result(mobile, { e2eAll: 'false', e2eCritical: 'true' }), true);
  assert.equal(result({ ...mobile, e2e: 'skipped' }, { e2eAll: 'false', e2eCritical: 'true' }), false);
  for (const output of ['e2eAll', 'e2eCritical']) {
    for (const value of [undefined, 'unknown', '']) assert.equal(result({}, { [output]: value }), false);
  }
});

test('both Mobile receipts are checked by the fixed CI context only for full E2E', () => {
  const section = workflow.split('  final:\n')[1];
  assert.match(section, /name: CI\n/);
  assert.match(section, /Require full Mobile coverage from both shards\n\s+if: needs.scope.outputs.e2eAll == 'true'/);
  assert.match(section, /E2E_SHARD_ONE: .*needs\.e2e-mobile-1\.outputs\.receipt/);
  assert.match(section, /E2E_SHARD_TWO: .*needs\.e2e-mobile-2\.outputs\.receipt/);
  assert.match(section, /node scripts\/e2e\/mobile-shard-evidence\.mjs/);
  assert.doesNotMatch(section, /continue-on-error/);
  for (const shard of [1, 2]) {
    const caller = workflow.split('  e2e-mobile-' + shard + ':\n')[1].split('\n\n')[0];
    assert.match(caller, /needs: scope\n\s+if: needs.scope.outputs.e2eAll == 'true'/);
    assert.match(caller, /uses: \.\/\.github\/workflows\/ci-mobile-e2e\.yml/);
    assert.match(caller, new RegExp("shard: '" + shard + "'"));
    assert.doesNotMatch(caller, /secrets|continue-on-error/);
  }
});

test('Desktop sharding requires both independent Chromium jobs for full runs only', () => {
  for (const shard of [1, 2]) {
    const job = 'e2e-desktop-' + shard;
    assert.equal(result({ [job]: 'skipped' }), false);
    assert.equal(result({ [job]: 'skipped' }, { e2eAll: 'false', e2eCritical: 'true' }), true);
    const caller = workflow.split('  ' + job + ':\n')[1].split('\n\n')[0];
    assert.match(caller, /project: chromium/);
    assert.match(caller, new RegExp("shard: '" + shard + "'"));
    assert.doesNotMatch(caller, /secrets|continue-on-error/);
    assert.ok(workflow.includes('needs.' + job + '.outputs.receipt'));
  }
});
