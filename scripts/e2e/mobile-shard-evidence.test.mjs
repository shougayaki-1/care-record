import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createMobileReceipt, verifyMobileCoverage } from './mobile-shard-evidence.mjs';

const env = { GITHUB_SHA: '0'.repeat(40), GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '1' };
const [a, b, c, d] = [...'abcd'].map(value => value.repeat(20) + '-' + value.repeat(20));
const listed = (id, expected = 'passed') => [id, expected, 'skipped', []];
const passed = id => [id, 'passed', 'expected', ['passed']];
const skipped = id => [id, 'skipped', 'skipped', ['skipped']];
const flaky = id => [id, 'passed', 'flaky', ['failed', 'passed']];

function report(shard, cases) {
  const stats = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  const specs = cases.map(([id, expectedStatus, status, results]) => {
    stats[status]++;
    return { id, tests: [{ projectName: 'mobile-chrome', expectedStatus, status,
      results: results.map(result => ({ status: result })) }] };
  });
  return {
    config: {
      version: '1.61.1', workers: 1, projects: [{ name: 'mobile-chrome', repeatEach: 1, retries: 1 }],
      shard: shard === null ? null : { current: shard, total: 2 },
    },
    errors: [],
    suites: [{ specs: [], suites: [{ specs }] }],
    stats,
  };
}

const inventory = report(null, [listed(a), listed(b), listed(c, 'skipped')]);
const makeReceipt = (shard, cases, listing = inventory, run = env) =>
  createMobileReceipt(listing, report(shard, cases), shard, run);
const pair = () => [makeReceipt(1, [passed(a), skipped(c)]), makeReceipt(2, [passed(b)])];
const verify = (left, right, identity = env) => verifyMobileCoverage(JSON.stringify(left), JSON.stringify(right), identity);

test('two nonempty shards cover each unfiltered Mobile case and the existing skip exactly once', () => {
  assert.deepEqual(verify(...pair()), { cases: 3, passed: 2, skipped: 1, flaky: 0 });
  assert.deepEqual(verify(makeReceipt(1, [flaky(a), skipped(c)]), makeReceipt(2, [passed(b)])),
    { cases: 3, passed: 1, skipped: 1, flaky: 1 });
});

test('the comparator rejects missing, unreadable, wrong-shard or duplicate shard outputs', () => {
  const [left, right] = pair();
  assert.throws(() => verifyMobileCoverage('', JSON.stringify(right), env), /missing/);
  assert.throws(() => verifyMobileCoverage('not JSON', JSON.stringify(right), env), /invalid Mobile receipt/);
  assert.throws(() => verify(left, left), /unexpected shard/);
  assert.throws(() => verify(right, left), /unexpected shard/);
  assert.throws(() => verifyMobileCoverage('x'.repeat(48 * 1024 + 1), JSON.stringify(right), env), /oversized/);
});

test('the comparator requires the exact current SHA, workflow run, and attempt on both outputs', () => {
  const [left, right] = pair();
  for (const [key, wrong] of [['sha', '1'.repeat(40)], ['runId', '1235'], ['attempt', '2']]) {
    assert.throws(() => verify(left, { ...right, [key]: wrong }), /commit, run, or attempt/, key);
  }
  assert.throws(() => verify(left, right, { ...env, GITHUB_RUN_ATTEMPT: '2' }), /commit, run, or attempt/);
  assert.throws(() => verify(left, right, { ...env, GITHUB_SHA: '' }), /run identity/);
  assert.throws(() => verify(left, { ...right, plaintext: 'do not carry diagnostics' }), /receipt schema/);
});

