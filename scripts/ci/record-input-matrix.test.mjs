import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarizeRecordInput, compareRecordInputVersions, decideStageOneSave } from '../testing/record-input-matrix.mjs';

// Formula-generated numbers for the summarizer only. No product performance data.
function fixture() {
  const cells = [];
  for (const [i, scenario] of ['standard', 'direct', 'allowance_shortfall'].entries()) {
    for (const [j, device] of ['desktop', 'mobile_emulation'].entries()) {
      for (const [k, mode] of ['off', 'comparison', 'stopped'].entries()) {
        cells.push({
          scenario, device, mode, fixtureHash: String(i + 1).repeat(64), environmentHash: String(j + 4).repeat(64),
          fixtureVerified: true, modeVerified: true,
          samples: Array.from({ length: 20 }, (_, index) => ({
            phase: index === 0 ? 'cold' : 'warm', result: 'ok', retry: false,
            activations: 3, confirmations: 1, scriptedFieldFills: 5, requiredFields: k ? ['F1', 'F2'] : ['F2', 'F1'],
            verifiedWrite: true, v2Actions: 0, v2Rpcs: 0, v2Receipts: 0,
            scriptedInputMs: 20 - index + k, confirmToSuccessMs: 20 - index + k * 5 + j * 100 + i * 1000,
          })),
        });
      }
    }
  }
  return {
    version: 1, dataset: 'synthetic-local', productCommit: '1'.repeat(40), testCommit: '2'.repeat(40),
    productTree: '3'.repeat(40), runnerHash: '4'.repeat(64), timezone: 'Asia/Tokyo', cells,
  };
}

test('18 distinct conditions, nearest rank incl. first attempt, device-specific OFF deltas and no approval', () => {
  const input = fixture();
  const report = summarizeRecordInput(input);
  assert.equal(report.status, 'descriptive_only');
  assert.equal(report.cells.length, 18);
  const [off, on, stopped] = report.cells;
  assert.deepEqual(off.totals.save, { n: 20, p50Ms: 10, p95Ms: 19 });
  assert.deepEqual(off.byPhase.cold.save, { n: 1, p50Ms: 20, p95Ms: 20 });
  assert.equal(off.byPhase.warm.save.n, 19);
  assert.deepEqual(on.deltaFromOff, { scriptedInputP95Ms: 1, saveP95Ms: 5 });
  assert.deepEqual(stopped.deltaFromOff, { scriptedInputP95Ms: 2, saveP95Ms: 10 });
  assert.equal(report.cells.at(-1).totals.save.p95Ms, 2129);
  assert.deepEqual(report.cells.at(-1).deltaFromOff, stopped.deltaFromOff);
  assert.deepEqual(input, fixture());
});

test('holds missing prerequisites and missing cells, refusing reuse of an unverified baseline', () => {
  const input = fixture();
  input.cells.length = 2;
  input.cells[0].fixtureVerified = false;
  input.cells[1].modeVerified = false;
  const report = summarizeRecordInput(input);
  assert.equal(report.status, 'hold');
  assert.ok(report.cells[0].reasons.includes('fixture_unverified'));
  assert.deepEqual(report.cells[1].reasons, ['mode_unverified', 'off_unavailable']);
  assert.equal(report.cells[1].deltaFromOff, null);
  assert.equal(report.cells.filter(c => c.reasons.includes('missing_cell')).length, 16);
  assert.equal(report.cells[2].totals.save.p95Ms, null);
});

test('detects same-count required field substitution and per-attempt differences, even with matching totals', () => {
  for (const change of [{ requiredFields: ['F2', 'F3'] }, { activations: 4 }, { confirmations: 2 }, { scriptedFieldFills: 6 }]) {
    const input = fixture();
    Object.assign(input.cells[1].samples[3], change);
    if (change.activations) input.cells[1].samples[4].activations = 2;
    const cell = summarizeRecordInput(input).cells[1];
    assert.deepEqual(cell.reasons, ['different_inputs_or_operations']);
    assert.equal(cell.deltaFromOff, null);
  }
});

