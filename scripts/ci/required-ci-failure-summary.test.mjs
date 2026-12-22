import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const final = workflow.split('\n  final:\n')[1];

function summaryStep() {
  const step = final.match(/\n      - name: Summarize rejected required checks\n([\s\S]*?)(?=\n      - |$)/)?.[1];
  assert.ok(step, 'required CI must give a summary on rejection');
  return step;
}

function runSummary(t, results, target = 'present') {
  const temporary = mkdtempSync(join(tmpdir(), 'care-ci-summary-'));
  t.after(() => rmSync(temporary, { recursive: true, force: true }));
  const summary = join(temporary, 'run summary.md');
  writeFileSync(summary, 'Previous summary\n');
  const step = summaryStep();
  const script = step.split('        run: |\n')[1].split('\n').map(line => line.slice(10)).join('\n');
  const env = { PATH: process.env.PATH, CHECK_RESULTS: results };
  if (target !== 'missing') env.GITHUB_STEP_SUMMARY = target === 'present' ? summary : temporary;
  const run = spawnSync('bash', ['-e', '-c', script], { env, encoding: 'utf8' });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, '');
  return readFileSync(summary, 'utf8');
}

test('only an already-failed aggregate gate gets the advisory summary; use result status only for every dependency', () => {
  const step = summaryStep();
  assert.match(final, /- name: Require the selected checks to pass\n        id: require_selected_checks\n/);
  assert.match(step, /if: \$\{\{ failure\(\) && steps\.require_selected_checks\.outcome == 'failure' \}\}/);
  const needs = final.match(/\n    needs: \[([^\]]+)\]/)[1].split(', ');
  const env = step.split('          CHECK_RESULTS: |\n')[1].split('        run: |\n')[0];
  const resultRefs = [...env.matchAll(/^            ([a-z][a-z0-9-]*)=\$\{\{ needs\.([a-z][a-z0-9-]*)\.result \}\}$/gm)];
  assert.deepEqual(resultRefs.map(([, label, ref]) => [label, ref]), needs.map(n => [n, n]));
  assert.equal(env.trimEnd().split('\n').length, needs.length);
  const caseJobs = step.match(/\n                  ([a-z0-9|\-]+)\) ;;/)[1].split('|');
  assert.deepEqual(caseJobs, needs);
});

test('actual run summary distinguishes failed and cancelled dependencies without printing arbitrary status text', t => {
  const summary = runSummary(t, 'scope=failure\nunit=success\ne2e=cancelled\ndatabase=skipped\nbuild=synthetic-private\nsynthetic-key=failure\n<bad-key>=failure\n');
  assert.match(summary, /^Previous summary\n### Required checks did not pass\n/);
  assert.match(summary, /- `scope`: `failure`/);
  assert.match(summary, /- `e2e`: `cancelled`/);
  assert.doesNotMatch(summary, /unit|database|synthetic-private|synthetic-key|bad-key/);
});

test('the summary does not guess a failure reason when no dependency reports failure', t => {
  const summary = runSummary(t, 'scope=success\ndatabase=skipped\n');
  assert.match(summary, /No prerequisite reported failure or cancellation/);
});

test('an absent or unusable summary file cannot add a failure', t => {
  for (const target of ['missing', 'unwritable']) {
    assert.equal(runSummary(t, 'scope=failure\n', target), 'Previous summary\n');
  }
});
