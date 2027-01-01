#!/usr/bin/env node
import { constants, openSync, closeSync, fstatSync, readSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const shaPattern = /^[a-f0-9]{40}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const workflows = new Map([
  ['.github/workflows/ci.yml', { kind: 'required', finalJob: 'CI' }],
  ['.github/workflows/draft-fast-check.yml', { kind: 'advisory', finalJob: 'Draft advisory (not required)' }],
]);
const conclusions = new Set([
  'action_required', 'cancelled', 'failure', 'neutral', 'skipped', 'stale',
  'startup_failure', 'success', 'timed_out',
]);
const failed = new Set(['action_required', 'failure', 'startup_failure', 'timed_out']);
const knownJobs = new Set([
  'Select checks', 'Lint and security', 'Typecheck', 'Unit tests', 'Production build',
  'Empty database migrations and pgTAP', 'Existing database migration upgrade',
  'Browser contracts and Storybook', 'Local Supabase E2E (${{ matrix.project }})',
  'Local Supabase E2E (chromium)', 'Desktop full E2E 1/2 / Local Supabase and chromium',
  'Desktop full E2E 2/2 / Local Supabase and chromium',
  'Mobile full E2E 1/2 / Local Supabase and mobile-chrome',
  'Mobile full E2E 2/2 / Local Supabase and mobile-chrome',
  'Dependency audit and SBOM', 'Secret scan', 'CI', 'Draft advisory (not required)',
]);
const jobLabel = name => knownJobs.has(name) ? name : 'other_job';

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

function id(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function time(value, field) {
  if (value === undefined || value === null) return null;
  requireEvidence(typeof value === 'string' && timestampPattern.test(value), `Missing or invalid ${field} timestamp.`);
  const milliseconds = Date.parse(value);
  const canonical = Number.isFinite(milliseconds)
    ? new Date(milliseconds).toISOString().replace(/\.000Z$/, 'Z')
    : '';
  const normalized = value.replace(/\.(\d+)Z$/, (_, digits) =>
    /^0+$/.test(digits) ? 'Z' : `.${digits.padEnd(3, '0')}Z`);
  requireEvidence(canonical === normalized, `Missing or invalid ${field} timestamp.`);
  return milliseconds;
}

function nearestRank(values, percentile) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.ceil(percentile * sorted.length) - 1];
}

function metric(values, sampleSize) {
  const available = values.filter(value => value !== null);
  return {
    observed: available.length,
    missing: sampleSize - available.length,
    p50Ms: nearestRank(available, 0.5),
    p90Ms: nearestRank(available, 0.9),
    maxMs: available.length ? Math.max(...available) : null,
  };
}

function failedStepMetadata(job, workflow) {
  if (!failed.has(job.conclusion)) return null;
  const unavailable = { state: 'unavailable', firstFailedStep: null };
  if (!Array.isArray(job.steps)) return unavailable;

  const stepNumbers = new Set();
  let first = null;
  for (const step of job.steps) {
    if (!step || !id(step.number) || stepNumbers.has(step.number)
      || typeof step.name !== 'string' || typeof step.status !== 'string'
      || (step.conclusion != null && !conclusions.has(step.conclusion))) return unavailable;
    stepNumbers.add(step.number);
    if (step.status === 'completed' && failed.has(step.conclusion)
      && (!first || step.number < first.number)) first = step;
  }
  if (!first) return { state: 'none_observed', firstFailedStep: null };

  let boundary = 'other_step';
  if (first.name === 'Set up job') boundary = 'runner_setup_step';
  if (workflow.kind === 'required' && job.name === 'Secret scan'
    && first.name === 'Run gitleaks/gitleaks-action@v2') boundary = 'secret_scan_step';
  if (workflow.kind === 'required' && job.name === 'Empty database migrations and pgTAP') {
    if (first.name === 'Verify attendance access and recalculation with native sessions') boundary = 'attendance_recalculation_step';
    if (first.name === 'Verify synthetic HTTP session and assignment boundaries') boundary = 'http_authorization_step';
    if (first.name === 'Run database security tests') boundary = 'database_security_step';
    if (first.name === 'Lint database functions and schema') boundary = 'database_lint_step';
  }
  // No raw step names, error bodies, or speculative cause labels leave the summary.
  return {
    state: 'observed',
    firstFailedStep: { number: first.number, conclusion: first.conclusion, boundary },
  };
}

