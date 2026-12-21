import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const sampleOptions = new Set(['baseline', '1/2', '2/2']);
const phaseNames = ['database-start', 'production-build', 'playwright', 'database-stop'];
const outcomeOptions = ['expected', 'skipped', 'unexpected', 'flaky'];
const expectedOptions = ['passed', 'skipped', 'failed'];
const attemptOptions = [...expectedOptions, 'timedOut', 'interrupted'];
const shaPattern = /^[a-f0-9]{40}$/;
const casePattern = /^[a-f0-9]{20}-[a-f0-9]{20}$/;
const versionPattern = /^[A-Za-z0-9.-]{1,32}$/;
const maxFileBytes = 16 * 1024 * 1024;

function insist(condition) {
  if (!condition) throw new Error('invalid-or-unbounded-mobile-trial-evidence');
}

function nonnegativeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function boundedFile(path) {
  const stat = lstatSync(path);
  insist(stat.isFile() && stat.size > 0 && stat.size <= maxFileBytes);
  return readFileSync(path, 'utf8');
}

export function compactMobileReport(report, sample) {
  insist(sampleOptions.has(sample) && report?.config?.version === '1.61.1'
    && report.config.workers === 1 && Array.isArray(report.config.projects)
    && Array.isArray(report.suites) && Array.isArray(report.errors));
  const project = report.config.projects.find(item => item.name === 'mobile-chrome');
  insist(project?.repeatEach === 1 && project.retries === 1);
  const shard = report.config.shard;
  insist(sample === 'baseline' ? shard === null : shard?.total === 2 && shard.current === Number(sample[0]));
  const stats = report.stats ?? {};
  insist(Number.isFinite(stats.duration) && stats.duration > 0 && stats.duration <= 1_800_000);
  const counts = Object.fromEntries(outcomeOptions.map(outcome => [outcome, 0]));
  const specs = [];
  const suites = [...report.suites];
  const ids = new Set();
  while (suites.length > 0) {
    const suite = suites.pop();
    insist(Array.isArray(suite?.specs) && (suite.suites === undefined || Array.isArray(suite.suites)));
    for (const child of suite.suites ?? []) suites.push(child);
    for (const spec of suite.specs) {
      insist(typeof spec?.id === 'string' && casePattern.test(spec.id) && !ids.has(spec.id)
        && Array.isArray(spec.tests) && spec.tests.length === 1 && specs.length < 500);
      const test = spec.tests[0];
      insist(test?.projectName === 'mobile-chrome' && expectedOptions.includes(test.expectedStatus)
        && outcomeOptions.includes(test.status) && Array.isArray(test.results) && test.results.length <= 2
        && test.results.every(attempt => attemptOptions.includes(attempt?.status)));
      ids.add(spec.id);
      counts[test.status]++;
      specs.push({
        id: spec.id,
        tests: [{
          projectName: 'mobile-chrome', status: test.status, expectedStatus: test.expectedStatus,
          results: test.results.map(attempt => ({ status: attempt.status })),
        }],
      });
    }
  }
  insist(specs.length > 0 && outcomeOptions.every(outcome => counts[outcome] === stats[outcome]));
  return {
    config: {
      version: '1.61.1', workers: 1, projects: [{ name: 'mobile-chrome', repeatEach: 1, retries: 1 }],
      shard: shard === null ? null : { current: shard.current, total: shard.total },
    },
    stats: { duration: Math.round(stats.duration), ...counts },
    // A nonempty value must still be rejected by the report comparator.
    errors: report.errors.length ? [{ redacted: true }] : [],
    suites: [{ specs }],
  };
}

export function summarizeMobilePilot(log, sample, runnerExit, env, readReport) {
  insist(sampleOptions.has(sample) && Number.isInteger(runnerExit) && runnerExit >= 0 && runnerExit <= 255
    && typeof env.GITHUB_SHA === 'string' && shaPattern.test(env.GITHUB_SHA));
  const phasesSeconds = {};
  for (const line of log.split(/\r?\n/)) {
    const marker = line.match(/^\[e2e:(database-start|production-build|playwright|database-stop)\] (\d{1,4}\.\d)s$/);
    if (marker) {
      insist(!Object.hasOwn(phasesSeconds, marker[1]));
      phasesSeconds[marker[1]] = Number(marker[2]);
    }
  }
  const reports = [...log.matchAll(/^\[e2e:mobile-pilot-report:(success|failed)\] (\S+)$/gm)];
  insist(reports.length <= 1 && (runnerExit !== 0 || (reports[0]?.[1] === 'success'
    && phaseNames.every(phase => Object.hasOwn(phasesSeconds, phase)))));
  const report = reports[0] ? compactMobileReport(readReport(reports[0][2]), sample) : null;
  insist(runnerExit !== 0 || (report?.errors.length === 0 && report.stats.unexpected === 0));
  const safeVersion = value => typeof value === 'string' && versionPattern.test(value) ? value : null;
  return {
    sample, status: runnerExit === 0 ? 'completed' : 'runner-failed', runnerExit,
    sha: env.GITHUB_SHA,
    node: process.version,
    runnerOS: safeVersion(env.RUNNER_OS),
    runnerArch: safeVersion(env.RUNNER_ARCH),
    imageOS: safeVersion(env.ImageOS),
    imageVersion: safeVersion(env.ImageVersion),
    phasesSeconds, report,
  };
}

function readPrivateReport(path) {
  const localRoot = realpathSync(tmpdir());
  const parent = dirname(path);
  insist(path === resolve(path) && basename(path) === 'results.json'
    && /^care-record-mobile-pilot-report-[A-Za-z0-9]+$/.test(basename(parent))
    && dirname(realpathSync(parent)) === localRoot);
  return JSON.parse(boundedFile(path));
}

function isCliEntry() {
  const entry = process.argv[1];
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(entry).href) return true;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isCliEntry()) {
  try {
    const [sample, rawExit, logPath, ...extra] = process.argv.slice(2);
    insist(extra.length === 0 && /^\d{1,3}$/.test(rawExit ?? '') && typeof logPath === 'string');
    const evidence = summarizeMobilePilot(boundedFile(logPath), sample, Number(rawExit), process.env, readPrivateReport);
    console.log('CARE_MOBILE_AB_RESULT ' + JSON.stringify(evidence));
    if (evidence.runnerExit !== 0) process.exitCode = 1;
  } catch {
    // In particular: do not dump the Playwright errors, trace paths, or command log.
    console.error('CARE_MOBILE_AB_RESULT invalid-or-unbounded-mobile-trial-evidence');
    process.exitCode = 1;
  }
}
