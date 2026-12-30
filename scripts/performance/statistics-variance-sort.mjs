// Offline comparison of the complete in-memory variance-row transformation.
// Pass the baseline module in a separate checkout of the release being compared.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { buildShiftVarianceRows as candidate } from '../../supabase/functions/_shared/statistics-aggregation.ts';

if (process.argv.length !== 3) {
  throw new Error('Usage: node scripts/performance/statistics-variance-sort.mjs BASELINE_STATISTICS_AGGREGATION_TS');
}
const { buildShiftVarianceRows: baseline } = await import(pathToFileURL(resolve(process.argv[2])).href);
const origin = Date.UTC(2026, 6, 1, 0, 0);
function fixture(size, order) {
  const rawShiftsWithLinks = [], rawReports = [];
  // Deterministic, repeatable timestamps; the dataset has tied start times.
  let seed = 937;
  for (let i = 0; i < size; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const slot = order === 'chronological' ? Math.floor(i * 1000 / size) : seed % 1000;
    const t = origin + slot * 60000;
    const times = { start_at: new Date(t).toISOString(), end_at: new Date(t + 3600000).toISOString() };
    const shift = { id: 's' + i, ...times, client_id: 'synthetic', clients: null, shift_staffs: [], report_shifts: [] };
    if (order === 'mixed' && i % 3 === 2) {
      rawReports.push({ id: 'r' + i, ...times, client_id: 'synthetic', clients: null, status: 'approved', report_values: [] });
    } else {
      if (order === 'mixed' && i % 3 === 1) shift.shift_segments = [{ id: 'g' + i, ...times, sort_order: 1 }];
      rawShiftsWithLinks.push(shift);
    }
  }
  return { rawShiftsWithLinks, rawReports, targetMonth: '2026-07' };
}
function quantiles(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = q => Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(4));
  return { p50_ms: pick(0.5), p95_ms: pick(0.95) };
}
for (const size of [0, 1, 100, 1000, 5000]) {
  for (const order of (size < 2 ? ['mixed'] : ['mixed', 'chronological'])) {
    const data = fixture(size, order);
    const implementations = [baseline, candidate], samples = [[], []];
    for (let pair = -3; pair < 30; pair++) {
      const results = [];
      for (const which of pair % 2 === 0 ? [0, 1] : [1, 0]) {
        const start = performance.now();
        results[which] = implementations[which](data);
        const ms = performance.now() - start;
        if (pair >= 0) samples[which].push(ms);
      }
      assert.equal(results[0].length, size);
      assert.deepEqual(results[0], results[1]);
    }
    console.log(JSON.stringify({ size, order, pairs: 30, baseline: quantiles(samples[0]), candidate: quantiles(samples[1]) }));
  }
}