// A head SHA alone cannot distinguish two PRs from the same branch.
// Never attribute elapsed time from an unrelated (or unlinked) pull request.
function prElapsed(run, pr, expectedHead, runCreated, final) {
  requireEvidence(run.event === 'pull_request', 'PR timing requires a pull_request run.');
  requireEvidence(id(pr?.id) && id(pr.number)
    && pr.base?.repo?.full_name === run.repository.full_name && pr.head?.sha === expectedHead,
  'PR repository, ID, number or head does not match the run.');
  const opened = time(pr.created_at, 'PR created');
  requireEvidence(opened !== null && opened <= runCreated, 'PR creation must not be after the run or missing.');
  if (run.pull_requests === undefined
    || (Array.isArray(run.pull_requests) && run.pull_requests.length === 0)) {
    return { association: 'missing', number: null, firstAttemptPrCreatedToFinalMs: null };
  }
  requireEvidence(Array.isArray(run.pull_requests) && run.pull_requests.length === 1,
    'Run PR association is ambiguous or malformed.');
  const linked = run.pull_requests[0];
  requireEvidence(linked?.id === pr.id && linked.number === pr.number && linked.head?.sha === expectedHead,
    'Run PR association does not match the supplied PR.');
  return {
    association: 'verified', number: pr.number,
    firstAttemptPrCreatedToFinalMs: run.run_attempt === 1 && final?.finish != null ? final.finish - opened : null,
  };
}

