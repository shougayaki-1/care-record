import { z } from 'zod';
import { timestamp, type PunchSyncReadbackView } from './projectPunchSyncReadback';

export const punchKind = z.enum(['clock_in', 'clock_out', 'break_start', 'break_end']);
const millis = z.number().int().nonnegative().max(253402300799999);
const rows = z.array(z.strictObject({ kind: punchKind, occurredAtMs: millis, syncedAtMs: millis })).max(100);

// A complete sequence is still a comparison. Never fill missing punches with a schedule.
export function readPunchDay(input: unknown): { view: PunchSyncReadbackView; message: string } {
  const parsed = rows.safeParse(input);
  if (!parsed.success) return { view: { state: 'unavailable' }, message: '' };
  const view: PunchSyncReadbackView = { state: 'snapshot', rows: parsed.data.map(row => ({
    kind: row.kind, occurredAt: timestamp(row.occurredAtMs), receivedAt: timestamp(row.syncedAtMs),
    phase: 'acknowledged', clockDiscrepancy: row.syncedAtMs < row.occurredAtMs,
  })) };
  let phase: 'off' | 'working' | 'rest' = 'off';
  let last = -1, worked = 0, rest = 0;
  const held = { view, message: '時刻・打刻の順序を確認してください。実働の集計を保留しています。' };
  for (const { kind, occurredAtMs: time, syncedAtMs } of parsed.data) {
    if (time <= last || time > syncedAtMs) return held;
    if (phase === 'working') worked += time - last;
    if (phase === 'rest') rest += time - last;
    if (phase === 'off' && kind === 'clock_in') phase = 'working';
    else if (phase === 'working' && kind === 'break_start') phase = 'rest';
    else if (phase === 'rest' && kind === 'break_end') phase = 'working';
    else if (phase === 'working' && kind === 'clock_out') phase = 'off';
    else return held;
    last = time;
  }
  if (!parsed.data.length) return { view, message: '' };
  if (phase !== 'off') return { view, message: phase === 'rest' ? '休憩終了の打刻待ち' : '退勤の打刻待ち' };
  return { view, message: '本日の打刻集計（参考） 実働 ' + worked / 1000 + '秒、休憩 ' + rest / 1000 + '秒' };
}
