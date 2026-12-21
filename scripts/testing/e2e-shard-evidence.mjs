import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const projects = ['chromium', 'mobile-chrome'];
const outcomes = ['expected', 'skipped', 'unexpected', 'flaky'];
const expectedStatuses = ['passed', 'failed', 'skipped'];
const attemptStatuses = [...expectedStatuses, 'timedOut'];
const maxShards = 8;
const maxReportSize = 16 * 1024 * 1024;

class EvidenceError extends Error {}

function requireEvidence(condition, code) {
  if (!condition) throw new EvidenceError(code);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function summarizeReport(report) {
  requireEvidence(isRecord(report) && isRecord(report.config) && isRecord(report.stats)
    && Array.isArray(report.errors) && report.errors.length === 0 && Array.isArray(report.suites),
  'missing-or-failed-report');
  const { config, stats } = report;
  requireEvidence(typeof config.version === 'string' && /^\d+\.\d+\.\d+$/.test(config.version)
    && config.workers === 1 && Array.isArray(config.projects), 'incomparable-run-configuration');
  requireEvidence(Number.isFinite(stats.duration) && stats.duration > 0
    && outcomes.every(outcome => nonnegativeInteger(stats[outcome])) && stats.unexpected === 0,
  'invalid-or-failed-report-stats');

  const counts = { expected: 0, skipped: 0, unexpected: 0, flaky: 0 };
  const cases = new Map();
  const suites = [...report.suites];
  let project;
  while (suites.length > 0) {
    const suite = suites.pop();
    requireEvidence(isRecord(suite) && Array.isArray(suite.specs)
      && (suite.suites === undefined || Array.isArray(suite.suites)), 'invalid-suite');
    for (const child of suite.suites ?? []) suites.push(child);
    for (const spec of suite.specs) {
      // For this pilot each JSON report must come from one project and one repeat.
      requireEvidence(isRecord(spec) && typeof spec.id === 'string' && spec.id.length > 0
        && Array.isArray(spec.tests) && spec.tests.length === 1, 'invalid-single-project-case');
      const test = spec.tests[0];
      requireEvidence(isRecord(test) && projects.includes(test.projectName)
        && (project === undefined || project === test.projectName), 'mixed-or-unsupported-project');
      project = test.projectName;
      requireEvidence(!cases.has(spec.id), 'duplicate-case');
      requireEvidence(outcomes.includes(test.status) && test.status !== 'unexpected'
        && expectedStatuses.includes(test.expectedStatus) && Array.isArray(test.results)
        && test.results.length > 0 && test.results.every(result => (
          isRecord(result) && attemptStatuses.includes(result.status)
        )) && test.results.at(-1).status === test.expectedStatus
        && (test.status === 'skipped') === (test.expectedStatus === 'skipped')
        && (test.status !== 'flaky' || test.results.length > 1), 'failed-or-incomplete-case');
      counts[test.status]++;
      cases.set(spec.id, {
        expectedStatus: test.expectedStatus,
        outcome: test.status,
        retries: test.results.length - 1,
      });
    }
  }

  requireEvidence(cases.size > 0 && outcomes.every(outcome => counts[outcome] === stats[outcome]),
    'empty-report-or-case-count-mismatch');
  const matchedProjects = config.projects.filter(value => isRecord(value) && value.name === project);
  requireEvidence(matchedProjects.length === 1 && matchedProjects[0].repeatEach === 1
    && nonnegativeInteger(matchedProjects[0].retries), 'incomparable-run-configuration');
  return {
    cases, counts, project, retries: matchedProjects[0].retries, version: config.version,
    shard: config.shard, durationMs: Math.round(stats.duration),
  };
}

// Local evidence comparison only. Do not use the result as a merge check or to
// infer an Actions wall-clock saving from Playwright report durations.
export function compareE2EShardReports(baselineReport, candidateReports) {
  requireEvidence(Array.isArray(candidateReports) && candidateReports.length >= 2
    && candidateReports.length <= maxShards, 'provide-two-to-eight-shards');
  const baseline = summarizeReport(baselineReport);
  requireEvidence(baseline.shard === null && baseline.counts.expected > 0, 'baseline-must-be-unsharded-and-run-tests');

  const shards = new Map();
  const combined = new Map();
  const total = candidateReports.length;
  for (const candidateReport of candidateReports) {
    const candidate = summarizeReport(candidateReport);
    const { shard } = candidate;
    requireEvidence(isRecord(shard) && shard.total === total
      && Number.isSafeInteger(shard.current) && shard.current >= 1 && shard.current <= total
      && !shards.has(shard.current), 'missing-duplicate-or-invalid-shard');
    requireEvidence(candidate.project === baseline.project && candidate.version === baseline.version
      && candidate.retries === baseline.retries, 'incomparable-run-configuration');
    shards.set(shard.current, candidate.durationMs);
    for (const [id, candidateCase] of candidate.cases) {
      requireEvidence(!combined.has(id), 'duplicate-case-across-shards');
      combined.set(id, candidateCase);
    }
  }

  requireEvidence(combined.size === baseline.cases.size, 'case-set-differs');
  let candidateFlaky = 0;
  for (const [id, original] of baseline.cases) {
    const candidate = combined.get(id);
    requireEvidence(candidate !== undefined, 'case-set-differs');
    requireEvidence(candidate.expectedStatus === original.expectedStatus
      && (candidate.outcome === 'skipped') === (original.outcome === 'skipped'),
    'expected-status-or-skip-changed');
    requireEvidence((candidate.outcome !== 'flaky' || original.outcome === 'flaky')
      && candidate.retries <= original.retries, 'new-flake-or-retry');
    if (candidate.outcome === 'flaky') candidateFlaky++;
  }

  const shardDurationsMs = Array.from({ length: total }, (_, i) => shards.get(i + 1));
  return {
    project: baseline.project,
    cases: baseline.cases.size,
    skipped: baseline.counts.skipped,
    baselineFlaky: baseline.counts.flaky,
    candidateFlaky,
    playwrightOnly: {
      baselineDurationMs: baseline.durationMs,
      shardDurationsMs,
      longestShardMs: Math.max(...shardDurationsMs),
      sumOfShardsMs: shardDurationsMs.reduce((sum, duration) => sum + duration, 0),
    },
  };
}

function readReport(path) {
  try {
    const stat = lstatSync(path);
    requireEvidence(stat.isFile() && stat.size > 0 && stat.size <= maxReportSize, 'invalid-local-report-file');
    const bytes = readFileSync(path);
    requireEvidence(bytes.length === stat.size, 'invalid-local-report-file');
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new EvidenceError('invalid-local-report-file');
  }
}

function isCliEntry() {
  if (!process.argv[1]) return false;
  const entry = process.argv[1];
  if (import.meta.url === pathToFileURL(entry).href) return true;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isCliEntry()) {
  try {
    const paths = process.argv.slice(2);
    requireEvidence(paths.length >= 3 && paths.length <= maxShards + 1, 'provide-baseline-and-two-to-eight-shards');
    const [baseline, ...candidates] = paths.map(readReport);
    console.log(JSON.stringify(compareE2EShardReports(baseline, candidates), null, 2));
  } catch (error) {
    // No source paths, case titles, emitted logs or parse errors in output.
    console.error('E2E shard evidence rejected: ' + (error instanceof EvidenceError ? error.message : 'invalid-report'));
    process.exitCode = 1;
  }
}
