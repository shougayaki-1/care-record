import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeCiEvidence } from './summarize-ci-evidence.mjs';

const head = 'a'.repeat(40);
const otherHead = 'b'.repeat(40);
const asTime = seconds => new Date(Date.UTC(2026, 11, 22, 0, 0, seconds)).toISOString();
const makeRun = (override = {}) => ({
  id: 101,
  repository: { full_name: 'shougayaki-1/care-record' },
  run_attempt: 1,
  head_sha: head,
  event: 'pull_request',
  path: '.github/workflows/ci.yml',
  status: 'completed',
  conclusion: 'success',
  created_at: asTime(0),
  ...override,
});
const makeJob = (id, name, created, started, finished, override = {}) => ({
  id,
  name,
  run_id: 101,
  run_attempt: 1,
  head_sha: head,
  status: 'completed',
  conclusion: 'success',
  created_at: created === null ? null : asTime(created),
  started_at: started === null ? null : asTime(started),
  completed_at: finished === null ? null : asTime(finished),
  ...override,
});
const page = (...jobs) => ({ total_count: jobs.length, jobs });
const makePr = (overrides = {}) => ({
  id: 4001, number: 54, created_at: asTime(-90), head: { sha: head },
  base: { repo: { full_name: 'shougayaki-1/care-record' } }, ...overrides,
});
const linkedPr = { id: 4001, number: 54, head: { sha: head } };

test('counts PR lead time separately from run time only for an exact PR association', () => {
  const run = makeRun({ pull_requests: [linkedPr] });
  const jobs = page(makeJob(1, 'CI', 1, 3, 7));
  const oldResult = summarizeCiEvidence(run, jobs, head);
  assert.equal(Object.hasOwn(oldResult, 'pullRequest'), false);
  const { pullRequest, ...rest } = summarizeCiEvidence(run, jobs, head, makePr({ title: 'omit private title' }));
  assert.deepEqual(rest, oldResult);
  assert.equal(rest.firstAttemptCreatedToFinalMs, 7_000);
  assert.deepEqual(pullRequest, { association: 'verified', number: 54, firstAttemptPrCreatedToFinalMs: 97_000 });
});

test('an unlinked historical PR run keeps its run-time evidence, never a guessed PR clock', () => {
  const jobs = page(makeJob(1, 'CI', 1, 3, 7));
  for (const pull_requests of [[], undefined]) {
    const result = summarizeCiEvidence(makeRun({ pull_requests }), jobs, head, makePr());
    assert.equal(result.firstAttemptCreatedToFinalMs, 7_000);
    assert.deepEqual(result.pullRequest, { association: 'missing', number: null, firstAttemptPrCreatedToFinalMs: null });
  }
});

test('rejects mismatched, ambiguous or impossible PR metadata even on a shared commit', () => {
  const jobs = page(makeJob(1, 'CI', 1, 3, 7));
  const run = makeRun({ pull_requests: [linkedPr] });
  for (const [badRun, badPr] of [
    [{ ...run, event: 'push' }, makePr()],
    [{ ...run, pull_requests: [{ ...linkedPr, number: 55 }] }, makePr()],
    [{ ...run, pull_requests: [{ ...linkedPr, id: 4002 }] }, makePr()],
    [{ ...run, pull_requests: [{ ...linkedPr, head: { sha: otherHead } }] }, makePr()],
    [{ ...run, pull_requests: [linkedPr, { ...linkedPr, number: 55 }] }, makePr()],
    [{ ...run, pull_requests: {} }, makePr()],
    [run, makePr({ head: { sha: otherHead } })],
    [run, makePr({ base: { repo: { full_name: 'other/repo' } } })],
    [run, makePr({ created_at: asTime(1) })],
    [run, makePr({ created_at: null })],
    [run, makePr({ created_at: 'not a timestamp' })],
    [run, null],
  ]) assert.throws(() => summarizeCiEvidence(badRun, jobs, head, badPr), /PR|pull_request/);
});

test('a retry, missing final job or skipped final never becomes a fast PR lead time', () => {
  const run = makeRun({ pull_requests: [linkedPr] });
  for (const [changed, jobs] of [
    [{ ...run, run_attempt: 2 }, page(makeJob(1, 'CI', 1, 3, 7, { run_attempt: 2 }))],
    [{ ...run, conclusion: 'cancelled' }, page(makeJob(1, 'Unit tests', 1, 3, 7))],
    [{ ...run, conclusion: 'skipped' }, page(makeJob(1, 'CI', 1, 3, 7, { conclusion: 'skipped' }))],
  ]) assert.equal(summarizeCiEvidence(changed, jobs, head, makePr()).pullRequest.firstAttemptPrCreatedToFinalMs, null);
});

