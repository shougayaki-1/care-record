import { confirmCardAssistedAction } from '../shared-terminal/cardEvidence';
import { confirmSharedTerminalAction, type SharedTerminalConfirmationState } from '../shared-terminal/manualConfirmation';
import { reconcilePunchSync, type PunchSyncLedger } from './offlinePunchReconciliation';

type Confirmation = Parameters<typeof confirmSharedTerminalAction>;
type State = Readonly<{ terminal: SharedTerminalConfirmationState; ledger: PunchSyncLedger }>;
type Result =
  | Readonly<{ status: 'queued'; state: State }>
  | Readonly<{ status: 'held'; state: State }>
  | Readonly<{ status: 'fallback'; method: 'ordinary_attendance'; state: State }>;

/**
 * Pair a trusted manual confirmation with the worker's queue in one pure transition.
 * The adapter must use the same opaque reference namespace for both scopes. A candidate
 * is not a durable receipt: authorize again and deduplicate atomically on server sync.
 */
export function queueSharedTerminalPunch(
  state: State, request: Confirmation[1], current: Confirmation[2], evidence: Confirmation[3],
): Result {
  return queueConfirmed(state, current, () => confirmSharedTerminalAction(state.terminal, request, current, evidence));
}

type CardConfirmation = Parameters<typeof confirmCardAssistedAction>;

/** Card mode always requires independent manual proof. Never downgrade a failed read to a manual candidate. */
export function queueCardAssistedPunch(
  state: State, request: Confirmation[1], current: Confirmation[2], evidence: Confirmation[3],
  observation: CardConfirmation[4], issue: CardConfirmation[5],
): Result {
  return queueConfirmed(state, current, () =>
    confirmCardAssistedAction(state.terminal, request, current, evidence, observation, issue));
}

// Only the two trusted confirmation paths above can supply the tentative terminal state.
function queueConfirmed(
  state: State, current: Confirmation[2], confirm: () => ReturnType<typeof confirmCardAssistedAction>,
): Result {
  const held = { status: 'held', state } as const;
  const { terminal, ledger } = state;
  if (terminal.scope.workspaceRef !== ledger.scope.workspaceId) return held;
  const confirmed = confirm();
  if (confirmed.status === 'fallback') return { status: 'fallback', method: confirmed.method, state };
  if (confirmed.status !== 'candidate' || current.state !== 'enabled'
    || current.assignment.state !== 'active' || current.assignment.workerRef !== ledger.scope.workerId) return held;

  const { actionRef, kind, occurredAtMs } = confirmed.action;
  const queued = reconcilePunchSync(ledger, {
    action: 'enqueue', scope: ledger.scope, punch: { eventId: actionRef, kind, occurredAtMs },
  });
  // An existing ID, even with an identical time, is not proof that this terminal
  // position was accepted. Retry from the original queue, never by re-confirming.
  if (queued.status !== 'applied') return held;
  return { status: 'queued', state: Object.freeze({ terminal: confirmed.state, ledger: queued.ledger }) };
}
