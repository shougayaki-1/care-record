import { restorePendingPunch } from './restorePendingPunch';
import { describe, expect, it } from 'vitest';
import { createPunchSyncLedger, reconcilePunchSync } from './offlinePunchReconciliation';

type Command = Parameters<typeof reconcilePunchSync>[1];
type Punch = Extract<Command, { action: 'enqueue' }>['punch'];
const scope = { workspaceId: 'test-workspace', workerId: 'test-worker' } as const;
const nine = Date.UTC(2027, 0, 1, 0); // 09:00 JST
const ten = Date.UTC(2027, 0, 1, 1); // 10:00 JST
const punch: Punch = { eventId: 'event-1', kind: 'clock_in', occurredAtMs: nine };
const later: Punch = { eventId: 'event-2', kind: 'clock_out', occurredAtMs: nine + 30_000 };

const enqueue = (event: Punch = punch) => ({ scope, action: 'enqueue', punch: event } as const);
const begin = (event: Punch = punch, expectedAttempt = 0) =>
  ({ scope, action: 'begin_attempt', eventId: event.eventId, expectedAttempt } as const);
const acknowledge = (event: Punch = punch, attempt = 1, originalRecordId = 'original-' + event.eventId) =>
  ({ scope, action: 'acknowledge', punch: event, attempt, originalRecordId, syncedAtMs: ten } as const);
const fail = (event: Punch = punch, attempt = 1, outcome: 'uncertain' | 'manual_review' = 'uncertain') =>
  ({ scope, action: 'mark_failed', eventId: event.eventId, attempt, outcome } as const);

function queued() {
  return reconcilePunchSync(createPunchSyncLedger(scope), enqueue()).ledger;
}

