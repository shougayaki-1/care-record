import { z } from 'zod';
import { createPunchSyncLedger, reconcilePunchSync, type PunchSyncLedger } from './offlinePunchReconciliation';

const key = z.string().min(1).max(160).refine(v => v.trim() === v);
const pending = z.strictObject({
  scope: z.strictObject({ workspaceId: key, workerId: key }),
  entries: z.array(z.strictObject({
    punch: z.strictObject({ eventId: key, kind: z.enum(['clock_in','clock_out','break_start','break_end']), occurredAtMs: z.number().int().nonnegative() }),
    phase: z.enum(['queued','retryable','in_flight','review_required']),
    attempt: z.number().int().nonnegative(),
  })),
});

// Only recover pending entries from the same device scope. A local journal can
// never assert that an event was accepted. Retry with the original event ID.
export function restorePendingPunch(scope: PunchSyncLedger['scope'], input: unknown): PunchSyncLedger | null {
  const result = pending.safeParse(input);
  if (!result.success || scope.workspaceId !== result.data.scope.workspaceId || scope.workerId !== result.data.scope.workerId) return null;
  let ledger = createPunchSyncLedger(scope);
  for (const row of result.data.entries) {
    if ((row.phase === 'queued') !== (row.attempt === 0)) return null;
    const next = reconcilePunchSync(ledger, { scope, action: 'enqueue', punch: row.punch });
    if (next.status !== 'applied') return null;
    ledger = next.ledger;
  }
  return { scope: ledger.scope, entries: result.data.entries.map(row => row.phase === 'queued'
    ? { punch: row.punch, phase: 'queued', attempt: 0 }
    : { ...row, phase: row.phase === 'in_flight' ? 'retryable' : row.phase }) };
}
