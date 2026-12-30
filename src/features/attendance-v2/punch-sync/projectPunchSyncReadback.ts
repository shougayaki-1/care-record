import type { PunchSyncLedger } from './offlinePunchReconciliation';

type Phase = PunchSyncLedger['entries'][number]['phase'];
export type PunchSyncReadbackRow = Readonly<{
  kind: 'clock_in' | 'clock_out' | 'break_start' | 'break_end';
  occurredAt: string | null;
  receivedAt: string | null;
  phase: Phase;
  clockDiscrepancy: boolean;
}>;
export type PunchSyncReadbackView = Readonly<{ state: 'unavailable' }> | Readonly<{
  state: 'snapshot';
  rows: readonly PunchSyncReadbackRow[];
}>;

const jst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', calendar: 'gregory', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function timestamp(ms: number): string | null {
  if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isFinite(new Date(ms).getTime())) return null;
  const base = jst.format(ms);
  return ms % 1000 === 0 ? base : `${base}.${String(ms % 1000).padStart(3, '0')}`;
}

/** Project a supplied snapshot only. This is not a source reader, authorization, queue adapter,
 * durable-server confirmation or attendance decision. Never carry identity or raw review input into UI. */
export function projectPunchSyncReadback(ledger: PunchSyncLedger | null): PunchSyncReadbackView {
  if (ledger === null) return { state: 'unavailable' };
  return {
    state: 'snapshot',
    rows: ledger.entries.map(entry => ({
      kind: entry.punch.kind,
      occurredAt: timestamp(entry.punch.occurredAtMs),
      receivedAt: entry.phase === 'acknowledged' ? timestamp(entry.receipt.syncedAtMs) : null,
      phase: entry.phase,
      clockDiscrepancy: entry.phase === 'acknowledged' && entry.receipt.clockReview === 'receipt_precedes_punch',
    })),
  };
}
