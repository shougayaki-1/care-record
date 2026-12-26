import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { playwrightArguments } from './playwright-arguments.mjs';

const projectName = process.env.SHARD_PROJECT ?? 'mobile-chrome';
if (!['chromium', 'mobile-chrome'].includes(projectName)) throw new Error('Invalid shard project');
const receiptSchema = projectName === 'chromium' ? 2 : 1;
const caseId = /^[0-9a-f]{20}-[0-9a-f]{20}$/;
const version = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const maxCases = 800;
// The status step serializes both outputs into one Linux environment string.
const maxReceiptBytes = 48 * 1024;
const maxReportBytes = 16 * 1024 * 1024;
const maxFailureCases = 32;
const maxFailureLineBytes = 4096;
const failureStatuses = new Set(['failed', 'timedOut', 'interrupted']);
const plannedStatuses = new Set(['passed', 'skipped']);
const executedStatuses = new Set(['passed', 'skipped', 'flaky']);
const outcomes = ['expected', 'skipped', 'unexpected', 'flaky'];

class MobileEvidenceError extends Error {}

function requireEvidence(ok, reason) {
  if (!ok) throw new MobileEvidenceError(reason);
}

function currentRun(env) {
  const { GITHUB_SHA: sha, GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: attempt } = env;
  requireEvidence(typeof sha === 'string' && /^[0-9a-f]{40}$/.test(sha)
    && typeof runId === 'string' && /^[1-9]\d{0,19}$/.test(runId)
    && typeof attempt === 'string' && /^[1-9]\d{0,7}$/.test(attempt), 'missing or invalid current run identity');
  return { sha, runId, attempt };
}

export function assertMobileJobOutput(env) {
  currentRun(env);
  try {
    requireEvidence(typeof env.GITHUB_OUTPUT === 'string' && env.GITHUB_OUTPUT === resolve(env.GITHUB_OUTPUT)
      && lstatSync(env.GITHUB_OUTPUT).isFile(), 'missing GitHub job output file');
  } catch {
    throw new MobileEvidenceError('missing GitHub job output file');
  }
}

function readReport(path) {
  try {
    const stat = lstatSync(path);
    requireEvidence(stat.isFile() && stat.size > 0 && stat.size <= maxReportBytes, 'invalid report size');
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new MobileEvidenceError('missing or invalid Playwright report');
  }
}

// List-only reports do not execute tests. Their expectedStatus (not outcome)
// captures the suite's static skip policy. The executed report must separately
// demonstrate each assigned case ran or was skipped as declared.
function summarizeReport(report, shard) {
  const config = report?.config;
  const project = Array.isArray(config?.projects) ? config.projects.filter(p => p?.name === projectName) : [];
  requireEvidence(config && typeof config.version === 'string' && version.test(config.version)
    && config.workers === 1 && project.length === 1 && project[0].repeatEach === 1 && project[0].retries === 1
    && (shard === null ? config.shard === null : config.shard?.current === shard && config.shard?.total === 2)
    && Array.isArray(report.suites) && Array.isArray(report.errors) && report.errors.length === 0,
  'unsupported Mobile report configuration or unexpected runner error');

  const counts = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  const cases = new Map();
  const queue = [...report.suites];
  while (queue.length > 0) {
    const suite = queue.pop();
    requireEvidence(Array.isArray(suite?.specs) && (suite.suites === undefined || Array.isArray(suite.suites)),
      'invalid report suite');
    for (const child of suite.suites ?? []) queue.push(child);
    for (const spec of suite.specs) {
      requireEvidence(typeof spec?.id === 'string' && caseId.test(spec.id) && !cases.has(spec.id)
        && cases.size < maxCases && Array.isArray(spec.tests) && spec.tests.length === 1, 'invalid or duplicate Mobile case');
      const test = spec.tests[0];
      requireEvidence(test?.projectName === projectName && plannedStatuses.has(test.expectedStatus)
        && Array.isArray(test.results), 'invalid Mobile case project or expectation');
      const statuses = test.results.map(result => result?.status);
      if (shard === null) {
        requireEvidence(test.status === 'skipped' && statuses.length === 0, 'inventory unexpectedly executed a test');
      } else if (test.expectedStatus === 'skipped') {
        requireEvidence(test.status === 'skipped' && statuses.length === 1 && statuses[0] === 'skipped',
          'a declared skip did not remain skipped');
      } else if (test.status === 'flaky') {
        requireEvidence(statuses.length === 2 && ['failed', 'timedOut'].includes(statuses[0]) && statuses[1] === 'passed',
          'unexpected Mobile retry result');
      } else {
        requireEvidence(test.status === 'expected' && statuses.length === 1 && statuses[0] === 'passed',
          'an expected Mobile case did not pass');
      }
      counts[test.status]++;
      cases.set(spec.id, shard === null ? test.expectedStatus :
        test.status === 'expected' ? 'passed' : test.status);
    }
  }

  requireEvidence(cases.size > 0 && outcomes.every(status => counts[status] === report.stats?.[status]),
    'empty Mobile report or result count mismatch');
  return { playwright: config.version, cases };
}

