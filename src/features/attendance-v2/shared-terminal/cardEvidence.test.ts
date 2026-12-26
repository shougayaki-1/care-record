import { describe, expect, it } from 'vitest';
import { createPunchSyncLedger, reconcilePunchSync } from '../punch-sync/offlinePunchReconciliation';
import { queueCardAssistedPunch as queue, queueSharedTerminalPunch } from '../punch-sync/queueSharedTerminalPunch';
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

  const queueScope = { workspaceId: scope.workspaceRef, workerId: assignment.workerRef };
  const pair = { terminal: initial, ledger: createPunchSyncLedger(queueScope) };
  const punch = { eventId: request.actionRef, kind: request.kind, occurredAtMs: request.occurredAtMs };

  it('keeps one 09:00 event after an uncertain response and a retry at 10:00 in the #297 ledger (X09)', () => {
    const queued = queue(pair, request, terminal, manual, read, current);
    expect(queued.status).toBe('queued');
    expect(queued.state.terminal.lastSequence).toBe(1);
    expect(queued.state.ledger.entries).toEqual([{ punch, phase: 'queued', attempt: 0 }]);
    const duplicate = queue(queued.state, request, terminal, manual, read, current);
    expect(duplicate.status).toBe('held');
    expect(duplicate.state).toBe(queued.state);
    const { eventId } = punch;
    const begin = { scope: queueScope, action: 'begin_attempt', eventId } as const;
    const first = reconcilePunchSync(queued.state.ledger, { ...begin, expectedAttempt: 0 });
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

  it.each(['manual', 'card'])('holds the same action when switching from %s to the other entry point', first => {
    const fromManual = (state: typeof pair) => queueSharedTerminalPunch(state, request, terminal, manual);
    const fromCard = (state: typeof pair) => queue(state, request, terminal, manual, read, current);
    const [accept, repeat] = first === 'manual' ? [fromManual, fromCard] : [fromCard, fromManual];
    const queued = accept(pair);
    expect(queued.status).toBe('queued');
    const duplicate = repeat(queued.state);
    expect(duplicate.status).toBe('held');
    expect(duplicate.state).toBe(queued.state);
    expect(duplicate.state.terminal.lastSequence).toBe(1);
    expect(duplicate.state.ledger.entries).toEqual([{ punch, phase: 'queued', attempt: 0 }]);
  });

  it('keeps both positions on missing, mismatched or revoked evidence without switching to manual mode', () => {
    for (const result of [
      queue(pair, request, terminal, null, read, current),
      queue(pair, request, terminal, manual, null, current),
      queue(pair, request, terminal, manual, read, null),
      queue(pair, request, terminal, manual, read, { status: 'revoked' }),
      queue(pair, request, terminal, manual, read, { ...current, issueGeneration: 'issue-2' }),
      queue(pair, request, terminal, manual, { ...read, workspaceRef: 'other' }, current),
      queue(pair, request, terminal, manual, read, { ...current, assignment: { ...assignment, workerRef: 'other' } }),
      queue(pair, request, { ...terminal, terminalGeneration: 'old' }, manual, read, current),
    ]) {
      expect(result.status).toBe('held');
      expect(result.state).toBe(pair);
    }
    const failed = queue(pair, request, terminal, manual, { status: 'reader_unavailable' }, null);
    expect(failed).toEqual({ status: 'fallback', method: 'ordinary_attendance', state: pair });
    expect(failed.state).toBe(pair);
  });

  it('does not consume a valid card action if the queue belongs elsewhere or the event ID already exists', () => {
    for (const ledger of [
      createPunchSyncLedger({ ...queueScope, workspaceId: 'other' }),
      createPunchSyncLedger({ ...queueScope, workerId: 'other' }),
      ...[0, 1].map(offset => reconcilePunchSync(pair.ledger, {
        scope: queueScope, action: 'enqueue', punch: { ...punch, occurredAtMs: punch.occurredAtMs + offset },
      }).ledger),
    ]) {
      const state = { terminal: initial, ledger };
      const result = queue(state, request, terminal, manual, read, current);
      expect(result.status).toBe('held');
      expect(result.state).toBe(state);
      expect(result.state.terminal.lastSequence).toBe(0);
    }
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
