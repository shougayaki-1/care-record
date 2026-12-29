// Local-only model of the saved-event lookup in shifts/googleSync.ts.
// Index creation is included. Keep the first occurrence like Array.find.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

function repair(events, ids, indexed) {
  const index = new Map();
  if (indexed) {
    for (const event of events) if (event.id && !index.has(event.id)) index.set(event.id, event);
  }
  return ids.map(id => indexed ? index.get(id) : events.find(event => event.id === id));
}

for (const count of [1, 10, 100, 5000]) {
  const events = Array.from({ length: count }, (_, i) => ({ id: 'event-' + i, position: i }));
  const ids = events.map(event => event.id).reverse();
  if (count > 1) {
    events[count - 1].id = events[0].id; // one missing, one repeated
  }
  const samples = [[], []];
  for (let pair = 0; pair <= 30; pair++) {
    const results = [];
    for (const variant of pair % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      results[variant] = repair(events, ids, variant);
      if (pair) samples[variant].push(performance.now() - start);
    }
    assert.deepEqual(results[0], results[1]);
    assert.equal(results[1].at(-1).position, 0);
    if (count > 1) assert.equal(results[1][0], undefined);
  }
  const stats = samples.map(times => {
    times.sort((a,b) => a-b);
    return { n: times.length, p50: times[14], p95: times[28] };
  });
  console.log(JSON.stringify({ count, find: stats[0], firstById: stats[1] }));
}