test('reports overlapping job elapsed separately from workflow wall, and excludes skipped jobs', () => {
  const scope = makeJob(1, 'Select checks', 1, 3, 7);
  const build = makeJob(2, 'Build', 7, 12, 55);
  const unit = makeJob(3, 'Unit tests', 7, 16, 64);
  const skip = makeJob(4, 'DB upgrade', 1, 1, 15, { conclusion: 'skipped' });
  const gate = makeJob(5, 'CI', 64, 66, 69);
  const summary = summarizeCiEvidence(makeRun(), [
    { total_count: 5, jobs: [scope, build] },
    { total_count: 5, jobs: [unit, skip, gate] },
  ], head);
  assert.equal(summary.kind, 'required');
  assert.equal(summary.firstAttemptCreatedToFinalMs, 69_000);
  assert.equal(summary.observedJobWallMsSum, 98_000);
  assert.deepEqual(summary.jobCreatedToStart, { observed: 4, missing: 0, p50Ms: 2_000, p90Ms: 9_000, maxMs: 9_000 });
  assert.equal(summary.skippedJobs, 1);
  assert.equal(summary.jobs[3].elapsedMs, null);
  assert.deepEqual(summary.latestObservedFinishBeforeFinal, { id: 3, name: 'Unit tests', elapsedMs: 48_000 });
  assert.deepEqual(summary.finalJob, { id: 5, conclusion: 'success' });
});

test('a Draft advisory result is never labeled as the required workflow', () => {
  const run = makeRun({ path: '.github/workflows/draft-fast-check.yml' });
  const advisory = makeJob(1, 'Draft advisory (not required)', 0, 2, 20);
  const summary = summarizeCiEvidence(run, page(advisory), head);
  assert.equal(summary.kind, 'advisory');
  assert.equal(summary.firstAttemptCreatedToFinalMs, 20_000);
  assert.equal(summary.finalJob.conclusion, 'success');
});

test('retry wall is unavailable and no prior-attempt job can fill missing work', () => {
  const run = makeRun({ run_attempt: 2 });
  const gate = makeJob(1, 'CI', 300, 305, 320, { run_attempt: 2 });
  assert.equal(summarizeCiEvidence(run, page(gate), head).firstAttemptCreatedToFinalMs, null);
  assert.throws(() => summarizeCiEvidence(run, page(gate, makeJob(2, 'Typecheck', 5, 8, 20)), head), /different run, head or attempt/);
});

test('cancelled and failed jobs are retained and absent final job is not assigned a success', () => {
  const run = makeRun({ conclusion: 'cancelled' });
  const cancelled = makeJob(1, 'Unit', 1, null, 3, { conclusion: 'cancelled' });
  const failure = makeJob(2, 'Build', null, 2, 3, { conclusion: 'failure' });
  const summary = summarizeCiEvidence(run, page(cancelled, failure), head);
  assert.equal(summary.observedConclusion, 'cancelled');
  assert.equal(summary.finalJob, null);
  assert.equal(summary.firstAttemptCreatedToFinalMs, null);
  assert.equal(summary.observedJobWallMsSum, 1000);
  assert.equal(summary.missingJobWallSamples, 1);
  assert.equal(summary.jobCreatedToStart.missing, 2);
  assert.deepEqual(summary.jobs.map(job => job.conclusion), ['cancelled', 'failure']);
});

test('wrong head, run, workflow, pending and malformed timestamp evidence fail closed', () => {
  const job = makeJob(1, 'CI', 1, 3, 7);
  for (const [run, evidence, expected, error] of [
    [makeRun(), page(job), otherHead, /expected SHA/],
    [makeRun(), page({ ...job, run_id: 202 }), head, /different run/],
    [makeRun(), page({ ...job, head_sha: otherHead }), head, /different run/],
    [makeRun({ repository: { full_name: 'fork/care-record' } }), page(job), head, /not from/],
    [makeRun({ path: '.github/workflows/edge-contract.yml' }), page(job), head, /Not the required/],
    [makeRun({ status: 'in_progress', conclusion: null }), page(job), head, /not completed/],
    [makeRun(), page({ ...job, status: 'in_progress' }), head, /unfinished/],
    [makeRun(), page({ ...job, started_at: '2026-02-30T00:00:00Z' }), head, /invalid job started/],
    [makeRun(), page({ ...job, started_at: asTime(10) }), head, /inconsistent timestamps/],
    [makeRun(), page({ ...job, completed_at: null }), head, /lacks timing evidence/],
  ]) assert.throws(() => summarizeCiEvidence(run, evidence, expected), error);
});

