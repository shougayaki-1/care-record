import { describe, expect, it } from 'vitest';

import { confirmSharedTerminalAction as confirm, createSharedTerminalConfirmationState as createState } from './manualConfirmation';

type Input = Parameters<typeof confirm>;
type Request = Input[1];
type Terminal = Input[2];
type Evidence = Extract<Input[3], { status: 'verified_manual_confirmation' }>;

const generation = {
  scope: { workspaceRef: 'opaque-workspace-1', terminalRef: 'opaque-terminal-1' },
  terminalGeneration: 'generation-1',
} as const;
const assignment = {
  state: 'active', workerRef: 'opaque-worker-1', assignmentRef: 'opaque-assignment-1', assignmentRevision: 'assignment-r1',
} as const;
const active = { ...generation, state: 'enabled', assignment } satisfies Terminal;
const originalTime = Date.parse('2027-02-01T09:00:00+09:00');
const first = { ...generation, actionRef: 'synthetic-manual-action-1', sequence: 1, kind: 'clock_in', occurredAtMs: originalTime } satisfies Request;
const second = { ...first, actionRef: 'synthetic-manual-action-2', sequence: 2, kind: 'clock_out', occurredAtMs: originalTime + 1_000 } satisfies Request;

const evidenceFor = (request: Request = first): Evidence => ({
  status: 'verified_manual_confirmation', confirmedAction: request, assignment,
});