test('isolates OFF work, fixture substitution, trial order, and missing write evidence', () => {
  for (const field of ['v2Actions', 'v2Rpcs', 'v2Receipts']) {
    const input = fixture();
    input.cells[0].samples[0][field] = 1;
    const { cells } = summarizeRecordInput(input);
    assert.ok(cells[0].reasons.includes('off_not_idle'));
    assert.equal(cells[1].deltaFromOff, null);
  }
  const input = fixture();
  input.cells[6].fixtureHash = input.cells[0].fixtureHash;
  input.cells[11].samples.reverse();
  input.cells[14].samples[1].verifiedWrite = false;
  input.cells[16].samples.pop();
  const { cells } = summarizeRecordInput(input);
  assert.ok(cells[6].reasons.includes('different_conditions'));
  assert.ok(cells[11].reasons.includes('different_trial_plan'));
  assert.ok(cells[14].reasons.includes('write_unverified'));
  assert.ok(cells[16].reasons.includes('different_trial_plan'));
});

test('keeps failure, conflict, timeout, unknown and retry counts separate from successful timings', () => {
  const input = fixture();
  const samples = input.cells[1].samples;
  for (const [i, result] of ['failed', 'conflict', 'timeout', 'unknown'].entries()) {
    Object.assign(samples[i], { result, verifiedWrite: false, confirmToSuccessMs: null, scriptedInputMs: null });
  }
  samples[4].retry = true;
  const cell = summarizeRecordInput(input).cells[1];
  assert.deepEqual(cell.totals.outcomes, { ok: 16, failed: 1, conflict: 1, timeout: 1, unknown: 1 });
  assert.equal(cell.totals.retries, 1);
  assert.equal(cell.totals.save.n, 16);
  assert.equal(cell.byPhase.cold.save.p95Ms, null);
  assert.equal(cell.deltaFromOff, null);
});

test('rejects unknown sources, duplicate cells and invalid fields; CLI never echoes rejected input', () => {
  const input = fixture();
  assert.throws(() => summarizeRecordInput({ ...input, dataset: 'production' }));
  assert.throws(() => summarizeRecordInput({ ...input, cells: [input.cells[0], input.cells[0]] }));
  for (const change of [{ requiredFields: ['F1', 'F1'] }, { freeText: 'private' }, { confirmToSuccessMs: -1 }]) {
    const row = { ...input.cells[0].samples[0], ...change };
    assert.throws(() => summarizeRecordInput({ ...input, cells: [{ ...input.cells[0], samples: [row] }] }));
  }
  const path = fileURLToPath(new URL('../testing/record-input-matrix.mjs', import.meta.url));
  for (const [data, code] of [[input, 0], [{ ...input, cells: [] }, 2], [{ private: 'sensitive' }, 1]]) {
    const result = spawnSync(process.execPath, [path], { input: JSON.stringify(data), encoding: 'utf8' });
    assert.equal(result.status, code);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive|private|F1/);
  }
});

const nextVersion = () => ({
  ...fixture(), productCommit: '5'.repeat(40), productTree: '6'.repeat(40),
});

test('compares the same scenario, device and mode across versions without mixing cold and warm statistics', () => {
  const original = fixture();
  const candidate = nextVersion();
  for (const cell of candidate.cells) {
    for (const sample of cell.samples) {
      sample.confirmToSuccessMs += sample.phase === 'cold' ? 99 : 3;
      sample.scriptedInputMs += 2;
    }
  }
  const report = compareRecordInputVersions(original, candidate);
  assert.equal(report.status, 'descriptive_only');
  assert.equal(report.comparableCells, 18);
  assert.equal(report.totalCells, 18);
  assert.deepEqual(report.cells[0].deltaFromBaseline, { scriptedInputP95Ms: 2, saveP95Ms: 3 });
  assert.deepEqual(report.cells[0].deltaByPhase.cold, { scriptedInputP95Ms: 2, saveP95Ms: 99 });
  assert.deepEqual(report.cells[0].deltaByPhase.warm, { scriptedInputP95Ms: 2, saveP95Ms: 3 });
  assert.equal(report.cells[0].baseline.totals.save.n, 20);
  assert.equal(report.cells[0].candidate.totals.save.n, 20);
  assert.deepEqual(original, fixture());
});