test('partial and duplicated pages or ambiguous aggregators do not produce a summary', () => {
  const gate = makeJob(1, 'CI', 1, 3, 7);
  const run = makeRun();
  assert.throws(() => summarizeCiEvidence(run, { total_count: 3, jobs: [gate] }, head), /incomplete/);
  assert.throws(() => summarizeCiEvidence(run, page(gate, gate), head), /Duplicate/);
  assert.throws(() => summarizeCiEvidence(run, page(gate, { ...gate, id: 2 }), head), /Multiple final jobs/);
  assert.throws(() => summarizeCiEvidence(run, [page(gate), { total_count: 2, jobs: [] }], head), /inconsistent/);
});

test('CLI reads synthetic files only, prints JSON on success and no evidence on invalid input', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ci-evidence-synthetic-'));
  try {
    const program = fileURLToPath(new URL('./summarize-ci-evidence.mjs', import.meta.url));
    const runFile = join(scratch, 'run.json');
    const jobsFile = join(scratch, 'jobs.json');
    writeFileSync(runFile, JSON.stringify(makeRun()));
    writeFileSync(jobsFile, JSON.stringify(page(makeJob(1, 'CI', 1, 3, 7))));
    const ok = spawnSync(process.execPath, [program, head, runFile, jobsFile], { encoding: 'utf8' });
    assert.equal(ok.status, 0);
    assert.equal(JSON.parse(ok.stdout).firstAttemptCreatedToFinalMs, 7000);
    const prFile = join(scratch, 'pr.json');
    writeFileSync(runFile, JSON.stringify(makeRun({ pull_requests: [linkedPr] })));
    writeFileSync(prFile, JSON.stringify(makePr()));
    const withPr = spawnSync(process.execPath, [program, head, runFile, jobsFile, prFile], { encoding: 'utf8' });
    assert.equal(withPr.status, 0);
    assert.equal(JSON.parse(withPr.stdout).pullRequest.firstAttemptPrCreatedToFinalMs, 97_000);
    const badHead = spawnSync(process.execPath, [program, otherHead, runFile, jobsFile], { encoding: 'utf8' });
    assert.equal(badHead.status, 1);
    assert.equal(badHead.stdout, '');
    assert.match(badHead.stderr, /expected SHA/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('separates an observed scanner step from runner setup and final gate failure', () => {
  const step = (number, name, conclusion = 'failure') => ({ number, name, status: 'completed', conclusion });
  const scanner = makeJob(2, 'Secret scan', 7, 12, 55, { conclusion: 'failure', steps: [
    step(7, 'a synthetic post-run error with private diagnostic text'),
    step(1, 'Set up job', 'success'),
    step(4, 'Run gitleaks/gitleaks-action@v2'),
  ] });
  const runner = makeJob(3, 'Build', 7, 12, 48, { conclusion: 'failure', steps: [
    step(1, 'Set up job'),
    step(2, 'Build', 'skipped'),
  ] });
  const missing = makeJob(4, 'Lint', 7, null, null, { conclusion: 'startup_failure' });
  const gate = makeJob(5, 'CI', 55, 57, 62, { conclusion: 'failure', steps: [step(2, 'Require selected CI checks')] });
  const result = summarizeCiEvidence(makeRun({ conclusion: 'failure' }), page(scanner, runner, missing, gate), head);

  assert.deepEqual(result.earliestObservedFailedCompletionJobIds, [3]);
  assert.deepEqual(result.failedBeforeFinal, [3, 2]);
  assert.deepEqual(result.jobs.map(job => job.stepFailure), [
    { state: 'observed', firstFailedStep: { number: 4, conclusion: 'failure', boundary: 'secret_scan_step' } },
    { state: 'observed', firstFailedStep: { number: 1, conclusion: 'failure', boundary: 'runner_setup_step' } },
    { state: 'unavailable', firstFailedStep: null },
    { state: 'observed', firstFailedStep: { number: 2, conclusion: 'failure', boundary: 'other_step' } },
  ]);
  assert.deepEqual(result.finalJob, { id: 5, conclusion: 'failure' });
  assert.doesNotMatch(JSON.stringify(result), /gitleaks|selected CI checks|private diagnostic text/);
});

test('missing, ambiguous or unfinished step evidence cannot locate a failure boundary', () => {
  const extra = { number: 1, name: 'Set up job', status: 'in_progress', conclusion: null };
  const makeFailed = (id, steps) => makeJob(id, `job-${id}`, 2, 3, 10, { conclusion: 'failure', steps });
  const result = summarizeCiEvidence(makeRun({ conclusion: 'failure' }), page(
    makeFailed(1, [extra]),
    makeFailed(2, [{ ...extra, status: 'completed', conclusion: 'failure' }, extra]),
    makeFailed(3, null),
  ), head);
  assert.deepEqual(result.earliestObservedFailedCompletionJobIds, [1, 2, 3]);
  assert.equal(result.failedBeforeFinal, null);
  assert.deepEqual(result.jobs.map(job => job.stepFailure.state), ['none_observed', 'unavailable', 'unavailable']);
});

test('a zero-job stopped run is accounted for outside the per-job sample', () => {
  assert.throws(
    () => summarizeCiEvidence(makeRun({ conclusion: 'cancelled' }), { total_count: 0, jobs: [] }, head),
    /Missing or unsupported job count/,
  );
});

test('identical timestamps do not imply causal ordering relative to the final gate', () => {
  const failed = makeJob(1, 'Check', 1, 3, 8, { conclusion: 'failure' });
  const gate = makeJob(2, 'CI', 1, 6, 8, { conclusion: 'failure' });
  const result = summarizeCiEvidence(makeRun({ conclusion: 'failure' }), page(failed, gate), head);
  assert.deepEqual(result.failedBeforeFinal, [1]);
  assert.deepEqual(result.earliestObservedFailedCompletionJobIds, [1]);
});

test('attendance recalculation failure classification and unknown job names expose no untrusted labels', () => {
  const job=makeJob(1,'Empty database migrations and pgTAP',1,3,8,{conclusion:'failure',steps:[
    {number:1,name:'Set up job',status:'completed',conclusion:'success'},
    {number:2,name:'Verify attendance access and recalculation with native sessions',status:'completed',conclusion:'failure'},
  ]});
  const other=makeJob(2,'unexpected private user label',1,3,8);
  const summary=summarizeCiEvidence(makeRun({conclusion:'failure'}),page(job,other),head);
  assert.equal(summary.jobs[0].stepFailure.firstFailedStep.boundary,'attendance_recalculation_step');
  assert.equal(summary.jobs[1].name,'other_job');
  assert.doesNotMatch(JSON.stringify(summary),/unexpected private user label|Verify attendance access/);
});

test('terminal chronology validates every known non-skipped timestamp', () => {
  const job=makeJob(1,'CI',1,3,7);
  const lateRun=makeRun({created_at:asTime(2)});
  assert.throws(()=>summarizeCiEvidence(lateRun,page(job),head),/inconsistent timestamps/);
  assert.throws(()=>summarizeCiEvidence(makeRun({created_at:asTime(4)}),page({...job,created_at:null}),head),/inconsistent timestamps/);
  const failed=makeJob(2,'CI',9,null,8,{conclusion:'failure'});
  assert.throws(()=>summarizeCiEvidence(makeRun({conclusion:'failure'}),page(failed),head),/inconsistent timestamps/);
});
test('a successful run requires its terminal success and no failed or cancelled job', () => {
  const gate=makeJob(1,'CI',1,3,8);
  const failed=makeJob(2,'Unit tests',1,3,7,{conclusion:'failure'});
  assert.throws(()=>summarizeCiEvidence(makeRun(),page({...gate,conclusion:'failure'}),head),/contradicts terminal/);
  assert.throws(()=>summarizeCiEvidence(makeRun(),page(gate,failed),head),/contradicts terminal/);
  assert.throws(()=>summarizeCiEvidence(makeRun(),page(failed),head),/contradicts terminal/);
  const advisory=makeRun({path:'.github/workflows/draft-fast-check.yml'});
  const advisoryGate={...gate,name:'Draft advisory (not required)',conclusion:'cancelled'};
  assert.throws(()=>summarizeCiEvidence(advisory,page(advisoryGate),head),/contradicts terminal/);
});
