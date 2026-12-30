import { describe, expect, it } from 'vitest';
import { createPunchSyncLedger, reconcilePunchSync, type PunchSyncLedger } from './offlinePunchReconciliation';
import { projectPunchSyncReadback } from './projectPunchSyncReadback';

const scope = { workspaceId: 'synthetic-workspace', workerId: 'synthetic-worker' };
const punch = { eventId: 'synthetic-event', kind: 'clock_in', occurredAtMs: Date.UTC(2027, 0, 1, 0) + 123 } as const;
const initial = () => createPunchSyncLedger(scope);
const queued = () => reconcilePunchSync(initial(), { scope, action: 'enqueue', punch }).ledger;
const flight = () => reconcilePunchSync(queued(), { scope, action: 'begin_attempt', eventId: punch.eventId, expectedAttempt: 0 }).ledger;

function visible(ledger: PunchSyncLedger) {
  const result = projectPunchSyncReadback(ledger);
  if (result.state !== 'snapshot') throw Error('Expected snapshot');
  return result.rows;
}

describe('punch sync readback', () => {
  it('distinguishes unavailable from empty and unacknowledged', () => {
    expect(projectPunchSyncReadback(null)).toEqual({ state: 'unavailable' });
    expect(projectPunchSyncReadback(initial())).toEqual({ state: 'snapshot', rows: [] });
    expect(visible(queued())).toEqual([{ kind: 'clock_in', occurredAt: '2027/01/01 09:00:00.123',
      receivedAt: null, phase: 'queued', clockDiscrepancy: false }]);
    expect(visible(flight())[0]).toMatchObject({ phase: 'in_flight', receivedAt: null });
  });

  it.each(['uncertain', 'manual_review'] as const)('does not invent an acceptance timestamp for %s', outcome => {
    const failed = reconcilePunchSync(flight(), { scope, action: 'mark_failed', eventId: punch.eventId, attempt: 1, outcome }).ledger;
    expect(visible(failed)[0]).toMatchObject({ phase: outcome === 'uncertain' ? 'retryable' : 'review_required', receivedAt: null });
  });

  it('shows the single original timestamp and first acceptance separately after a repeated acknowledgment', () => {
    const receipt = { scope, action: 'acknowledge', punch, attempt: 1,
      originalRecordId: 'synthetic-original', syncedAtMs: Date.UTC(2027, 0, 1, 1) } as const;
    const received = reconcilePunchSync(flight(), receipt).ledger;
    const repeat = reconcilePunchSync(received, receipt).ledger;
    expect(visible(repeat)).toEqual([{ kind: 'clock_in', occurredAt: '2027/01/01 09:00:00.123',
      receivedAt: '2027/01/01 10:00:00', phase: 'acknowledged', clockDiscrepancy: false }]);
    expect(visible(received)).toEqual(visible(repeat));
  });

  it('keeps both dates across midnight and preserves an indicated clock discrepancy', () => {
    const midnight = { ...punch, occurredAtMs: Date.UTC(2027, 0, 1, 15) };
    const entry = { punch: midnight, phase: 'acknowledged', attempt: 1,
      receipt: { originalRecordId: 'example', syncedAtMs: midnight.occurredAtMs - 1,
        clockReview: 'receipt_precedes_punch' } } as const;
    expect(visible({ scope, entries: [entry] })).toEqual([{ kind: 'clock_in', occurredAt: '2027/01/02 00:00:00',
      receivedAt: '2027/01/01 23:59:59.999', phase: 'acknowledged', clockDiscrepancy: true }]);
  });

  it('leaves a nonrepresentable timestamp unavailable rather than crashing or substituting another time', () => {
    expect(visible({ scope, entries: [{ punch: { ...punch, occurredAtMs: Number.MAX_SAFE_INTEGER },
      phase: 'queued', attempt: 0 }] })[0].occurredAt).toBeNull();
  });
});
