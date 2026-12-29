// Local model of the task queue in shifts/generation.ts. No database or Action.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

async function measure(patterns, existing, lazy, fail) {
  const initial = process.memoryUsage().heapUsed;
  let peak = initial, pending = 0, active = 0, maximum = 0;
  const sample = () => { peak = Math.max(peak, process.memoryUsage().heapUsed); };
  const start = performance.now();
  const saved = new Set(existing);
  const afterExisting = performance.now();
  const input = patterns.slice();
  const read = performance.now();
  function* prepare() {
    for (const row of input) {
      if (saved.has(row.key)) continue;
      const payload = { ...row, segments: [...row.segments] };
      yield async () => {
        maximum = Math.max(maximum, ++active);
        await Promise.resolve();
        active--;
        if (payload.key === fail) throw new Error('synthetic failure');
        saved.add(payload.key);
        return payload.key;
      };
    }
  }
  const tasks = lazy ? prepare() : [...prepare()];
  pending = lazy ? 0 : tasks.length;
  const ready = performance.now();
  sample();
  const batches = [];
  const results = [];
  let batch = [];
  async function flush() {
    const then = performance.now();
    pending = Math.max(pending, batch.length);
    results.push(...await Promise.allSettled(batch.map(task => task())));
    batches.push(performance.now() - then);
    batch = [];
    sample();
  }
  for (const task of tasks) {
    batch.push(task);
    if (batch.length === 10) await flush();
  }
  if (batch.length) await flush();
  const beforeSummary = performance.now();
  const failed = results.filter(result => result.status === 'rejected').length;
  const done = performance.now();
  return { saved, failed, maximum, pending, heap: peak - initial,
    existingRead: afterExisting - start, patternRead: read - afterExisting,
    prepare: ready - read, dispatch: beforeSummary - ready,
    finish: done - beforeSummary, batches, elapsed: done - start };
}

for (const n of [0, 1, 9, 10, 11, 100, 1000]) {
  const patterns = Array.from({ length: n }, (_, i) => ({
    key: '2028-02-29/' + i, start: '2028-02-29T23:30+09:00',
    end: '2028-03-01T00:30+09:00', segments: [i],
  }));
  const samples = [[], []];
  for (let pair = 0; pair <= 30; pair++) {
    const results = [];
    for (const mode of pair % 2 ? [1, 0] : [0, 1]) {
      const result = await measure(patterns, [], mode);
      results[mode] = result.saved;
      assert.equal(result.maximum, Math.min(n, 10));
      assert.equal(result.failed, 0);
      assert.equal(result.saved.size, n);
      assert.equal(result.batches.length, Math.ceil(n / 10));
      assert.deepEqual([...result.saved], patterns.map(row => row.key));
      if (pair) samples[mode].push(result);
    }
    assert.deepEqual(results[1], results[0]);
  }
  if (n > 1) {
    for (const mode of [0, 1]) {
      const partial = await measure(patterns, [patterns[0].key], mode, patterns[1].key);
      assert.equal(partial.failed, 1);
      assert.equal(partial.saved.size, n - 1);
      assert.deepEqual([...partial.saved], patterns.filter((_, i) => i !== 1).map(row => row.key));
      const retry = await measure(patterns, partial.saved, mode);
      assert.equal(retry.saved.size, n);
      assert.deepEqual(retry.saved, new Set(patterns.map(row => row.key)));
      assert.equal(retry.maximum, 1);
      assert.deepEqual((await measure(patterns, retry.saved, mode)).batches, []);
    }
  }
  const stats = samples.map(runs => {
    const summary = {};
    for (const key of ['elapsed', 'heap', 'existingRead', 'patternRead', 'prepare', 'dispatch', 'finish', 'pending', 'maximum']) {
      const sorted = runs.map(r => r[key]).sort((a,b) => a-b);
      summary[key] = { p50: sorted[14], p95: sorted[28], max: sorted[29] };
    }
    const batchTimes = runs.flatMap(r => r.batches).sort((a,b) => a-b);
    return { ...summary, batches: batchTimes.length / runs.length,
      batchP95: batchTimes[Math.ceil(batchTimes.length * 0.95) - 1] ?? null };
  });
  console.log(JSON.stringify({ n, eager: stats[0], lazy: stats[1] }));
}
