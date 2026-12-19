import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { summarizeRecordLoad } from '../testing/record-load-summary.mjs';

function fixture(samples = []) {
  return {
    version: 1, dataset: 'synthetic-local',
    baselineSha: '1'.repeat(40), candidateSha: '2'.repeat(40), samples,
  };
}

function sample(elapsedMs, options = {}) {
  return {
    variant: 'baseline', visit: 'cold', images: 0, network: 'normal',
    result: 'ok', elapsedMs, ...options,
  };
}

test('uses nearest rank and does not exclude a slow observation', () => {
  const samples = Array.from({ length: 20 }, (_, i) => sample(20 - i));
  const [condition] = summarizeRecordLoad(fixture(samples)).conditions;
  assert.deepEqual(condition.baseline, {
    attempts: 20, successes: 20, failures: 0, p50Ms: 10, p95Ms: 19,
  });
  assert.equal(condition.candidate.p95Ms, null);
  assert.equal(condition.targetObserved, null);
});

test('keeps error counts visible and never accepts partial or failed conditions', () => {
  const samples = [
    ...Array.from({ length: 20 }, () => sample(100)),
    ...Array.from({ length: 19 }, () => sample(70, { variant: 'candidate' })),
    sample(null, { variant: 'candidate', result: 'failed' }),
  ];
  const report = summarizeRecordLoad(fixture(samples));
  const [condition] = report.conditions;
  assert.equal(condition.sufficient, false);
  assert.equal(condition.failureFree, false);
  assert.equal(condition.candidate.attempts, 20);
  assert.equal(condition.candidate.failures, 1);
  assert.equal(condition.targetObserved, null);
  assert.equal(report.allConditionsComparable, false);
  assert.equal(report.conditions.length, 8);
});

test('requires zero failures even when a group has the minimum successful runs', () => {
  const samples = [
    ...Array.from({ length: 20 }, () => sample(100)),
    ...Array.from({ length: 20 }, () => sample(70, { variant: 'candidate' })),
    sample(null, { variant: 'candidate', result: 'failed' }),
  ];
  const [condition] = summarizeRecordLoad(fixture(samples)).conditions;
  assert.equal(condition.sufficient, true);
  assert.equal(condition.failureFree, false);
  assert.equal(condition.p95ImprovementPercent, null);
});

test('keeps all eight conditions separate and uses the 30% threshold inclusively', () => {
  const samples = [];
  for (const visit of ['cold', 'warm']) for (const images of [0, 3]) for (const network of ['normal', 'mobile']) {
    for (let i = 0; i < 20; i++) {
      const options = { visit, images, network };
      samples.push(sample(100, options));
      samples.push(sample(network === 'normal' ? 70 : 71, { ...options, variant: 'candidate' }));
    }
  }
  const report = summarizeRecordLoad(fixture(samples));
  assert.equal(report.allConditionsComparable, true);
  assert.equal(report.conditions.length, 8);
  assert.equal(report.conditions.filter(row => row.targetObserved === true).length, 4);
  assert.equal(report.conditions.filter(row => row.targetObserved === false).length, 4);
});

test('rejects real-data labels, additional fields, and malformed observations', () => {
  assert.throws(() => summarizeRecordLoad({ ...fixture(), dataset: 'production' }));
  assert.throws(() => summarizeRecordLoad(fixture([sample(1, { note: 'do not store this' })])));
  assert.throws(() => summarizeRecordLoad(fixture([sample(NaN)])));
  assert.throws(() => summarizeRecordLoad(fixture([sample(1, { images: 1 })])));
  assert.throws(() => summarizeRecordLoad(fixture([sample(0)])));
  assert.throws(() => summarizeRecordLoad(fixture([sample(1, { result: 'failed' })])));
  assert.throws(() => summarizeRecordLoad({ ...fixture(), candidateSha: '1'.repeat(40) }));
});
