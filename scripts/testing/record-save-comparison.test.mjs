import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessSaves } from './record-save-comparison.mjs';

function sample(mode, save, readback) {
  return {
    schemaVersion: 3, mode, timer: 'raf', timezone: 'Asia/Tokyo',
    project: 'chromium', viewport: { width: 1280, height: 720 }, activations: 'mouse clicks',
    n: 20, input: { start: '09:00' }, days: Array.from({ length: 20 }, (_, i) => i + 1),
    samples: Array.from({ length: 20 }, (_, i) => ({
      verifiedWrite: true, phase: i ? 'warm' : 'cold', activations: 3, scriptedFieldFills: 5,
      confirmToSuccessMs: save, confirmToReadbackMs: readback,
    })),
  };
}

test('nearest rank and equality at the larger of ten percent and 50 ms', () => {
  const first = sample('baseline', 100, 600);
  const next = sample('normal', 150, 660);
  next.samples[19].confirmToReadbackMs = 900;
  assert.equal(assessSaves(first, next).status, 'pass');
  assert.throws(() => assessSaves(first, next, first, next));
  next.samples[18].confirmToReadbackMs = 661;
  assert.equal(assessSaves(first, next).status, 'remeasure');
  assert.equal(assessSaves(first, next, first, next).status, 'hold');
  const again = assessSaves(first, next, first, sample('normal', 150, 640));
  assert.equal(again.status, 'pass');
  assert.deepEqual(again.repeat.map(row => row.metric), ['confirmToReadbackMs']);
});

test('unverified samples, extra actions or mismatched environment cannot pass', () => {
  const first = sample('baseline', 100, 600);
  const next = sample('normal', 110, 610);
  assert.throws(() => assessSaves(first, { ...next, project: 'mobile-chrome' }));
  next.samples[0].activations = 4;
  assert.throws(() => assessSaves(first, next));
  next.samples[0].activations = 3;
  next.samples[0].verifiedWrite = false;
  assert.throws(() => assessSaves(first, next));
});