export function createMobileReceipt(inventoryReport, runReport, shard, env) {
  requireEvidence(shard === 1 || shard === 2, 'invalid Mobile shard');
  const inventory = summarizeReport(inventoryReport, null);
  const executed = summarizeReport(runReport, shard);
  requireEvidence(inventory.playwright === executed.playwright && [...inventory.cases.values()].includes('passed'),
    'incomparable inventory or no runnable Mobile cases');
  for (const [id, status] of executed.cases) {
    requireEvidence(inventory.cases.get(id) === (status === 'flaky' ? 'passed' : status),
      'Mobile case or skip differs from unsharded discovery');
  }
  return {
    schema: receiptSchema,
    ...currentRun(env),
    shard,
    playwright: executed.playwright,
    inventory: [...inventory.cases].sort(),
    executed: [...executed.cases].sort(),
  };
}

// Failure diagnostics are deliberately separate from coverage receipts. Only
// inventoried opaque IDs and fixed result classifications may leave the runner.
export function formatShardFailureDiagnostic(inventoryReport, executionReport, shard, env) {
  requireEvidence(shard === 1 || shard === 2, 'invalid failure diagnostic shard');
  const identity = currentRun(env);
  const inventory = summarizeReport(inventoryReport, null);
  const config = executionReport?.config;
  const project = Array.isArray(config?.projects) ? config.projects.filter(p => p?.name === projectName) : [];
  requireEvidence(config?.version === inventory.playwright && config.workers === 1
    && project.length === 1 && project[0].repeatEach === 1 && project[0].retries === 1
    && config.shard?.current === shard && config.shard?.total === 2
    && Array.isArray(executionReport.suites) && executionReport.suites.length <= maxCases * 4
    && Array.isArray(executionReport.errors) && executionReport.errors.length === 0,
  'invalid failure diagnostic report');
  const unexpected = executionReport.stats?.unexpected;
  requireEvidence(Number.isSafeInteger(unexpected) && unexpected > 0 && unexpected <= maxFailureCases,
    'missing or oversized failure diagnostics');
  const failures = [];
  const seen = new Set();
  let suiteCount = 0;
  const queue = [...executionReport.suites];
  while (queue.length > 0) {
    const suite = queue.pop();
    requireEvidence(++suiteCount <= maxCases * 4 && Array.isArray(suite?.specs)
      && (suite.suites === undefined || Array.isArray(suite.suites)), 'invalid failure diagnostic suite');
    requireEvidence(queue.length + (suite.suites?.length ?? 0) <= maxCases * 4,
      'oversized failure diagnostic suite list');
    for (const child of suite.suites ?? []) queue.push(child);
    for (const spec of suite.specs) {
      requireEvidence(typeof spec?.id === 'string' && caseId.test(spec.id) && !seen.has(spec.id)
        && seen.size < maxCases && Array.isArray(spec.tests) && spec.tests.length === 1,
      'invalid failure diagnostic case');
      seen.add(spec.id);
      const test = spec.tests[0];
      requireEvidence(test?.projectName === projectName && inventory.cases.get(spec.id) === test.expectedStatus
        && plannedStatuses.has(test.expectedStatus) && outcomes.includes(test.status), 'unknown failure diagnostic case');
      if (test.status !== 'unexpected') continue;
      requireEvidence(test.expectedStatus === 'passed' && Array.isArray(test.results)
        && test.results.length >= 1 && test.results.length <= 2
        && failures.length < maxFailureCases, 'unsupported failure diagnostic result');
      const statuses = test.results.map(result => result?.status);
      requireEvidence(statuses.every(status => failureStatuses.has(status)), 'unsupported failure diagnostic status');
      failures.push([spec.id, statuses]);
    }
  }
  requireEvidence(failures.length === unexpected, 'failure diagnostic count mismatch');
  failures.sort((a, b) => a[0].localeCompare(b[0]));
  const line = 'E2E failure cases ' + JSON.stringify({ ...identity, project: projectName, shard, failures });
  requireEvidence(Buffer.byteLength(line) <= maxFailureLineBytes, 'oversized failure diagnostic line');
  return line;
}

export function emitShardFailureDiagnostic(inventoryReport, executionReport, shard, env, emit = console.error) {
  try {
    emit(formatShardFailureDiagnostic(inventoryReport, executionReport, shard, env));
  } catch {
    // Invalid data and broken log sinks must never hide the original failure
    // or cause raw Playwright output to be emitted as a fallback.
    try { emit('E2E failure case diagnostics unavailable.'); } catch { /* preserve original failure */ }
  }
}