describe('shared-terminal manual confirmation (#309, synthetic only)', () => {
  it('produces a minimal candidate only from exact current assignment and action evidence', () => {
    const initial = createState(generation);
    const result = confirm(initial, first, active, evidenceFor());
    expect(result).toEqual({
      status: 'candidate',
      action: { actionRef: first.actionRef, sequence: 1, kind: 'clock_in', occurredAtMs: originalTime },
      state: { ...generation, lastSequence: 1, used: [{ actionRef: first.actionRef, sequence: 1 }] },
    });
    expect(initial.lastSequence).toBe(0);
    expect(initial.used).toEqual([]);
    expect(Object.isFrozen(result.state.used[0])).toBe(true);
  });

  it('does not carry extra input attributes or identity/assignment references into the action or state', () => {
    const extra = { ...first, unneededAttribute: 'never-copy-fixture-value' };
    const projection = { ...active, assignment: { ...assignment, unused: 'fixture-extra-private-value' } };
    const result = confirm(createState(generation), extra, projection, evidenceFor(extra));
    expect(result.status).toBe('candidate');
    expect(JSON.stringify(result)).not.toMatch(/unneededAttribute|fixture-extra-private-value|opaque-worker|opaque-assignment|assignment-r1/);
    if (result.status === 'candidate') expect(result.action).not.toHaveProperty('scope');
  });

  it('holds identical replays and reused action IDs even after another action was confirmed', () => {
    const initial = createState(generation);
    const one = confirm(initial, first, active, evidenceFor()).state;
    const two = confirm(one, second, active, evidenceFor(second)).state;
    for (const state of [one, two]) {
      expect(confirm(state, first, active, evidenceFor())).toEqual({ status: 'held', reason: 'duplicate_action', state });
      const reused = { ...first, sequence: 3 };
      expect(confirm(state, reused, active, evidenceFor(reused))).toEqual({ status: 'held', reason: 'conflicting_action', state });
    }
    expect(two.lastSequence).toBe(2);
  });

  it('holds gaps and stale positions without consuming the next action', () => {
    const initial = createState(generation);
    expect(confirm(initial, second, active, evidenceFor(second))).toEqual({ status: 'held', reason: 'out_of_order', state: initial });
    const one = confirm(initial, first, active, evidenceFor()).state;
    const stalePosition = { ...first, actionRef: 'other-fixture-action' };
    expect(confirm(one, stalePosition, active, evidenceFor(stalePosition))).toEqual({ status: 'held', reason: 'stale_sequence', state: one });
    expect(confirm(one, second, active, evidenceFor(second)).status).toBe('candidate');
  });

  it('holds other office or terminal at every boundary', () => {
    const initial = createState(generation);
    for (const scope of [
      { ...generation.scope, workspaceRef: 'other-workspace' },
      { ...generation.scope, terminalRef: 'other-terminal' },
    ]) {
      const foreign = { ...first, scope };
      expect(confirm(initial, foreign, active, evidenceFor(foreign))).toEqual({ status: 'held', reason: 'scope_mismatch', state: initial });
      expect(confirm(initial, first, { ...active, scope }, evidenceFor())).toEqual({ status: 'held', reason: 'scope_mismatch', state: initial });
      expect(confirm(initial, first, active, evidenceFor(foreign))).toEqual({ status: 'held', reason: 'scope_mismatch', state: initial });
    }
  });

  it('does not carry an old confirmation into a stopped and restarted terminal generation', () => {
    const next = { ...generation, terminalGeneration: 'generation-2' };
    const current = createState(next);
    const newTerminal = { ...active, ...next };
    const newRequest = { ...first, ...next, actionRef: 'synthetic-action-after-restart' };
    for (const [request, terminal, evidence] of [
      [first, newTerminal, evidenceFor(first)],
      [newRequest, active, evidenceFor(newRequest)],
      [newRequest, newTerminal, evidenceFor(first)],
    ] as const) {
      expect(confirm(current, request, terminal, evidence)).toEqual({ status: 'held', reason: 'stale_terminal', state: current });
    }
    expect(confirm(current, newRequest, newTerminal, evidenceFor(newRequest)).status).toBe('candidate');
  });

  it('holds a replacement or lost assignment and never infers a worker from the prior projection', () => {
    const initial = createState(generation);
    for (const other of [
      { ...assignment, workerRef: 'other-worker' },
      { ...assignment, assignmentRef: 'replacement-ref' },
      { ...assignment, assignmentRevision: 'assignment-r2' },
    ]) {
      expect(confirm(initial, first, { ...active, assignment: other }, evidenceFor()))
        .toEqual({ status: 'held', reason: 'unverified_assignment', state: initial });
    }
    expect(confirm(initial, first, { ...active, assignment: { state: 'unverified' } }, evidenceFor()))
      .toEqual({ status: 'held', reason: 'unverified_assignment', state: initial });
  });

  it('requires explicit confirmation tied to the exact action, including kind, time, and position', () => {
    const initial = createState(generation);
    const altered = [
      { ...first, actionRef: 'other-action' },
      { ...first, kind: 'clock_out' } as const,
      { ...first, occurredAtMs: originalTime + 1 },
      { ...first, sequence: 2 },
    ];
    for (const proof of [null, { status: 'unverified' }, { status: 'ambiguous' }, { status: 'revoked' }, ...altered.map(evidenceFor)] as const) {
      expect(confirm(initial, first, active, proof)).toEqual({ status: 'held', reason: 'unverified_confirmation', state: initial });
    }
  });

  it.each([
    ['disabled', 'terminal_disabled'],
    ['unavailable', 'terminal_unavailable'],
  ] as const)('offers ordinary attendance without creating or advancing an action if the terminal is %s', (state, reason) => {
    const initial = createState(generation);
    const result = confirm(initial, first, { ...generation, state }, evidenceFor());
    expect(result).toEqual({ status: 'fallback', method: 'ordinary_attendance', reason, state: initial });
    expect(result).not.toHaveProperty('action');
    expect(confirm(initial, first, active, evidenceFor()).status).toBe('candidate');
  });

  it('holds malformed positions, timestamps and missing IDs', () => {
    const initial = createState(generation);
    for (const request of [
      { ...first, sequence: -1 }, { ...first, sequence: 0.5 }, { ...first, occurredAtMs: Number.NaN },
      { ...first, occurredAtMs: Number.MAX_SAFE_INTEGER }, { ...first, actionRef: ' ' },
    ]) expect(confirm(initial, request, active, evidenceFor(request))).toEqual({ status: 'held', reason: 'invalid_action', state: initial });
  });
});
