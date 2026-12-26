import { describe, expect, it } from 'vitest';
import { createPunchSyncLedger, reconcilePunchSync } from '../punch-sync/offlinePunchReconciliation';
import { confirmCardAssistedAction as confirm } from './cardEvidence';
import { createSharedTerminalConfirmationState } from './manualConfirmation';

const scope = { workspaceRef: 'workspace-A', terminalRef: 'terminal-A' };
const generation = { scope, terminalGeneration: 'terminal-generation-1' };
const initial = createSharedTerminalConfirmationState(generation);
const assignment = { state: 'active', workerRef: 'worker-A', assignmentRef: 'assignment-A', assignmentRevision: 'rev-1' } as const;
const terminal = { ...generation, state: 'enabled', assignment } as const;
const request = {
  ...generation, actionRef: 'action-1', sequence: 1, kind: 'clock_in', occurredAtMs: Date.parse('2027-02-01T09:00:00+09:00'),
} as const;
const manual = { status: 'verified_manual_confirmation', confirmedAction: request, assignment } as const;
const issue = { workspaceRef: scope.workspaceRef, issueGeneration: 'issue-1', assignment };
const current = { ...issue, status: 'active' } as const;
const read = { ...issue, status: 'observed', action: request } as const;
const held = { status: 'held', state: initial };