export function runMobileShard({ shard, workdir, cwd, env }) {
  const full = [...playwrightArguments('all', [], projectName), '--reporter=json', '--output=' + resolve(workdir, 'mobile-test-results')];
  function runReport(mode, args, inventoryReport) {
    const output = resolve(workdir, mode + '.json');
    const started = performance.now();
    const result = spawnSync('npx', ['--no-install', 'playwright', ...full, ...args], {
      cwd,
      env: { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: output },
      // Reports, traces and child diagnostics stay in the disposable workspace.
      stdio: 'ignore',
    });
    console.log('[e2e:' + projectName + '-' + mode + '] ' + ((performance.now() - started) / 1000).toFixed(1) + 's');
    if (mode === 'execution' && result.status !== 0) {
      try {
        emitShardFailureDiagnostic(inventoryReport, readReport(output), shard, env);
      } catch {
        // A killed process may not produce any report. Never emit its raw diagnostics.
        emitShardFailureDiagnostic(inventoryReport, null, shard, env);
      }
    }
    requireEvidence(!result.error && result.status === 0, 'Playwright Mobile ' + mode + ' failed');
    return readReport(output);
  }
  const inventory = runReport('inventory', ['--list']);
  const executed = runReport('execution', ['--shard=' + shard + '/2'], inventory);
  const encoded = JSON.stringify(createMobileReceipt(inventory, executed, shard, env));
  requireEvidence(Buffer.byteLength(encoded) <= maxReceiptBytes, 'Mobile coverage receipt is too large');
  return encoded;
}

function caseMap(value, statuses) {
  requireEvidence(Array.isArray(value) && value.length > 0 && value.length <= maxCases, 'missing or oversized case list');
  const map = new Map();
  for (const pair of value) {
    requireEvidence(Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string'
      && caseId.test(pair[0]) && statuses.has(pair[1]) && !map.has(pair[0]), 'invalid or duplicate case in coverage receipt');
    map.set(...pair);
  }
  return map;
}

function parseReceipt(encoded, shard, run) {
  requireEvidence(typeof encoded === 'string' && encoded.length > 0 && Buffer.byteLength(encoded) <= maxReceiptBytes,
    'missing or oversized Mobile receipt');
  let receipt;
  try {
    receipt = JSON.parse(encoded);
  } catch {
    throw new MobileEvidenceError('invalid Mobile receipt');
  }
  requireEvidence(receipt && receipt.schema === receiptSchema && receipt.shard === shard
    && receipt.sha === run.sha && receipt.runId === run.runId && receipt.attempt === run.attempt
    && typeof receipt.playwright === 'string' && version.test(receipt.playwright)
    && Object.keys(receipt).length === 8, 'unexpected shard, receipt schema, commit, run, or attempt');
  return {
    inventory: caseMap(receipt.inventory, plannedStatuses),
    executed: caseMap(receipt.executed, executedStatuses),
    playwright: receipt.playwright,
  };
}

export function verifyMobileCoverage(one, two, env) {
  const run = currentRun(env);
  const left = parseReceipt(one, 1, run);
  const right = parseReceipt(two, 2, run);
  requireEvidence(left.playwright === right.playwright && left.inventory.size === right.inventory.size
    && [...left.inventory].every(([id, expected]) => right.inventory.get(id) === expected),
  'shards disagree on the full Mobile inventory or skip policy');
  const union = new Set();
  const counts = { passed: 0, skipped: 0, flaky: 0 };
  for (const { executed } of [left, right]) {
    for (const [id, result] of executed) {
      requireEvidence(!union.has(id), 'Mobile case ran in both shards');
      requireEvidence(left.inventory.get(id) === (result === 'flaky' ? 'passed' : result),
        'unexpected Mobile case or changed skip disposition');
      union.add(id);
      counts[result]++;
    }
  }
  requireEvidence(union.size === left.inventory.size && counts.passed + counts.flaky > 0,
    'missing Mobile cases or no runnable Mobile cases');
  return { cases: union.size, ...counts };
}

function isCliEntry(entry) {
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(entry).href) return true;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isCliEntry(process.argv[1])) {
  try {
    const { cases, passed, skipped, flaky } = verifyMobileCoverage(
      process.env.E2E_SHARD_ONE, process.env.E2E_SHARD_TWO, process.env,
    );
    console.log('Full ' + projectName + ' E2E coverage verified: ' + cases + ' cases (' + passed + ' passed, ' + skipped
      + ' declared skips, ' + flaky + ' passed on retry).');
  } catch (error) {
    console.error(projectName + ' E2E coverage rejected: ' + (error instanceof MobileEvidenceError ? error.message : 'invalid evidence'));
    process.exitCode = 1;
  }
}
