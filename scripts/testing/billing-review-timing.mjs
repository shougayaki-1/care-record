// Node 24. In-memory fixtures only. Does not load the Edge entrypoint.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { reviewBillingRecords } from '../../supabase/functions/_shared/billing-record-review.ts';

const template = [{ id: 'note', label: '記録', type: 'text', required: true }];
const dates = { start_at: '2026-10-29T01:00:00Z', end_at: '2026-10-29T02:00:00Z' };

async function measure(count, scenario, cap) {
  const records = Array.from({ length: count }, (_, i) => ({
    id: String(i), service_date: '2026-10-29', status: i % 4 ? 'approved' : 'pending',
  }));
  let active = 0, peak = 0, corrected = false;
  const starts = [], queue = [], pending = [];
  async function read(id) {
    if (active >= cap) await new Promise(resolve => queue.push(resolve));
    starts.push(id);
    peak = Math.max(peak, ++active);
    const note = id === '19' ? (corrected ? '訂正済み' : '') : (Number(id) % 3 ? '合成' : '');
    try {
      await wait(scenario === 'slow' && id === '2' ? 12 : 2);
      if (scenario === 'correction' && id === '0') corrected = true;
      if (scenario === 'missing' && id === '2') return null;
      if (scenario === 'failure' && id === '2') throw new Error('mock failure');
      return {
        record_id: id, service_date: '2026-10-29', ...dates,
        values: { note, service_time: '1', _helpers: ['helper'], travel_expenses: [{ amount_yen: 0 }] },
        template, actual_staff_count: 1, linked_shift_count: 1,
        shift: { id: 'plan-' + id, ...dates, client_matches: true, status: 'published' },
      };
    } finally {
      active--;
      queue.shift()?.();
    }
  }
  const start = performance.now();
  let result;
  try {
    result = await reviewBillingRecords({ records, has_more: false, limit: 20, offset: 0 }, id => {
      const task = read(id);
      pending.push(task);
      return task;
    }, template);
  } catch (error) {
    result = { error: error.message };
  }
  const ms = performance.now() - start;
  // Promise.all can fail before sibling reads finish. Drain them before the next trial.
  await Promise.allSettled(pending);
  assert.deepEqual(starts, records.map(r => r.id));
  assert.equal(peak, Math.min(cap, count));
  if (scenario === 'failure') assert.deepEqual(result, { error: 'mock failure' });
  else if (scenario === 'missing') assert.deepEqual(result, { error: '記録を再確認できませんでした。もう一度お試しください。' });
  else {
    assert.equal(result.scanned, count);
    assert.deepEqual(result.records.map(r => r.record_id),
      records.filter((r, i) => i % 4 === 0 || i % 3 === 0 || (i === 19 && !(scenario === 'correction' && cap < count))).map(r => r.id));
  }
  return { result, ms, peak, starts: starts.length };
}

function summarize(rows) {
  const sorted = rows.map(r => r.ms).sort((a, b) => a - b);
  const quantile = p => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(3);
  return { starts: rows[0].starts, peak: rows[0].peak, errors: rows.filter(r => r.result.error).length,
    p50: quantile(0.5), p95: quantile(0.95) };
}
for (const scenario of ['ordinary', 'failure', 'missing', 'slow', 'correction']) {
  for (const count of scenario === 'ordinary' ? [0, 1, 10, 20] : [20]) {
    const baseline = [], candidate = [];
    let differences = 0;
    for (let i = -2; i < 30; i++) {
      for (const cap of i % 2 ? [4, 20] : [20, 4]) {
        const sample = await measure(count, scenario, cap);
        if (i >= 0) (cap === 4 ? candidate : baseline).push(sample);
      }
      if (i >= 0 && !isDeepStrictEqual(baseline[i].result, candidate[i].result)) differences++;
    }
    assert.equal(differences, scenario === 'correction' ? 30 : 0);
    const current = summarize(baseline), limited = summarize(candidate);
    console.log(JSON.stringify({ scenario, count, current, limited, delta95: +(limited.p95 - current.p95).toFixed(3), differences }));
  }
}