describe('synthetic card-assisted manual confirmation (#309)', () => {
  it('returns only the original action and terminal position; a second read cannot advance it', () => {
    const first = confirm(initial, request, terminal, manual, read, current);
    if (first.status !== 'candidate') throw new Error('Expected a candidate');
    expect(first).toEqual({
      status: 'candidate',
      action: { actionRef: 'action-1', sequence: 1, kind: 'clock_in', occurredAtMs: request.occurredAtMs },
      state: { ...generation, lastSequence: 1, used: [{ actionRef: 'action-1', sequence: 1 }] },
    });
    expect(confirm(first.state, request, terminal, manual, read, current))
      .toEqual({ status: 'held', reason: 'duplicate_action', state: first.state });
  });

  it('keeps one 09:00 event after an uncertain response and a retry at 10:00 in the #297 ledger (X09)', () => {
    const confirmed = confirm(initial, request, terminal, manual, read, current);
    if (confirmed.status !== 'candidate') throw new Error('Expected a candidate');
    const queueScope = { workspaceId: scope.workspaceRef, workerId: assignment.workerRef };
    const { actionRef: eventId, kind, occurredAtMs } = confirmed.action;
    const punch = { eventId, kind, occurredAtMs };
    const queued = reconcilePunchSync(createPunchSyncLedger(queueScope), { scope: queueScope, action: 'enqueue', punch });
    const begin = { scope: queueScope, action: 'begin_attempt', eventId } as const;
    const first = reconcilePunchSync(queued.ledger, { ...begin, expectedAttempt: 0 });
    const uncertain = reconcilePunchSync(first.ledger, {
      scope: queueScope, action: 'mark_failed', eventId, attempt: 1, outcome: 'uncertain',
    });
    const retry = reconcilePunchSync(uncertain.ledger, { ...begin, expectedAttempt: 1 });
    const syncedAtMs = Date.parse('2027-02-01T10:00:00+09:00');
    const receipt = { scope: queueScope, action: 'acknowledge', punch, attempt: 2, originalRecordId: 'record-1', syncedAtMs } as const;
    const result = reconcilePunchSync(retry.ledger, receipt);
    expect(reconcilePunchSync(result.ledger, receipt).status).toBe('unchanged');
    expect(result.ledger.entries).toEqual([{
      punch: { eventId: request.actionRef, kind: request.kind, occurredAtMs: request.occurredAtMs },
      phase: 'acknowledged', attempt: 2, receipt: { originalRecordId: 'record-1', syncedAtMs, clockReview: null },
    }]);
  });

  it.each(['lost', 'revoked', 'unverified'] as const)('holds a %s issue without consuming the action', status => {
    expect(confirm(initial, request, terminal, manual, read, { status })).toMatchObject(held);
  });

  it('requires a fresh observation after reissue, even for the same assignment', () => {
    const replacement = { ...current, issueGeneration: 'issue-2' };
    const rejected = confirm(initial, request, terminal, manual, read, replacement);
    expect(rejected).toMatchObject(held);
    expect(confirm(rejected.state, request, terminal, manual, { ...read, issueGeneration: 'issue-2' }, replacement).status)
      .toBe('candidate');
  });

  it('requires independent current manual confirmation, assignment and terminal', () => {
    expect(confirm(initial, request, terminal, null, read, current)).toMatchObject(held);
    expect(confirm(initial, request, terminal, { ...manual, confirmedAction: { ...request, sequence: 2 } }, read, current)).toMatchObject(held);
    expect(confirm(initial, request, { ...terminal, assignment: { state: 'unverified' } }, manual, read, current)).toMatchObject(held);
    expect(confirm(initial, request, terminal, manual, { status: 'ambiguous' }, current)).toMatchObject(held);
    expect(confirm(initial, request, terminal, manual, read, null)).toMatchObject(held);
  });

  it.each([
    { workspaceRef: 'workspace-B' },
    { assignment: { ...assignment, workerRef: 'worker-B' } },
    { assignment: { ...assignment, assignmentRef: 'assignment-B' } },
    { assignment: { ...assignment, assignmentRevision: 'rev-2' } },
    { issueGeneration: ' ' },
  ])('rejects a different or missing binding on either projection %#', change => {
    expect(confirm(initial, request, terminal, manual, { ...read, ...change }, current)).toMatchObject(held);
    expect(confirm(initial, request, terminal, manual, read, { ...current, ...change })).toMatchObject(held);
    expect(confirm(initial, request, terminal, manual, { ...read, ...change }, { ...current, ...change })).toMatchObject(held);
  });

  it.each([
    { scope: { ...scope, workspaceRef: 'workspace-B' } }, { scope: { ...scope, terminalRef: 'terminal-B' } },
    { terminalGeneration: 'terminal-generation-2' }, { actionRef: 'action-2' }, { sequence: 2 },
    { kind: 'clock_out' as const }, { occurredAtMs: request.occurredAtMs + 1 },
  ])('binds the observation to exactly one terminal action %#', change => {
    expect(confirm(initial, request, terminal, manual, { ...read, action: { ...request, ...change } }, current)).toMatchObject(held);
  });

  it('preserves terminal decisions when the reader is unavailable', () => {
    const failure = { status: 'reader_unavailable' } as const;
    expect(confirm(initial, request, { ...generation, state: 'disabled' }, null, failure, null))
      .toEqual({ status: 'fallback', method: 'ordinary_attendance', reason: 'terminal_disabled', state: initial });
    expect(confirm(initial, request, { ...terminal, scope: { ...scope, workspaceRef: 'workspace-B' } }, null, failure, null))
      .toEqual({ ...held, reason: 'scope_mismatch' });
    expect(confirm(initial, request, { ...terminal, terminalGeneration: 'old' }, null, failure, null))
      .toEqual({ ...held, reason: 'stale_terminal' });
    expect(confirm(initial, request, terminal, { status: 'revoked' }, failure, null))
      .toEqual({ ...held, reason: 'unverified_confirmation' });
    expect(confirm(initial, request, terminal, manual, failure, null))
      .toEqual({ status: 'fallback', method: 'ordinary_attendance', reason: 'reader_unavailable', state: initial });
  });

  it('holds duplicate, conflicting and out-of-order reads during reader failure, even without manual proof', () => {
    const failure = { status: 'reader_unavailable' } as const;
    const first = confirm(initial, request, terminal, manual, read, current);
    if (first.status !== 'candidate') throw new Error('Expected a candidate');
    expect(confirm(first.state, request, terminal, manual, failure, null))
      .toEqual({ status: 'held', reason: 'duplicate_action', state: first.state });
    for (const action of [request, { ...request, sequence: 2 }, { ...request, actionRef: 'other', sequence: 3 }]) {
      expect(confirm(first.state, action, terminal, null, failure, null)).toMatchObject({ status: 'held', state: first.state });
    }
  });

  it('offers ordinary attendance without an automatic punch on reader or terminal failure', () => {
    const fallback = { status: 'fallback', method: 'ordinary_attendance', state: initial };
    expect(confirm(initial, request, terminal, null, { status: 'reader_unavailable' }, null)).toMatchObject(fallback);
    expect(confirm(initial, request, { ...generation, state: 'unavailable' }, manual, read, current)).toMatchObject(fallback);
  });
});