test('detects an added step or changed required field across both versions even when each version has identical OFF and ON flows', () => {
  for (const changed of [{ activations: 4 }, { requiredFields: ['F1', 'F3'] }, { confirmations: 2 }, { scriptedFieldFills: 6 }]) {
    const candidate = nextVersion();
    for (const cell of candidate.cells) for (const sample of cell.samples) Object.assign(sample, changed);
    assert.equal(summarizeRecordInput(candidate).status, 'descriptive_only');
    const report = compareRecordInputVersions(fixture(), candidate);
    assert.equal(report.status, 'hold');
    assert.equal(report.comparableCells, 0);
    for (const cell of report.cells) {
      assert.deepEqual(cell.reasons, ['different_inputs_or_operations']);
      assert.equal(cell.deltaFromBaseline, null);
      assert.equal(cell.deltaByPhase.cold, null);
    }
  }
});

test('holds changed trial, fixture, runner or test versions and rejects identical product versions', () => {
  const original = fixture();
  for (const changed of [{ runnerHash: '7'.repeat(64) }, { testCommit: '7'.repeat(40) }]) {
    const report = compareRecordInputVersions(original, { ...nextVersion(), ...changed });
    assert.equal(report.status, 'hold');
    assert.equal(report.comparableCells, 0);
  }
  for (const change of [
    c => { c.fixtureHash = '7'.repeat(64); },
    c => { c.environmentHash = '8'.repeat(64); },
    c => { c.samples.reverse(); },
  ]) {
    const candidate = nextVersion();
    candidate.cells.forEach(change);
    const report = compareRecordInputVersions(original, candidate);
    assert.equal(report.status, 'hold');
    assert.equal(report.comparableCells, 0);
  }
  assert.throws(() => compareRecordInputVersions(original, fixture()));
  assert.throws(() => compareRecordInputVersions(original, { ...nextVersion(), productTree: original.productTree }));
});

test('reports each version’s unsuccessful and missing cells, never using them in a timing delta', () => {
  const candidate = nextVersion();
  candidate.cells.splice(5, 1);
  const sample = candidate.cells[2].samples[0];
  Object.assign(sample, { result:'timeout', confirmToSuccessMs:null, verifiedWrite:false });
  const report = compareRecordInputVersions(fixture(), candidate);
  assert.equal(report.status, 'hold');
  assert.equal(report.comparableCells, 16);
  assert.equal(report.cells[2].candidate.totals.outcomes.timeout, 1);
  assert.ok(report.cells[2].reasons.includes('candidate_cell_held'));
  assert.equal(report.cells[2].deltaFromBaseline, null);
  assert.ok(report.cells[5].candidate.reasons.includes('missing_cell'));
  assert.equal(report.cells[5].deltaFromBaseline, null);
});

test('a cold phase with no observations stays missing rather than becoming a measured zero', () => {
  const baseline = fixture(), candidate = nextVersion();
  for (const packet of [baseline, candidate]) {
    for (const cell of packet.cells) cell.samples = cell.samples.filter(s => s.phase === 'warm');
  }
  const report = compareRecordInputVersions(baseline, candidate);
  assert.equal(report.status, 'descriptive_only');
  assert.equal(report.cells[0].deltaByPhase.cold, null);
  assert.deepEqual(report.cells[0].deltaByPhase.warm, { scriptedInputP95Ms:0, saveP95Ms:0 });
});

