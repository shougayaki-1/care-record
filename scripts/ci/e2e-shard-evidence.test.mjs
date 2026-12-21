import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareE2EShardReports } from '../testing/e2e-shard-evidence.mjs';

const attempt = status => ({ status });
const passed = id => ({ id, status: 'expected', expectedStatus: 'passed', results: [attempt('passed')] });
const skipped = id => ({ id, status: 'skipped', expectedStatus: 'skipped', results: [attempt('skipped')] });
const flaky = id => ({ ...passed(id), status: 'flaky', results: [attempt('failed'), attempt('passed')] });
const mobile = 'mobile-chrome';

function report(cases, current = null, duration = 1500, overrides = {}) {
  const { total = 2, project = mobile, workers = 1, version = '1.61.1', retries = 1 } = overrides;
  const stats = { duration, expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  const specs = cases.map(({ id, ...testResult }) => {
    stats[testResult.status]++;
    return { id, tests: [{ projectName: project, ...testResult }] };
  });
  return {
    config: {
      version, workers, projects: [{ name: project, repeatEach: 1, retries }],
      shard: current === null ? null : { current, total },
    },
    suites: [{ specs: [], suites: [{ specs }] }],
    errors: [], stats,
  };
}

const baselineCases = [passed('case-a'), passed('case-b'), skipped('case-c')];
const baseline = () => report(baselineCases);
const first = () => report([passed('case-a'), skipped('case-c')], 1, 910);
const second = () => report([passed('case-b')], 2, 860);

test('combines all identities and orders only Playwright durations by shard index', () => {
  assert.deepEqual(compareE2EShardReports(baseline(), [second(), first()]), {
    project: mobile, cases: 3, skipped: 1, baselineFlaky: 0, candidateFlaky: 0,
    playwrightOnly: { baselineDurationMs: 1500, shardDurationsMs: [910, 860],
      longestShardMs: 910, sumOfShardsMs: 1770 },
  });
});

test('accepts a complete three-shard run without depending on input order', () => {
  const shards = baselineCases.map((entry, i) => report([entry], i + 1, 700, { total: 3 }));
  assert.deepEqual(compareE2EShardReports(baseline(), shards.reverse()).playwrightOnly.shardDurationsMs,
    [700, 700, 700]);
});

test('rejects missing, repeated, unsharded, and out-of-range shard declarations', () => {
  assert.throws(() => compareE2EShardReports(baseline(), [first()]), /provide-two-to-eight-shards/);
  assert.throws(() => compareE2EShardReports(baseline(), [first(), first()]), /missing-duplicate-or-invalid-shard/);
  for (const current of [null, 0, 3, 2.5]) {
    assert.throws(() => compareE2EShardReports(baseline(), [first(), report([passed('case-b')], current)]),
      /missing-duplicate-or-invalid-shard/);
  }
  assert.throws(() => compareE2EShardReports(baseline(), [first(), report([passed('case-b')], 2, 1400, { total: 3 })]),
    /missing-duplicate-or-invalid-shard/);
});

test('rejects an incomplete test inventory and different IDs even with equal totals', () => {
  assert.throws(() => compareE2EShardReports(baseline(), [
    report([passed('case-a')], 1), second(),
  ]), /case-set-differs/);
  assert.throws(() => compareE2EShardReports(baseline(), [
    first(), report([passed('new-case')], 2),
  ]), /case-set-differs/);
});

test('rejects duplicate case IDs within or between shards', () => {
  assert.throws(() => compareE2EShardReports(baseline(), [
    report([passed('case-a'), passed('case-a'), skipped('case-c')], 1), second(),
  ]), /duplicate-case/);
  assert.throws(() => compareE2EShardReports(baseline(), [
    first(), report([passed('case-b'), passed('case-a')], 2),
  ]), /duplicate-case-across-shards/);
});

test('rejects skip swaps even when the overall skipped count does not change', () => {
  assert.throws(() => compareE2EShardReports(baseline(), [
    report([skipped('case-a'), passed('case-c')], 1), second(),
  ]), /expected-status-or-skip-changed/);
});

test('rejects switching to an expected failure, despite the attempt completing', () => {
  const expectedFailure = { ...passed('case-b'), expectedStatus: 'failed', results: [attempt('failed')] };
  assert.throws(() => compareE2EShardReports(baseline(), [first(), report([expectedFailure], 2)]),
    /expected-status-or-skip-changed/);
});

test('rejects new flakes or retry attempts, but accepts an existing flake improving', () => {
  assert.throws(() => compareE2EShardReports(baseline(), [first(), report([flaky('case-b')], 2)]),
    /new-flake-or-retry/);
  assert.throws(() => compareE2EShardReports(baseline(), [
    first(), report([{ ...passed('case-b'), results: [attempt('passed'), attempt('passed')] }], 2),
  ]), /new-flake-or-retry/);
  const recovered = compareE2EShardReports(report([baselineCases[0], flaky('case-b'), baselineCases[2]]), [first(), second()]);
  assert.equal(recovered.baselineFlaky, 1);
  assert.equal(recovered.candidateFlaky, 0);
});

test('rejects cancelled cases, unexpected failures, empty reports, and false totals', () => {
  for (const results of [[], [attempt('interrupted')]]) {
    assert.throws(() => compareE2EShardReports(baseline(), [
      first(), report([{ ...passed('case-b'), results }], 2),
    ]), /failed-or-incomplete-case/);
  }
  const failed = { ...passed('case-b'), status: 'unexpected', results: [attempt('failed')] };
  assert.throws(() => compareE2EShardReports(baseline(), [first(), report([failed], 2)]),
    /invalid-or-failed-report-stats/);
  assert.throws(() => compareE2EShardReports(baseline(), [first(), report([], 2)]),
    /empty-report-or-case-count-mismatch/);
  const wrongStats = second();
  wrongStats.stats.expected++;
  assert.throws(() => compareE2EShardReports(baseline(), [first(), wrongStats]),
    /empty-report-or-case-count-mismatch/);
});

test('rejects different project, Playwright version, retries, or worker count', () => {
  for (const overrides of [
    { project: 'chromium' }, { version: '1.60.0' }, { retries: 0 }, { workers: 2 },
  ]) {
    assert.throws(() => compareE2EShardReports(baseline(), [
      first(), report([passed('case-b')], 2, 800, overrides),
    ]), /incomparable-run-configuration/);
  }
});

test('requires a successful unsharded baseline with actual executed tests', () => {
  assert.throws(() => compareE2EShardReports(report(baselineCases, 1), [first(), second()]),
    /baseline-must-be-unsharded-and-run-tests/);
  assert.throws(() => compareE2EShardReports(report([skipped('case-a')]), [first(), second()]),
    /baseline-must-be-unsharded-and-run-tests/);
  assert.throws(() => compareE2EShardReports({ ...baseline(), errors: [{ message: 'fixture marker' }] }, [first(), second()]),
    /missing-or-failed-report/);
});

test('CLI reads local reports and keeps untrusted report contents and paths out of output', t => {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-e2e-shards-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const other = second();
  other.suites[0].suites[0].specs[0].title = 'fixture-title-not-in-stdout';
  const paths = [baseline(), first(), other].map((value, index) => {
    const path = join(dir, 'report-' + index + '.json');
    writeFileSync(path, JSON.stringify(value));
    return path;
  });
  const cli = fileURLToPath(new URL('../testing/e2e-shard-evidence.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [cli, ...paths], { encoding: 'utf8' });
  const valid = run();
  assert.equal(valid.status, 0);
  assert.equal(JSON.parse(valid.stdout).cases, 3);
  assert.doesNotMatch(valid.stdout, /fixture-title-not-in-stdout/);
  writeFileSync(paths[2], 'invalid fixture value not in stderr');
  const invalid = run();
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
  assert.equal(invalid.stderr, 'E2E shard evidence rejected: invalid-local-report-file\n');
});

test('a symlinked absolute CLI invocation must not silently accept missing evidence',
  { skip: process.platform === 'win32' ? 'Windows may require symlink privileges' : false }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'synthetic-shard-cli-link-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const linkedCli = join(dir, 'compare-evidence.mjs');
    symlinkSync(fileURLToPath(new URL('../testing/e2e-shard-evidence.mjs', import.meta.url)), linkedCli);
    const result = spawnSync(process.execPath, [linkedCli], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'E2E shard evidence rejected: provide-baseline-and-two-to-eight-shards\n');
  });
