// #297: in-memory state transitions only. No persistence, network, clock access, device data,
// identity verification or work/permission decisions. A future authorized adapter must verify
// receipt provenance and enforce atomic server dedupe by scope + stable event ID across retries.
type Scope = Readonly<{ workspaceId: string; workerId: string }>;
type Punch = Readonly<{ eventId: string; kind: 'clock_in' | 'clock_out' | 'break_start' | 'break_end'; occurredAtMs: number }>;
// syncedAtMs is the first durable server acceptance, not the arrival time of a retried response.
type Receipt = Readonly<{ originalRecordId: string; syncedAtMs: number; clockReview: 'receipt_precedes_punch' | null }>;
type EntryState =
  | Readonly<{ phase: 'queued'; attempt: 0 }>
  | Readonly<{ phase: 'in_flight' | 'retryable' | 'review_required'; attempt: number }>
  | Readonly<{ phase: 'acknowledged'; attempt: number; receipt: Receipt }>;
type Entry = Readonly<{ punch: Punch }> & EntryState;
export type PunchSyncLedger = Readonly<{ scope: Scope; entries: readonly Entry[] }>;
type Command = Readonly<{ scope: Scope }> & (
  | Readonly<{ action: 'enqueue'; punch: Punch }>
  | Readonly<{ action: 'begin_attempt'; eventId: string; expectedAttempt: number }>
  | Readonly<{ action: 'mark_failed'; eventId: string; attempt: number; outcome: 'uncertain' | 'manual_review' }>
  | Readonly<{
    action: 'acknowledge'; attempt: number; punch: Punch; originalRecordId: string; syncedAtMs: number;
  }>
);
type Result = Readonly<{
  status: 'applied' | 'unchanged' | 'stale' | 'conflict' | 'invalid' | 'out_of_scope' | 'unknown_event';
  ledger: PunchSyncLedger;
}>;

function sameScope(expected: Scope, observed: Scope): boolean {
  return Boolean(expected.workspaceId?.trim() && expected.workerId?.trim())
    && expected.workspaceId === observed.workspaceId && expected.workerId === observed.workerId;
}

function validTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function samePunch(left: Punch, right: Punch): boolean {
  return left.eventId === right.eventId && left.kind === right.kind && left.occurredAtMs === right.occurredAtMs;
}

export function createPunchSyncLedger(scope: Scope): PunchSyncLedger {
  return Object.freeze({
    scope: Object.freeze({ workspaceId: scope.workspaceId, workerId: scope.workerId }),
    entries: Object.freeze([]),
  });
}

export function reconcilePunchSync(ledger: PunchSyncLedger, command: Command): Result {
  const keep = (status: Result['status']): Result => ({ status, ledger });
  if (!sameScope(ledger.scope, command.scope)) return keep('out_of_scope');
  const punch = command.action === 'enqueue' || command.action === 'acknowledge' ? command.punch : null;
  const eventId = command.action === 'enqueue' || command.action === 'acknowledge' ? command.punch.eventId : command.eventId;
  if (!eventId?.trim() || (punch && (!validTimestamp(punch.occurredAtMs)
    || (punch.kind !== 'clock_in' && punch.kind !== 'clock_out' && punch.kind !== 'break_start' && punch.kind !== 'break_end')))) return keep('invalid');
  const index = ledger.entries.findIndex(item => item.punch.eventId === eventId);
  const old = ledger.entries[index];

  const replace = (next: Entry): Result => ({
    status: 'applied',
    ledger: Object.freeze({
      scope: ledger.scope,
      entries: Object.freeze(old ? ledger.entries.map((item, i) => i === index ? Object.freeze(next) : item)
        : [...ledger.entries, Object.freeze(next)]),
    }),
  });

  if (command.action === 'enqueue') {
    if (old) return keep(samePunch(old.punch, command.punch) ? 'unchanged' : 'conflict');
    const event = command.punch;
    const original = Object.freeze({ eventId: event.eventId, kind: event.kind, occurredAtMs: event.occurredAtMs });
    return replace({ punch: original, phase: 'queued', attempt: 0 });
  }
  if (!old) return keep('unknown_event');

  if (command.action === 'begin_attempt') {
    if (!Number.isSafeInteger(command.expectedAttempt) || command.expectedAttempt < 0) return keep('invalid');
    // Only an applied transition tells the adapter it may start an attempt. A duplicate or stale
    // request never schedules another one. Even the authorized retry must use the same event ID.
    if (old.phase === 'in_flight' && old.attempt === command.expectedAttempt + 1) return keep('unchanged');
    if (old.attempt !== command.expectedAttempt || (old.phase !== 'queued' && old.phase !== 'retryable')) return keep('stale');
    if (!Number.isSafeInteger(old.attempt + 1)) return keep('invalid');
    return replace({ punch: old.punch, phase: 'in_flight', attempt: old.attempt + 1 });
  }

  if (!Number.isSafeInteger(command.attempt) || command.attempt < 1) return keep('invalid');
  if (old.attempt !== command.attempt) return keep('stale');
  if (command.action === 'mark_failed') {
    if (command.outcome !== 'uncertain' && command.outcome !== 'manual_review') return keep('invalid');
    const phase = command.outcome === 'uncertain' ? 'retryable' : 'review_required';
    if (old.phase === phase) return keep('unchanged');
    // A definitive hold for this same attempt supersedes uncertainty while a retry is still pending.
    // The earlier attempt check and terminal hold state prevent older outcomes and downgrades.
    const escalatesUncertainty = old.phase === 'retryable' && phase === 'review_required';
    if (old.phase !== 'in_flight' && !escalatesUncertainty) return keep('stale');
    return replace({ punch: old.punch, phase, attempt: old.attempt });
  }

  if (command.action !== 'acknowledge' || !command.originalRecordId?.trim() || !validTimestamp(command.syncedAtMs)) return keep('invalid');
  if (!samePunch(old.punch, command.punch)) return keep('conflict');
  if (old.phase === 'acknowledged') {
    return keep(old.receipt.originalRecordId === command.originalRecordId && old.receipt.syncedAtMs === command.syncedAtMs
      ? 'unchanged' : 'conflict');
  }
  if (old.phase !== 'in_flight' && old.phase !== 'retryable') return keep('stale');
  if (ledger.entries.some(item => item.phase === 'acknowledged' && item.receipt.originalRecordId === command.originalRecordId)) {
    return keep('conflict');
  }
  return replace({
    punch: old.punch, phase: 'acknowledged', attempt: old.attempt,
    receipt: Object.freeze({
      originalRecordId: command.originalRecordId, syncedAtMs: command.syncedAtMs,
      clockReview: command.syncedAtMs < old.punch.occurredAtMs ? 'receipt_precedes_punch' : null,
    }),
  });
}
