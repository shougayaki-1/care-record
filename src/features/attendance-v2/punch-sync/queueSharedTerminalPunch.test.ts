import { describe, expect, it } from 'vitest';
import { createSharedTerminalConfirmationState } from '../shared-terminal/manualConfirmation';
import { createPunchSyncLedger, reconcilePunchSync } from './offlinePunchReconciliation';
import { queueSharedTerminalPunch } from './queueSharedTerminalPunch';

const scope = { workspaceId: 'test-workspace', workerId: 'test-worker' };
const generation = {
  scope: { workspaceRef: scope.workspaceId, terminalRef: 'test-terminal' }, terminalGeneration: 'first',
};
const assignment = {
  state: 'active', workerRef: scope.workerId, assignmentRef: 'test-assignment', assignmentRevision: '1',
} as const;
const current = { ...generation, state: 'enabled', assignment } as const;
const initial = { terminal: createSharedTerminalConfirmationState(generation), ledger: createPunchSyncLedger(scope) };
const nine = Date.parse('2027-01-01T09:00:00+09:00');
const ten = Date.parse('2027-01-01T10:00:00+09:00');
const request = { ...generation, actionRef: 'test-event', sequence: 1, kind: 'clock_in', occurredAtMs: nine } as const;
const proof = { status: 'verified_manual_confirmation', confirmedAction: request, assignment } as const;
const punch = { eventId: request.actionRef, kind: request.kind, occurredAtMs: nine };

describe('shared terminal punch handoff (#297)', () => {
  it('X09 queues the 09:00 punch once and retains the first 10:00 receipt after an uncertain retry', () => {
    const extra = { ...request, coordinates: 'must-not-pass-through' };
    const queued = queueSharedTerminalPunch(initial, extra, current, { ...proof, confirmedAction: extra });
    expect(queued.status).toBe('queued');
    expect(queued.state.terminal.lastSequence).toBe(1);
    expect(queued.state.ledger.entries).toEqual([{ phase: 'queued', attempt: 0, punch }]);
    expect(queueSharedTerminalPunch(queued.state, request, current, proof)).toEqual({ status: 'held', state: queued.state });
    const begin = { scope, action: 'begin_attempt', eventId: punch.eventId, expectedAttempt: 0 } as const;
    const flight = reconcilePunchSync(queued.state.ledger, begin).ledger;
    const uncertain = reconcilePunchSync(flight, {
      scope, action: 'mark_failed', eventId: punch.eventId, attempt: 1, outcome: 'uncertain',
    }).ledger;
    const retry = { ...begin, expectedAttempt: 1 };
    expect(reconcilePunchSync(uncertain, { ...retry, scope: { ...scope, workerId: 'other' } }).status).toBe('out_of_scope');
    const retried = reconcilePunchSync(uncertain, retry).ledger;
    const receipt = { scope, action: 'acknowledge', punch, attempt: 2, originalRecordId: 'original', syncedAtMs: ten } as const;
    const accepted = reconcilePunchSync(retried, receipt).ledger;
    expect(reconcilePunchSync(accepted, receipt).ledger).toBe(accepted);
    expect(accepted.entries).toEqual([{
      punch, phase: 'acknowledged', attempt: 2, receipt: { originalRecordId: 'original', syncedAtMs: ten, clockReview: null },
    }]);
  });

  it('never consumes a terminal position for another worker or workspace, or after assignment revision', () => {
    for (const other of [{ ...scope, workerId: 'other' }, { ...scope, workspaceId: 'other' }]) {
      const state = { ...initial, ledger: createPunchSyncLedger(other) };
      expect(queueSharedTerminalPunch(state, request, current, proof)).toEqual({ status: 'held', state });
    }
    const changed = { ...current, assignment: { ...assignment, assignmentRevision: '2' } };
    expect(queueSharedTerminalPunch(initial, request, changed, proof)).toEqual({ status: 'held', state: initial });
    expect(queueSharedTerminalPunch(initial, request, current, null)).toEqual({ status: 'held', state: initial });
    expect(queueSharedTerminalPunch(initial, request, { ...generation, state: 'disabled' }, null))
      .toEqual({ status: 'fallback', method: 'ordinary_attendance', state: initial });
  });

  it('preserves both states when a queue already contains an identical or conflicting ID', () => {
    for (const occurredAtMs of [nine, nine + 1]) {
      const ledger = reconcilePunchSync(initial.ledger, { scope, action: 'enqueue', punch: { ...punch, occurredAtMs } }).ledger;
      const state = { ...initial, ledger };
      const result = queueSharedTerminalPunch(state, request, current, proof);
      expect(result.status).toBe('held');
      expect(result.state).toBe(state);
      expect(result.state.terminal.lastSequence).toBe(0);
    }
  });
});