test('cross-version CLI compares only strict synthetic evidence and never emits raw input', () => {
  const path = fileURLToPath(new URL('../testing/record-input-matrix.mjs', import.meta.url));
  const input = { baseline: fixture(), candidate: nextVersion() };
  for (const [data, code] of [
    [input, 0], [{ ...input, candidate: { ...input.candidate, cells: [] } }, 2],
    [{ ...input, private: 'sensitive' }, 1],
  ]) {
    const result = spawnSync(process.execPath, [path, '--compare-versions'], { input: JSON.stringify(data), encoding:'utf8' });
    assert.equal(result.status, code);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive|private|F1/);
  }
});

test('first-stage gate requires 20 per cell, honors equality and compares only with matched OFF', () => {
  const p = fixture();
  assert.equal(decideStageOneSave(p).status, 'pass');
  const [off,on] = p.cells;
  for (const [n,delta] of [[382,50],[500,50],[510,51],[600,60],[609,60]]) {
    off.samples.forEach(s => { s.confirmToSuccessMs = n; });
    on.samples.forEach(s => { s.confirmToSuccessMs = n + delta; });
    assert.equal(decideStageOneSave(p).cells[1].status, 'pass');
    on.samples.forEach(s => { s.confirmToSuccessMs++; });
    assert.equal(decideStageOneSave(p).status, 'remeasure');
  }
  p.cells.forEach(c => { c.samples.pop(); });
  assert.equal(decideStageOneSave(p).status, 'hold');
});

test('a repeat is a new matched pair; an exceedance twice holds without averaging', () => {
  const p = fixture();
  p.cells[1].samples.forEach(s => { s.confirmToSuccessMs = 200; });
  const repeat = structuredClone(p);
  repeat.cells.length = 2;
  assert.equal(decideStageOneSave(p, repeat).status, 'hold');
  repeat.cells[0].samples.forEach(s => { s.confirmToSuccessMs = 150; });
  const decision = decideStageOneSave(p, repeat);
  assert.equal(decision.status, 'pass');
  assert.equal(decision.cells[1].firstRun.status, 'exceeded');
  assert.equal(decision.cells[1].secondRun.deltaMs, 50);
  repeat.cells.forEach(c => { c.samples[5].activations++; });
  assert.equal(decideStageOneSave(p, repeat).status, 'hold');
  repeat.runnerHash = 'f'.repeat(64);
  assert.throws(() => decideStageOneSave(p, repeat));
});

test('an incomplete single repeat holds instead of requesting a third measurement', () => {
  const first = fixture();
  for (const i of [1,2]) first.cells[i].samples.forEach(s => { s.confirmToSuccessMs = 200; });
  assert.equal(decideStageOneSave(first).status, 'remeasure');
  const path = fileURLToPath(new URL('../testing/record-input-matrix.mjs', import.meta.url));
  for (const present of [[], [0], [0,1], [1,2], [3,4,5]]) {
    const repeat = fixture();
    repeat.cells = present.map(i => repeat.cells[i]);
    const result = decideStageOneSave(first, repeat);
    assert.equal(result.status, 'hold');
    assert.ok(result.cells.every(c => c.status !== 'remeasure'));
    if (!present.includes(2)) assert.ok(result.cells[2].secondRun.reasons.includes('missing_cell'));
    if (!present.includes(0)) assert.ok(result.cells[1].secondRun.reasons.includes('off_unavailable'));
    if (present.includes(0) && present.includes(1)) assert.equal(result.cells[1].status, 'pass');
    const cli = spawnSync(process.execPath, [path, '--stage-one'], {
      input: JSON.stringify({ first, repeat }), encoding: 'utf8',
    });
    assert.equal(cli.status, 2);
    assert.deepEqual(JSON.parse(cli.stdout), result);
  }
});

test('a repeat cannot cure added inputs, failed writes, or an incomplete initial matrix', () => {
  const p = fixture();
  p.cells[1].samples[0].requiredFields.push('F7');
  p.cells[2].samples[2].verifiedWrite = false;
  p.cells.pop();
  const result = decideStageOneSave(p, fixture());
  assert.equal(result.status, 'hold');
  for (const i of [1,2,17]) assert.equal(result.cells[i].status, 'hold');
});
