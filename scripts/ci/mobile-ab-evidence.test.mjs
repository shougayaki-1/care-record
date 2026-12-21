import assert from 'node:assert/strict';
import test from 'node:test';

import { compactMobileReport, summarizeMobilePilot } from '../testing/mobile-ab-evidence.mjs';

function rawReport() {
  return {
    config: { version: '1.61.1', workers: 1, extra: 'unsafe-value', shard: { current: 1, total: 2 },
      projects: [{ name: 'mobile-chrome', repeatEach: 1, retries: 1, ignored: 'unsafe-value' }] },
    stats: { duration: 500, expected: 1, skipped: 0, flaky: 0, unexpected: 0 },
    errors: [],
    suites: [{ paths: 'unsafe-value', specs: [{
      id: '0'.repeat(20) + '-' + '1'.repeat(20), title: 'unsafe-value',
      tests: [{
        projectName: 'mobile-chrome', status: 'expected', expectedStatus: 'passed',
        results: [{ status: 'passed', stdout: ['unsafe-value'], attachments: ['unsafe-value'] }],
      }],
    }] }],
  };
}

const safeEnv = {
  GITHUB_SHA: 'a'.repeat(40), RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64',
  ImageOS: 'ubuntu24', ImageVersion: '20261220.1.0', NOT_FOR_EVIDENCE: 'unsafe-value',
};
const phases = [
  '[e2e:database-start] 71.0s', '[e2e:production-build] 77.4s', '[e2e:playwright] 101.2s',
  '[e2e:database-stop] 9.0s', '[e2e:mobile-pilot-report:success] /isolated/fixture.json',
];

test('emits report-compatible identities and phases without titles, log messages, secrets, or paths', () => {
  const evidence = summarizeMobilePilot([...phases, 'unsafe-value'].join('\n'), '1/2', 0, safeEnv,
    () => rawReport());
  assert.equal(evidence.status, 'completed');
  assert.equal(evidence.report.suites[0].specs.length, 1);
  assert.equal(evidence.phasesSeconds.playwright, 101.2);
  assert.deepEqual(evidence.report.config.shard, { current: 1, total: 2 });
  assert.doesNotMatch(JSON.stringify(evidence), /(unsafe-value|isolated\/fixture)/);
});

test('requires bounded Playwright IDs, accurate counts, and the declared shard', () => {
  assert.throws(() => compactMobileReport(rawReport(), 'baseline'));
  const invalid = rawReport();
  invalid.suites[0].specs[0].id = 'marker-not-an-id';
  assert.throws(() => compactMobileReport(invalid, '1/2'), /invalid-or-unbounded/);
  const mismatch = rawReport();
  mismatch.stats.expected++;
  assert.throws(() => compactMobileReport(mismatch, '1/2'), /invalid-or-unbounded/);
});

test('fails a partial success; on actual runner failure allows status only', () => {
  assert.throws(() => summarizeMobilePilot(phases.slice(1).join('\n'), '1/2', 0, safeEnv, () => rawReport()));
  const failed = summarizeMobilePilot('unsafe-value\n[e2e:database-start] 55.0s\n', '1/2', 1, safeEnv,
    () => assert.fail('no report on runner setup failure'));
  assert.equal(failed.status, 'runner-failed');
  assert.equal(failed.report, null);
  assert.deepEqual(failed.phasesSeconds, { 'database-start': 55 });
  const contradictory = rawReport();
  contradictory.errors.push({ message: 'unsafe-value' });
  assert.throws(() => summarizeMobilePilot(phases.join('\n'), '1/2', 0, safeEnv, () => contradictory));
});