test('the comparator rejects different inventories, a missing case, duplicates and altered skips', () => {
  const [left, right] = pair();
  assert.throws(() => verify(left, { ...right, playwright: '1.62.0' }), /disagree/);
  assert.throws(() => verify(left, { ...right, inventory: [[a, 'passed'], [b, 'passed'], [d, 'skipped']] }), /disagree/);
  assert.throws(() => verify(left, { ...right, inventory: [[a, 'passed'], [b, 'passed'], [c, 'passed']] }), /disagree/);
  assert.throws(() => verify({ ...left, executed: [[a, 'passed']] }, right), /missing Mobile cases/);
  assert.throws(() => verify(left, { ...right, executed: [[a, 'passed'], [b, 'passed']] }), /both shards/);
  assert.throws(() => verify(left, { ...right, executed: [[b, 'passed'], [b, 'passed']] }), /duplicate case/);
  assert.throws(() => verify(left, { ...right, executed: [[b, 'skipped']] }), /changed skip/);
  assert.throws(() => verify(left, { ...right, executed: [[d, 'passed']] }), /unexpected Mobile case/);
});

test('receipt generation rejects an empty, wrong-project or errored run, and a narrowed inventory', () => {
  assert.throws(() => makeReceipt(2, []), /empty Mobile report/);
  assert.throws(() => makeReceipt(2, [passed(d)]), /differs from unsharded discovery/);
  assert.throws(() => makeReceipt(2, [passed(b)], report(null, [listed(a)])), /differs from unsharded discovery/);
  const wrongProject = report(2, [passed(b)]);
  wrongProject.suites[0].suites[0].specs[0].tests[0].projectName = 'chromium';
  assert.throws(() => createMobileReceipt(inventory, wrongProject, 2, env), /case project/);
  const errored = report(2, [passed(b)]);
  errored.errors.push({ message: 'raw report content not to publish' });
  assert.throws(() => createMobileReceipt(inventory, errored, 2, env), /unexpected runner error/);
  for (const [name, value] of [['shard', { current: 1, total: 3 }], ['workers', 2], ['version', 'non-version']]) {
    const bad = report(2, [passed(b)]);
    bad.config[name] = value;
    assert.throws(() => createMobileReceipt(inventory, bad, 2, env), /report configuration/);
  }
  const wrongCount = report(2, [passed(b)]);
  wrongCount.stats.expected = 2;
  assert.throws(() => createMobileReceipt(inventory, wrongCount, 2, env), /count mismatch/);
});

test('failure, cancellation, unexecuted tests, and runtime-only skips cannot become passes', () => {
  for (const status of ['failed', 'timedOut', 'interrupted']) {
    assert.throws(() => makeReceipt(2, [[b, 'passed', 'unexpected', [status]]]), /did not pass/);
  }
  assert.throws(() => makeReceipt(2, [[b, 'passed', 'expected', []]]), /did not pass/);
  assert.throws(() => makeReceipt(2, [skipped(b)]), /skip differs/);
  assert.throws(() => makeReceipt(2, [passed(c)]), /skip differs/);
  assert.throws(() => makeReceipt(2, [[b, 'passed', 'flaky', ['interrupted', 'passed']]]), /retry result/);
  assert.throws(() => makeReceipt(2, [passed(b), passed(b)]), /duplicate Mobile case/);
});

test('the exact final CI command returns success only with both current receipts', () => {
  const path = realpathSync(fileURLToPath(new URL('./mobile-shard-evidence.mjs', import.meta.url)));
  const [left, right] = pair();
  const run = (one, two) => spawnSync(process.execPath, [path], {
    encoding: 'utf8', env: { ...env, MOBILE_SHARD_ONE: one, MOBILE_SHARD_TWO: two },
  });
  const good = run(JSON.stringify(left), JSON.stringify(right));
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /coverage verified: 3 cases/);
  const bad = run('raw hidden malformed input', JSON.stringify(right));
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Mobile E2E coverage rejected/);
  assert.doesNotMatch(bad.stderr, /hidden malformed input/);
});

test('Desktop gate rejects Mobile evidence even from the same run', () => {
  const path = fileURLToPath(new URL('./mobile-shard-evidence.mjs', import.meta.url));
  const [left, right] = pair();
  const check = () => spawnSync(process.execPath, [path], {
    env: { ...env, SHARD_PROJECT: 'chromium',
      MOBILE_SHARD_ONE: JSON.stringify(left), MOBILE_SHARD_TWO: JSON.stringify(right) },
  }).status;
  assert.equal(check(), 1);
  left.schema = 2;
  assert.equal(check(), 1);
  right.schema = 2;
  assert.equal(check(), 0);
});
