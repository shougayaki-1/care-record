import assert from 'node:assert/strict';
import test from 'node:test';
import { hasRecentCollection, isRecentCompletedMonitorRun } from './monitor-run-evidence.mjs';

const now = Date.parse('2026-10-27T02:10:00Z');
const run = { id: 400, event: 'schedule', head_branch: 'main', status: 'completed', created_at: '2026-10-27T02:06:10Z' };
const step = {
  name: 'Collect counts and deliver pending alerts', status: 'completed', conclusion: 'success',
  started_at: '2026-10-27T02:06:33Z', completed_at: '2026-10-27T02:06:44Z',
};
const job = {
  name: 'monitor (production)', run_id: 400, status: 'completed', conclusion: 'success',
  started_at: '2026-10-27T02:06:28Z', completed_at: '2026-10-27T02:06:47Z', steps: [step],
};

test('verifies the 20-minute completed main-run envelope', () => {
  assert.equal(isRecentCompletedMonitorRun(run, now), true);
  assert.equal(isRecentCompletedMonitorRun({ ...run, created_at: '2026-10-27T01:50:00Z' }, now), true);
  for (const changes of [
    { created_at: '2026-10-27T01:49:59Z' }, { created_at: '2026-10-27T02:10:01Z' },
    { created_at: null }, { head_branch: 'other' }, { status: 'in_progress' },
    { event: 'pull_request' }, { id: 0 },
  ]) assert.equal(isRecentCompletedMonitorRun({ ...run, ...changes }, now), false);
});

test('requires that the same run and environment actually completed collection', () => {
  assert.equal(hasRecentCollection(run, [job], 'production', now), true);
  assert.equal(hasRecentCollection(run, [job], 'staging', now), false);
  for (const changes of [
    { run_id: 401 }, { status: 'in_progress' }, { conclusion: 'failure' },
    { started_at: '2026-10-27T02:06:00Z' }, { completed_at: '2026-10-27T02:10:01Z' }, { steps: [] },
  ]) assert.equal(hasRecentCollection(run, [{ ...job, ...changes }], 'production', now), false);
});

test('rejects skipped, future, missing and out-of-order step evidence but accepts an honest offset', () => {
  for (const changes of [
    { status: 'queued' }, { conclusion: 'skipped' }, { completed_at: null },
    { completed_at: '2026-10-27T02:06:10Z' }, { completed_at: '2026-10-27T02:06:48Z' },
  ]) assert.equal(hasRecentCollection(run, [{ ...job, steps: [{ ...step, ...changes }] }], 'production', now), false);
  const withOffset = { ...step, completed_at: '2026-10-26T18:06:44.000-08:00' };
  assert.equal(hasRecentCollection(run, [{ ...job, steps: [withOffset] }], 'production', now), true);
});

test('does not normalize a nonexistent date into recent evidence', () => {
  const observed = Date.parse('2026-12-01T02:10:00Z');
  const validRun = { ...run, created_at: '2026-12-01T02:06:10Z' };
  const validStep = { ...step, started_at: '2026-12-01T02:06:33Z', completed_at: '2026-12-01T02:06:44Z' };
  const validJob = { ...job, started_at: '2026-12-01T02:06:28Z', completed_at: '2026-12-01T02:06:47Z', steps: [validStep] };
  assert.equal(hasRecentCollection(validRun, [validJob], 'production', observed), true);
  assert.equal(isRecentCompletedMonitorRun({ ...validRun, created_at: '2026-11-31T02:06:10Z' }, observed), false);
  assert.equal(hasRecentCollection(validRun, [{ ...validJob,
    steps: [{ ...validStep, completed_at: '2026-11-31T02:06:44+00:00' }],
  }], 'production', observed), false);
});
