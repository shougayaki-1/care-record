// #282: compare existing isolated submission observations. No collection, network or DB access.
import { pathToFileURL } from 'node:url';

const cases = ['standard', 'direct', 'allowance_shortfall'];
const devices = ['desktop', 'mobile_emulation'];
const modes = ['off', 'comparison', 'stopped'];
const outcomes = ['ok', 'failed', 'conflict', 'timeout', 'unknown'];
const phases = ['cold', 'warm'];
const maxBytes = 4 * 1024 * 1024;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;

function check(condition) {
  if (!condition) throw new Error('Invalid synthetic record-input evidence');
}

function exact(value, fields) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key)));
}

function validateAttempt(row) {
  exact(row, ['phase', 'retry', 'result', 'requiredFields', 'activations', 'confirmations', 'scriptedFieldFills',
    'scriptedInputMs', 'confirmToSuccessMs', 'verifiedWrite', 'v2Actions', 'v2Rpcs', 'v2Receipts']);
  check(phases.includes(row.phase) && outcomes.includes(row.result)
    && typeof row.retry === 'boolean' && typeof row.verifiedWrite === 'boolean');
  const ok = row.result === 'ok';
  check([row.activations, row.confirmations, row.scriptedFieldFills, row.scriptedInputMs,
    row.v2Actions, row.v2Rpcs, row.v2Receipts].every(n => count(n) || (!ok && n === null)));
  check(ok ? count(row.confirmToSuccessMs) && row.confirmations > 0 && row.activations >= row.confirmations
    : row.confirmToSuccessMs === null);
  // Stable opaque aliases, never labels, entered values, identities, or raw template fields.
  const ids = row.requiredFields;
  check((!ok && ids === null) || (Array.isArray(ids) && new Set(ids).size === ids.length
    && ids.every(id => typeof id === 'string' && /^F[1-9][0-9]{0,5}$/.test(id))));
}

function validateCell(cell) {
  exact(cell, ['scenario', 'device', 'mode', 'fixtureHash', 'environmentHash', 'modeVerified',
    'fixtureVerified', 'samples']);
  check(cases.includes(cell.scenario) && devices.includes(cell.device) && modes.includes(cell.mode)
    && digest(cell.fixtureHash) && digest(cell.environmentHash)
    && typeof cell.modeVerified === 'boolean' && typeof cell.fixtureVerified === 'boolean'
    && Array.isArray(cell.samples));
  cell.samples.forEach(validateAttempt);
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = p => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { n: sorted.length, p50Ms: rank(0.5), p95Ms: rank(0.95) };
}

function range(values) {
  const observed = values.filter(n => n !== null);
  return observed.length ? { min: Math.min(...observed), max: Math.max(...observed) } : null;
}

function describe(samples) {
  const successes = samples.filter(s => s.result === 'ok');
  return {
    attempts: samples.length,
    outcomes: Object.fromEntries(outcomes.map(result => [result, samples.filter(s => s.result === result).length])),
    retries: samples.filter(s => s.retry).length,
    requiredCount: range(samples.map(s => s.requiredFields?.length ?? null)),
    activations: range(samples.map(s => s.activations)),
    confirmations: range(samples.map(s => s.confirmations)),
    scriptedFieldFills: range(samples.map(s => s.scriptedFieldFills)),
    scriptedInput: distribution(successes.map(s => s.scriptedInputMs)),
    save: distribution(successes.map(s => s.confirmToSuccessMs)),
  };
}

function reasonsFor(cell) {
  if (!cell) return ['missing_cell'];
  const issues = [];
  if (!cell.fixtureVerified) issues.push('fixture_unverified');
  if (!cell.modeVerified) issues.push('mode_unverified');
  if (!cell.samples.length) issues.push('no_samples');
  if (cell.samples.some(s => s.result !== 'ok')) issues.push('unsuccessful_attempt');
  if (cell.samples.some(s => s.retry)) issues.push('retry');
  if (cell.samples.some(s => !s.verifiedWrite)) issues.push('write_unverified');
  if (cell.mode === 'off' && cell.samples.some(s => s.v2Actions !== 0 || s.v2Rpcs !== 0 || s.v2Receipts !== 0)) {
    issues.push('off_not_idle');
  }
  return issues;
}

function controls(s) {
  return JSON.stringify([s.requiredFields && [...s.requiredFields].sort(), s.activations, s.confirmations, s.scriptedFieldFills]);
}

function compare(cell, baseline, all) {
  const reasons = reasonsFor(cell);
  if (reasonsFor(baseline).length) reasons.push('off_unavailable');
  // The same scenario must use one fixture on both devices; the same device
  // must retain its environment. Never relabel one fixture as a different case.
  if (cell && all.some(peer =>
    (peer.scenario === cell.scenario) !== (peer.fixtureHash === cell.fixtureHash)
    || (peer.device === cell.device) !== (peer.environmentHash === cell.environmentHash))) {
    reasons.push('different_conditions');
  }
  if (cell && baseline) {
    if (cell.samples.length !== baseline.samples.length || cell.samples.some((s, i) => s.phase !== baseline.samples[i].phase)) {
      reasons.push('different_trial_plan');
    } else if (cell.samples.some((s, i) => controls(s) !== controls(baseline.samples[i]))) {
      reasons.push('different_inputs_or_operations');
    }
  }
  const totals = describe(cell?.samples ?? []);
  const reference = describe(baseline?.samples ?? []);
  return {
    reasons, totals,
    byPhase: Object.fromEntries(phases.map(phase => [phase, describe((cell?.samples ?? []).filter(s => s.phase === phase))])),
    deltaFromOff: reasons.length ? null : {
      scriptedInputP95Ms: totals.scriptedInput.p95Ms - reference.scriptedInput.p95Ms,
      saveP95Ms: totals.save.p95Ms - reference.save.p95Ms,
    },
  };
}

export function summarizeRecordInput(packet) {
  exact(packet, ['version', 'dataset', 'productCommit', 'productTree', 'testCommit', 'runnerHash', 'timezone', 'cells']);
  check(packet.version === 1 && packet.dataset === 'synthetic-local' && packet.timezone === 'Asia/Tokyo'
    && [packet.productCommit, packet.productTree, packet.testCommit].every(sha) && digest(packet.runnerHash)
    && Array.isArray(packet.cells) && packet.cells.length <= cases.length * devices.length * modes.length);
  const index = new Map();
  for (const cell of packet.cells) {
    validateCell(cell);
    const key = [cell.scenario, cell.device, cell.mode].join(':');
    check(!index.has(key));
    index.set(key, cell);
  }
  const cells = [];
  for (const scenario of cases) for (const device of devices) {
    const baseline = index.get([scenario, device, 'off'].join(':'));
    for (const mode of modes) {
      const cell = index.get([scenario, device, mode].join(':'));
      const result = compare(cell, baseline, packet.cells);
      cells.push({ scenario, device, mode, ...result });
    }
  }
  return {
    productCommit: packet.productCommit, productTree: packet.productTree, testCommit: packet.testCommit,
    status: cells.every(cell => !cell.reasons.length) ? 'descriptive_only' : 'hold',
    cells,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 2);
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      check(size <= maxBytes);
      chunks.push(chunk);
    }
    const report = summarizeRecordInput(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    console.log(JSON.stringify(report, null, 2));
    if (report.status === 'hold') process.exitCode = 2;
  } catch {
    console.error('Invalid synthetic record-input evidence. See docs/audits/record-input-baseline.md.');
    process.exitCode = 1;
  }
}
