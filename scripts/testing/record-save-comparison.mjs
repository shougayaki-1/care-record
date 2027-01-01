// #282 A40. Compare only real recordings made by tests/record-ui.spec.ts.
// No browser, credentials or DB connection. Do not print the raw evidence.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const metrics = ['confirmToSuccessMs', 'confirmToReadbackMs'];

function controls(value, mode) {
  assert.equal(value.schemaVersion, 3);
  assert.equal(value.mode, mode);
  assert.equal(value.timer, 'raf');
  assert.equal(value.timezone, 'Asia/Tokyo');
  assert.ok(['chromium', 'mobile-chrome'].includes(value.project));
  assert.equal(value.n, value.samples.length);
  assert.equal(value.n, value.days.length);
  assert.ok(value.n >= 20);
  assert.equal(new Set(value.days).size, value.n);
  value.samples.forEach((row, index) => {
    assert.equal(row.verifiedWrite, true);
    assert.equal(row.phase, index ? 'warm' : 'cold');
    assert.equal(row.activations, 3);
    assert.equal(row.scriptedFieldFills, 5);
    for (const metric of metrics) assert.ok(Number.isSafeInteger(row[metric]) && row[metric] > 0);
    assert.ok(row.confirmToReadbackMs >= row.confirmToSuccessMs);
  });
  return [value.project, value.viewport, value.activations, value.input, value.days];
}

function p95(value, metric) {
  const ordered = value.samples.map(row => row[metric]).sort((a, b) => a - b);
  return ordered[Math.ceil(ordered.length * 0.95) - 1];
}

function pair(baseline, candidate) {
  assert.deepEqual(controls(baseline, 'baseline'), controls(candidate, 'normal'));
  return metrics.map(metric => {
    const before = p95(baseline, metric);
    const after = p95(candidate, metric);
    const tolerance = Math.max(50, before / 10);
    return { metric, before, after, tolerance, exceeded: after - before > tolerance };
  });
}

export function assessSaves(baseline, candidate, repeatBaseline, repeatCandidate) {
  const first = pair(baseline, candidate);
  const flagged = first.filter(row => row.exceeded);
  let repeat = null;
  if (repeatBaseline || repeatCandidate) {
    assert.ok(flagged.length && repeatBaseline && repeatCandidate);
    assert.deepEqual(controls(baseline, 'baseline'), controls(repeatBaseline, 'baseline'));
    repeat = pair(repeatBaseline, repeatCandidate).filter(row => flagged.some(item => row.metric === item.metric));
  }
  const status = repeat ? (repeat.some(row => row.exceeded) ? 'hold' : 'pass') : flagged.length ? 'remeasure' : 'pass';
  return { project: baseline.project, n: baseline.n, status, first, repeat };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const files = process.argv.slice(2);
    assert.ok(files.length === 2 || files.length === 4);
    const report = assessSaves(...files.map(file => JSON.parse(readFileSync(file, 'utf8'))));
    console.log(JSON.stringify(report, null, 2));
    if (report.status !== 'pass') process.exitCode = report.status === 'remeasure' ? 3 : 2;
  } catch {
    console.error('Expected paired recordings from the same isolated device and fixture.');
    process.exitCode = 1;
  }
}
