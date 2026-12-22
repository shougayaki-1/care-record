// #309: pure state for an explicitly confirmed manual action. There is no terminal enrollment,
// card reader, authentication, storage, clock, or attendance write here. The caller must obtain
// both evidence projections from trusted sources, not construct either from a device request.
type TerminalScope = Readonly<{ workspaceRef: string; terminalRef: string }>;
type Generation = Readonly<{ scope: TerminalScope; terminalGeneration: string }>;
type Action = Readonly<{
  actionRef: string;
  sequence: number;
  kind: 'clock_in' | 'clock_out';
  occurredAtMs: number;
}>;
type Request = Generation & Action;

type Assignment = Readonly<{ workerRef: string; assignmentRef: string; assignmentRevision: string }>;
type CurrentTerminal = Generation & (
  | Readonly<{ state: 'disabled' | 'unavailable' }>
  | Readonly<{ state: 'enabled'; assignment: (Assignment & Readonly<{ state: 'active' }>) | Readonly<{ state: 'unverified' }> }>
);

type ManualEvidence =
  | Readonly<{ status: 'unverified' | 'ambiguous' | 'revoked' }>
  | Readonly<{
    status: 'verified_manual_confirmation';
    confirmedAction: Request;
    assignment: Assignment;
  }>;

type AcceptedPosition = Readonly<Pick<Action, 'actionRef' | 'sequence'>>;
export type SharedTerminalConfirmationState = Generation & Readonly<{
  lastSequence: number;
  used: readonly AcceptedPosition[];
}>;

type HoldReason =
  | 'invalid_action' | 'scope_mismatch' | 'stale_terminal' | 'stale_sequence'
  | 'out_of_order' | 'duplicate_action' | 'conflicting_action' | 'unverified_assignment' | 'unverified_confirmation';

type Result =
  | Readonly<{ status: 'held'; reason: HoldReason; state: SharedTerminalConfirmationState }>
  | Readonly<{
    status: 'fallback';
    reason: 'terminal_disabled' | 'terminal_unavailable';
    method: 'ordinary_attendance';
    state: SharedTerminalConfirmationState;
  }>
  | Readonly<{
    status: 'candidate';
    // Internal attendance handoff only, not an authorization receipt or persisted result.
    // Use the same authorized request context to bind the worker and re-check it on write.
    action: Action;
    state: SharedTerminalConfirmationState;
  }>;

const nonEmpty = (value: string) => typeof value === 'string' && value.trim().length > 0;

function sameScope(expected: TerminalScope, observed: TerminalScope): boolean {
  return Boolean(observed && nonEmpty(expected.workspaceRef) && nonEmpty(expected.terminalRef)
    && expected.workspaceRef === observed.workspaceRef && expected.terminalRef === observed.terminalRef);
}

function validAction(action: Action): boolean {
  return nonEmpty(action.actionRef) && Number.isSafeInteger(action.sequence) && action.sequence >= 1
    && (action.kind === 'clock_in' || action.kind === 'clock_out')
    && Number.isSafeInteger(action.occurredAtMs) && action.occurredAtMs >= 0 && action.occurredAtMs <= 8_640_000_000_000_000;
}

function sameAction(action: Action, evidence: Action): boolean {
  return action.actionRef === evidence.actionRef && action.sequence === evidence.sequence
    && action.kind === evidence.kind && action.occurredAtMs === evidence.occurredAtMs;
}

function sameAssignment(current: Assignment, proof: Assignment): boolean {
  return Boolean(proof && nonEmpty(current.workerRef) && nonEmpty(current.assignmentRef) && nonEmpty(current.assignmentRevision)
    && current.workerRef === proof.workerRef && current.assignmentRef === proof.assignmentRef
    && current.assignmentRevision === proof.assignmentRevision);
}

export function createSharedTerminalConfirmationState(generation: Generation): SharedTerminalConfirmationState {
  const { scope, terminalGeneration } = generation;
  return Object.freeze({
    scope: Object.freeze({ workspaceRef: scope.workspaceRef, terminalRef: scope.terminalRef }),
    terminalGeneration,
    lastSequence: 0,
    used: Object.freeze([]),
  });
}

export function confirmSharedTerminalAction(
  state: SharedTerminalConfirmationState,
  request: Request,
  terminal: CurrentTerminal,
  evidence: ManualEvidence | null,
): Result {
  const held = (reason: HoldReason): Result => ({ status: 'held', reason, state });
  if (!request || !validAction(request)) return held('invalid_action');
  if (!terminal || !sameScope(state.scope, request.scope) || !sameScope(state.scope, terminal.scope)) {
    return held('scope_mismatch');
  }
  if (!nonEmpty(state.terminalGeneration) || request.terminalGeneration !== state.terminalGeneration
    || terminal.terminalGeneration !== state.terminalGeneration) return held('stale_terminal');
  if (terminal.state === 'disabled' || terminal.state === 'unavailable') return {
    status: 'fallback', reason: terminal.state === 'disabled' ? 'terminal_disabled' : 'terminal_unavailable',
    method: 'ordinary_attendance', state,
  };

  if (terminal.state !== 'enabled' || terminal.assignment?.state !== 'active') return held('unverified_assignment');
  if (evidence?.status !== 'verified_manual_confirmation' || !evidence.confirmedAction) {
    return held('unverified_confirmation');
  }
  if (!sameScope(state.scope, evidence.confirmedAction.scope)) return held('scope_mismatch');
  if (evidence.confirmedAction.terminalGeneration !== state.terminalGeneration) return held('stale_terminal');
  if (!sameAssignment(terminal.assignment, evidence.assignment)) return held('unverified_assignment');
  if (!sameAction(request, evidence.confirmedAction)) return held('unverified_confirmation');

  const used = state.used.find(item => item.actionRef === request.actionRef);
  if (used) return held(used.sequence === request.sequence ? 'duplicate_action' : 'conflicting_action');
  if (request.sequence <= state.lastSequence) return held('stale_sequence');
  if (request.sequence !== state.lastSequence + 1) return held('out_of_order');

  // Construct only these fields: do not spread the request, proof, or assignment into the result.
  // A future adapter must reserve the key/sequence atomically across concurrent requests.
  const action: Action = Object.freeze({
    actionRef: request.actionRef, sequence: request.sequence, kind: request.kind, occurredAtMs: request.occurredAtMs,
  });
  const position: AcceptedPosition = Object.freeze({ actionRef: request.actionRef, sequence: request.sequence });
  return {
    status: 'candidate',
    action,
    state: Object.freeze({
      scope: state.scope, terminalGeneration: state.terminalGeneration, lastSequence: request.sequence,
      used: Object.freeze([...state.used, position]),
    }),
  };
}
