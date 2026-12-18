import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const variants = ['baseline', 'candidate'];
const visits = ['cold', 'warm'];
const imageCounts = [0, 3];
const networks = ['normal', 'mobile'];
const minSamples = 20;
const p95TargetPercent = 30;
const shaPattern = /^[a-f0-9]{40}$/;

function exactKeys(value, allowed, description) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== allowed.length ||
      !allowed.every(key => Object.hasOwn(value, key))) {
    throw new Error(`${description}: unexpected or missing fields`);
  }
}

function nearestRank(sortedValues, percentile) {
  return sortedValues.length
    ? sortedValues[Math.ceil(sortedValues.length * percentile) - 1]
    : null;
}

function summarizeGroup(samples) {
  const numbers = samples.filter(row => row.result === 'ok')
    .map(row => row.elapsedMs)
    .sort((a, b) => a - b);
  const failures = samples.length - numbers.length;
  return {
    attempts: samples.length,
    successes: numbers.length,
    failures,
    p50Ms: nearestRank(numbers, 0.50),
    p95Ms: nearestRank(numbers, 0.95),
  };
}

function scenarioKey(variant, visit, images, network) {
  return [variant, visit, images, network].join(':');
}

// Evidence summarizer only: it does not launch a browser, execute E2E or query a database.
export function summarizeRecordLoad(evidence) {
  exactKeys(evidence, ['version', 'dataset', 'baselineSha', 'candidateSha', 'samples'], 'evidence');
  if (evidence.version !== 1 || evidence.dataset !== 'synthetic-local' ||
      typeof evidence.baselineSha !== 'string' || typeof evidence.candidateSha !== 'string' ||
      !shaPattern.test(evidence.baselineSha) || !shaPattern.test(evidence.candidateSha) ||
      evidence.baselineSha === evidence.candidateSha || !Array.isArray(evidence.samples)) {
    throw new Error('invalid version, dataset, commit identifiers, or samples');
  }

  const groups = new Map();
  for (const row of evidence.samples) {
    exactKeys(row, ['variant', 'visit', 'images', 'network', 'result', 'elapsedMs'], 'sample');
    if (!variants.includes(row.variant) || !visits.includes(row.visit) ||
        !imageCounts.includes(row.images) || !networks.includes(row.network) ||
        (row.result === 'ok' ? !(Number.isFinite(row.elapsedMs) && row.elapsedMs > 0)
          : row.result !== 'failed' || row.elapsedMs !== null)) {
      throw new Error('invalid sample condition, result, or elapsed milliseconds');
    }

    const key = scenarioKey(row.variant, row.visit, row.images, row.network);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const conditions = [];
  for (const visit of visits) for (const images of imageCounts) for (const network of networks) {
    const [baseline, candidate] = variants.map(variant =>
      summarizeGroup(groups.get(scenarioKey(variant, visit, images, network)) ?? []));
    const sufficient = [baseline, candidate].every(group => group.successes >= minSamples);
    const failureFree = baseline.failures + candidate.failures === 0;
    const acceptedForComparison = sufficient && failureFree;
    const p95ImprovementPercent = acceptedForComparison
      ? (1 - candidate.p95Ms / baseline.p95Ms) * 100
      : null;
    conditions.push({
      visit, images, network, baseline, candidate, sufficient, failureFree,
      p95ImprovementPercent,
      targetObserved: p95ImprovementPercent === null
        ? null
        : candidate.p95Ms / baseline.p95Ms <= 1 - p95TargetPercent / 100,
    });
  }

  return {
    version: 1,
    dataset: evidence.dataset,
    baselineSha: evidence.baselineSha,
    candidateSha: evidence.candidateSha,
    minimumSuccessfulSamplesPerVariant: minSamples,
    provisionalTargetP95ImprovementPercent: p95TargetPercent,
    allConditionsComparable: conditions.every(row => row.targetObserved !== null),
    conditions,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [path, ...extra] = process.argv.slice(2);
    if (!path || extra.length) throw new Error('usage: node scripts/testing/record-load-summary.mjs <synthetic-evidence.json>');
    const report = summarizeRecordLoad(JSON.parse(readFileSync(path, 'utf8')));
    console.log(JSON.stringify(report, null, 2));
    if (!report.allConditionsComparable) process.exitCode = 2;
  } catch {
    // Avoid echoing parse errors or sample input, which could expose unconstrained data.
    console.error('Invalid isolated recording evidence. See docs/record-load-performance.md.');
    process.exitCode = 1;
  }
}
