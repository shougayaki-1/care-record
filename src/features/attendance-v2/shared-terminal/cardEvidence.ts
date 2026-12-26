import { confirmSharedTerminalAction } from './manualConfirmation';

type Manual = Parameters<typeof confirmSharedTerminalAction>;
type Assignment = Extract<Manual[3], { status: 'verified_manual_confirmation' }>['assignment'];
type Issue = Readonly<{ issueGeneration: string; assignment: Assignment; workspaceRef: string }>;
type CurrentIssue =
  | Readonly<{ status: 'lost' | 'revoked' | 'unverified' }>
  | (Issue & Readonly<{ status: 'active' }>);
type Observation =
  | Readonly<{ status: 'reader_unavailable' | 'ambiguous' }>
  | (Issue & Readonly<{ status: 'observed'; action: Manual[1] }>);

function sameAssignment(a: Assignment, b: Assignment) {
  return Boolean(a && b && a.workerRef === b.workerRef && a.assignmentRef === b.assignmentRef
    && a.assignmentRevision === b.assignmentRevision);
}

// Synthetic trusted projections only. Issue generations are opaque, never reused for
// a replacement. Neither the observation nor the current issue is proof of identity.
export function confirmCardAssistedAction(
  state: Manual[0], request: Manual[1], terminal: Manual[2], manual: Manual[3],
  observation: Observation | null, current: CurrentIssue | null,
) {
  // Manual confirmation is pure. Discard its tentative next state on any mismatch.
  const confirmation = confirmSharedTerminalAction(state, request, terminal, manual);
  if (confirmation.status === 'fallback') return confirmation;
  if (observation?.status === 'reader_unavailable') {
    // Missing proof ends the manual check before its sequence checks. Offer the
    // alternative only for an unused next action, never for a replay or refusal.
    if (confirmation.status === 'held' && (manual !== null || confirmation.reason !== 'unverified_confirmation'
      || request.sequence !== state.lastSequence + 1 || state.used.some(item => item.actionRef === request.actionRef))) {
      return confirmation;
    }
    return { status: 'fallback', method: 'ordinary_attendance', reason: 'reader_unavailable', state } as const;
  }
  if (confirmation.status !== 'candidate') return confirmation;

  const held = { status: 'held', reason: 'unverified_card', state } as const;
  if (observation?.status !== 'observed' || current?.status !== 'active'
    || typeof current.issueGeneration !== 'string' || !current.issueGeneration.trim()
    || observation.issueGeneration !== current.issueGeneration
    || current.workspaceRef !== state.scope.workspaceRef || observation.workspaceRef !== current.workspaceRef
    || manual?.status !== 'verified_manual_confirmation'
    || !sameAssignment(current.assignment, manual.assignment)
    || !sameAssignment(observation.assignment, current.assignment)) return held;

  const action = observation.action;
  if (action?.scope?.workspaceRef !== state.scope.workspaceRef || action.scope.terminalRef !== state.scope.terminalRef
    || action.terminalGeneration !== state.terminalGeneration || action.actionRef !== request.actionRef
    || action.sequence !== request.sequence || action.kind !== request.kind || action.occurredAtMs !== request.occurredAtMs) {
    return held;
  }
  return confirmation;
}