describe('offline punch reconciliation (#297)', () => {
  it('keeps the 09:00 punch and first 10:00 acceptance separately across repeated enqueue and ack (X09)', () => {
    const initial = queued();
    expect(reconcilePunchSync(initial, enqueue())).toEqual({ status: 'unchanged', ledger: initial });
    const flight = reconcilePunchSync(initial, begin()).ledger;
    expect(reconcilePunchSync(flight, begin())).toEqual({ status: 'unchanged', ledger: flight });
    const complete = reconcilePunchSync(flight, acknowledge());
    expect(complete.status).toBe('applied');
    expect(complete.ledger.entries).toEqual([{
      punch, phase: 'acknowledged', attempt: 1,
      receipt: { originalRecordId: 'original-event-1', syncedAtMs: ten, clockReview: null },
    }]);
    expect(reconcilePunchSync(complete.ledger, acknowledge())).toEqual({ status: 'unchanged', ledger: complete.ledger });
    expect(reconcilePunchSync(complete.ledger, enqueue())).toEqual({ status: 'unchanged', ledger: complete.ledger });
    expect(reconcilePunchSync(complete.ledger, { ...acknowledge(), syncedAtMs: ten + 1 }))
      .toEqual({ status: 'conflict', ledger: complete.ledger });
    expect(initial.entries[0].phase).toBe('queued');
  });

  it('retries an uncertain attempt with the same event and never lets its late callbacks settle a new attempt', () => {
    const flight = reconcilePunchSync(queued(), begin()).ledger;
    const uncertain = reconcilePunchSync(flight, fail()).ledger;
    expect(reconcilePunchSync(uncertain, fail())).toEqual({ status: 'unchanged', ledger: uncertain });
    expect(reconcilePunchSync(uncertain, begin())).toEqual({ status: 'stale', ledger: uncertain });

    const retried = reconcilePunchSync(uncertain, begin(punch, 1)).ledger;
    expect(retried.entries[0]).toMatchObject({ punch, phase: 'in_flight', attempt: 2 });
    expect(reconcilePunchSync(retried, begin(punch, 1))).toEqual({ status: 'unchanged', ledger: retried });
    for (const stale of [acknowledge(punch, 1), fail(punch, 1), fail(punch, 1, 'manual_review')]) {
      expect(reconcilePunchSync(retried, stale)).toEqual({ status: 'stale', ledger: retried });
    }
    const complete = reconcilePunchSync(retried, acknowledge(punch, 2)).ledger;
    expect(complete.entries[0]).toMatchObject({ phase: 'acknowledged', attempt: 2, punch });
    expect(reconcilePunchSync(complete, begin(punch, 2))).toEqual({ status: 'stale', ledger: complete });
  });

  it('lets a later manual-review response supersede uncertainty for the same attempt only', () => {
    const flight = reconcilePunchSync(queued(), begin()).ledger;
    const uncertain = reconcilePunchSync(flight, fail()).ledger;
    const escalated = reconcilePunchSync(uncertain, fail(punch, 1, 'manual_review'));
    expect(escalated.status).toBe('applied');
    expect(escalated.ledger.entries[0]).toMatchObject({ phase: 'review_required', attempt: 1, punch });
    const held = escalated.ledger;
    expect(reconcilePunchSync(held, fail(punch, 1, 'manual_review'))).toEqual({ status: 'unchanged', ledger: held });
    for (const wouldDowngrade of [fail(punch, 1), begin(punch, 1), acknowledge()]) {
      expect(reconcilePunchSync(held, wouldDowngrade)).toEqual({ status: 'stale', ledger: held });
    }
  });

  it('a late ack can settle the uncertain attempt before retry; relabeling its punch cannot', () => {
    const flight = reconcilePunchSync(queued(), begin()).ledger;
    const uncertain = reconcilePunchSync(flight, fail()).ledger;
    const mismatched = { ...punch, occurredAtMs: nine + 1 };
    expect(reconcilePunchSync(uncertain, acknowledge(mismatched))).toEqual({ status: 'conflict', ledger: uncertain });
    const completed = reconcilePunchSync(uncertain, acknowledge()).ledger;
    expect(completed.entries[0]).toMatchObject({ phase: 'acknowledged', punch });
    expect(reconcilePunchSync(completed, begin(punch, 1))).toEqual({ status: 'stale', ledger: completed });
  });

  it('settles out-of-order events independently and rejects using one original record ID for two events', () => {
    const secondQueued = reconcilePunchSync(queued(), enqueue(later)).ledger;
    const firstFlight = reconcilePunchSync(secondQueued, begin()).ledger;
    const bothFlight = reconcilePunchSync(firstFlight, begin(later)).ledger;
    const secondDone = reconcilePunchSync(bothFlight, acknowledge(later)).ledger;
    expect(secondDone.entries[0]).toBe(bothFlight.entries[0]);
    expect(secondDone.entries[1]).toMatchObject({ punch: later, phase: 'acknowledged' });
    expect(reconcilePunchSync(secondDone, acknowledge(punch, 1, 'original-event-2')))
      .toEqual({ status: 'conflict', ledger: secondDone });
    const bothDone = reconcilePunchSync(secondDone, acknowledge()).ledger;
    expect(bothDone.entries[1]).toBe(secondDone.entries[1]);
    expect(bothDone.entries.map(entry => entry.punch.eventId)).toEqual(['event-1', 'event-2']);
    expect(bothDone.entries.map(entry => entry.phase)).toEqual(['acknowledged', 'acknowledged']);
  });

  it('does not infer authorization or overwrite originals on duplicate ID, foreign scope, or unknown response', () => {
    const initial = queued();
    expect(reconcilePunchSync(initial, enqueue({ ...punch, kind: 'clock_out' })))
      .toEqual({ status: 'conflict', ledger: initial });
    expect(reconcilePunchSync(initial, acknowledge(later))).toEqual({ status: 'unknown_event', ledger: initial });
    for (const foreign of [{ ...scope, workerId: 'other-worker' }, { ...scope, workspaceId: 'other-workspace' }]) {
      expect(reconcilePunchSync(initial, { ...begin(), scope: foreign })).toEqual({ status: 'out_of_scope', ledger: initial });
      expect(reconcilePunchSync(initial, { ...acknowledge(), scope: foreign })).toEqual({ status: 'out_of_scope', ledger: initial });
    }
    const pending = reconcilePunchSync(initial, begin()).ledger;
    const held = reconcilePunchSync(pending, fail(punch, 1, 'manual_review')).ledger;
    expect(held.entries[0]).toMatchObject({ phase: 'review_required', punch });
    expect(reconcilePunchSync(held, begin(punch, 1))).toEqual({ status: 'stale', ledger: held });
    expect(reconcilePunchSync(held, acknowledge())).toEqual({ status: 'stale', ledger: held });
  });

  it('preserves a clock discrepancy for review rather than rejecting or silently rewriting the punch', () => {
    const flight = reconcilePunchSync(queued(), begin()).ledger;
    expect(reconcilePunchSync(flight, { ...acknowledge(), syncedAtMs: NaN })).toEqual({ status: 'invalid', ledger: flight });
    const result = reconcilePunchSync(flight, { ...acknowledge(), syncedAtMs: nine - 60_000 });
    expect(result.ledger.entries[0]).toMatchObject({
      punch: { occurredAtMs: nine }, phase: 'acknowledged',
      receipt: { syncedAtMs: nine - 60_000, clockReview: 'receipt_precedes_punch' },
    });
  });
});

it('X09 recovers an interrupted request without accepting a device-supplied receipt or location', () => {
  const flight = reconcilePunchSync(queued(), begin()).ledger;
  const recovered = restorePendingPunch(scope, JSON.parse(JSON.stringify(flight)));
  if (!recovered) throw Error();
  const second = reconcilePunchSync(recovered, begin(punch, 1)).ledger;
  const done = reconcilePunchSync(second, acknowledge(punch, 2)).ledger;
  expect(done.entries).toMatchObject([{ punch, phase: 'acknowledged', receipt: { syncedAtMs: ten } }]);
  expect(restorePendingPunch(scope, done)).toBeNull();
  expect(restorePendingPunch({ ...scope, workerId: 'other' }, flight)).toBeNull();
  expect(restorePendingPunch(scope, { scope, entries: [{ ...flight.entries[0], punch: { ...punch, latitude: 1 } }] })).toBeNull();
});