export function summarizeCiEvidence(run, rawPages, expectedHead, pr) {
  requireEvidence(typeof expectedHead === 'string' && shaPattern.test(expectedHead), 'Provide the exact expected 40-character head SHA.');
  requireEvidence(run && id(run.id) && id(run.run_attempt), 'Run ID or attempt is missing or invalid.');
  requireEvidence(run.head_sha === expectedHead, 'Run head does not match expected SHA.');
  requireEvidence(run.repository?.full_name === 'shougayaki-1/care-record', 'Run is not from the Care Record repository.');
  const workflow = workflows.get(run.path);
  requireEvidence(workflow, 'Not the required or advisory Care Record workflow.');
  requireEvidence(['pull_request', 'push', 'schedule', 'workflow_dispatch'].includes(run.event), 'Unsupported run event.');
  requireEvidence(run.status === 'completed' && conclusions.has(run.conclusion), 'Run is not completed or has an unknown conclusion.');
  const runCreated = time(run.created_at, 'run created');
  requireEvidence(runCreated !== null, 'Missing run created timestamp.');

  const pages = Array.isArray(rawPages) ? rawPages : [rawPages];
  const count = pages[0]?.total_count;
  requireEvidence(id(count) && count <= 1000, 'Missing or unsupported job count.');
  requireEvidence(pages.every(page => page?.total_count === count && Array.isArray(page.jobs)), 'Job pages are inconsistent.');
  const rawJobs = pages.flatMap(page => page.jobs);
  requireEvidence(rawJobs.length === count, 'Job evidence is incomplete: fetch all pages of this attempt.');
  const jobIds = new Set();
  const jobs = rawJobs.map(job => {
    requireEvidence(job && id(job.id) && !jobIds.has(job.id), 'Duplicate or invalid job ID.');
    jobIds.add(job.id);
    requireEvidence(job.run_id === run.id && job.run_attempt === run.run_attempt && job.head_sha === expectedHead, 'Job belongs to a different run, head or attempt.');
    requireEvidence(job.status === 'completed' && conclusions.has(job.conclusion), 'Run contains unfinished or unknown job evidence.');
    requireEvidence(typeof job.name === 'string' && job.name.trim().length > 0 && job.name.length <= 300 && !/[\u0000-\u001f\u007f]/u.test(job.name), 'Invalid job name.');
    const skipped = job.conclusion === 'skipped';
    const created = time(job.created_at, 'job created');
    const started = time(job.started_at, 'job started');
    const completed = time(job.completed_at, 'job completed');
    if (!skipped) {
      requireEvidence([created, started, completed].every(value=>value===null||value>=runCreated)
        && (created === null || started === null || created <= started)
        && (started === null || completed === null || started <= completed)
        && (created === null || completed === null || created <= completed), 'Job evidence contains inconsistent timestamps.');
      requireEvidence(job.conclusion !== 'success' || (started !== null && completed !== null), 'Successful job lacks timing evidence.');
    }
    // Skipped jobs may receive synthetic start/end timestamps but spent no observed runner time.
    return {
      id: job.id,
      name: jobLabel(job.name),
      conclusion: job.conclusion,
      createdToStartMs: !skipped && created !== null && started !== null ? started - created : null,
      elapsedMs: !skipped && started !== null && completed !== null ? completed - started : null,
      stepFailure: failedStepMetadata(job, workflow),
      finish: skipped ? null : completed,
    };
  });

  const finals = jobs.filter(job => job.name === workflow.finalJob);
  requireEvidence(finals.length <= 1, 'Multiple final jobs make this workflow evidence ambiguous.');
  const final = finals[0];
  requireEvidence(run.conclusion!=='success'||(final?.conclusion==='success'
    && jobs.every(job=>!failed.has(job.conclusion)&&job.conclusion!=='cancelled')), 'Successful run contradicts terminal job evidence.');
  const executed = jobs.filter(job => job.conclusion !== 'skipped');
  const runnerKnown = executed.filter(job => job.elapsedMs !== null);
  const completedInOrder = executed.filter(job => job.finish !== null)
    .toSorted((a, b) => a.finish - b.finish || a.id - b.id);
  const preFinal = final?.finish === null || !final ? [] : completedInOrder.filter(
    job => job.id !== final.id && job.finish <= final.finish,
  );
  const latestPreFinal = preFinal.at(-1);
  const observedNonFinalFailures = completedInOrder.filter(
    job => job.id !== final?.id && failed.has(job.conclusion),
  );
  const earliest = observedNonFinalFailures[0]?.finish;
  const failedBeforeFinal = preFinal.filter(job => failed.has(job.conclusion)).map(job => job.id);
  return {
    kind: workflow.kind,
    event: run.event,
    runId: run.id,
    attempt: run.run_attempt,
    head: expectedHead,
    observedConclusion: run.conclusion,
    finalJob: final ? { id: final.id, conclusion: final.conclusion } : null,
    earliestObservedFailedCompletionJobIds: observedNonFinalFailures
      .filter(job => job.finish === earliest).map(job => job.id),
    failedBeforeFinal: final && failed.has(final.conclusion) ? failedBeforeFinal : null,
    // Run created_at is the first trigger, not the creation of a retry.
    firstAttemptCreatedToFinalMs: run.run_attempt === 1 && final?.finish != null ? final.finish - runCreated : null,
    ...(pr === undefined ? {} : { pullRequest: prElapsed(run, pr, expectedHead, runCreated, final) }),
    observedJobWallMsSum: runnerKnown.reduce((total, job) => total + job.elapsedMs, 0),
    observedJobWallSamples: runnerKnown.length,
    missingJobWallSamples: executed.length - runnerKnown.length,
    skippedJobs: jobs.length - executed.length,
    jobCreatedToStart: metric(executed.map(job => job.createdToStartMs), executed.length),
    // Latest observed finish is descriptive, not proof of the workflow DAG's critical path.
    latestObservedFinishBeforeFinal: latestPreFinal ? {
      id: latestPreFinal.id, name: latestPreFinal.name, elapsedMs: latestPreFinal.elapsedMs,
    } : null,
    jobs: jobs.map(({ id, name, conclusion, createdToStartMs, elapsedMs, stepFailure }) => ({
      id, name, conclusion, createdToStartMs, elapsedMs, stepFailure,
    })),
  };
}

function main(argv) {
  if (argv.length !== 3 && argv.length !== 4) {
    console.error('Usage: node scripts/ci/summarize-ci-evidence.mjs EXPECTED_HEAD RUN.json JOB_PAGES.json [PR.json]');
    return 2;
  }
  let evidence;
  try {
    evidence = argv.slice(1).map(file => {
      const max=16*1024*1024;
      const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try {
        const before=fstatSync(fd);
        requireEvidence(before.isFile()&&before.size<=max,'Local bounded JSON file required.');
        const buffer=Buffer.alloc(before.size+1);
        let used=0;
        while(used<buffer.length) {
          const count=readSync(fd,buffer,used,buffer.length-used,null);
          if(count===0)break;
          used+=count;
        }
        const after=fstatSync(fd);
        requireEvidence(used===before.size&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs,'Local evidence changed while reading.');
        return JSON.parse(buffer.subarray(0,used).toString('utf8'));
      } finally {closeSync(fd);}
    });
  } catch {
    console.error('Cannot read the local CI evidence JSON files.');
    return 1;
  }
  try {
    const [run, pages, pr] = evidence;
    console.log(JSON.stringify(summarizeCiEvidence(run, pages, argv[0], pr), null, 2));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = main(process.argv.slice(2));
}
