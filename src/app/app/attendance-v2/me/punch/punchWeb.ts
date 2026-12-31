import 'server-only';
import { createHash } from 'node:crypto';
import { punchKind, readPunchDay } from '@/features/attendance-v2/punch-sync/punchDay';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

const event = z.strictObject({
  eventId: z.uuid(), kind: punchKind, occurredAtMs: z.number().int().nonnegative().max(253402300799999),
});
const receipt = z.strictObject({
  originalRecordId: z.uuid(), syncedAtMs: z.number().int().nonnegative(),
  clockReview: z.literal('receipt_precedes_punch').nullable(),
});

export async function punchAdmission() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return null;
  const c = await readAttendanceV2SelfContext({ organizationId: w.organizationId, projection: 'current' });
  if (c.status !== 'available-context' || c.mode !== 'formal' || c.actorId !== w.actorId) return null;
  const args = { p_org: w.organizationId, p_mode: c.modeVersion, p_grant: c.grantVersion };
  const client = await createSessionClient();
  const { data, error } = await client.rpc('read_attendance_v2_punch_permit', args);
  const current = await readSelfAttendanceActiveWorkspace();
  if (error || !z.uuid().safeParse(data).success || !isAttendanceV2RuntimePermitted() ||
      !current || current.actorId !== w.actorId || current.organizationId !== w.organizationId || current.sessionId !== w.sessionId) return null;
  const scope = createHash('sha256').update(JSON.stringify([w.sessionId, w.actorId, args, data])).digest('hex');
  return { scope, args: { ...args, p_decision: data } };
}

export async function submitPunch(scope: string, input: unknown) {
  const current = await punchAdmission();
  if (!current || current.scope !== scope) return null;
  const parsed = event.safeParse(input);
  if (!parsed.success) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { data, error } = await client.rpc('sync_attendance_v2_punch', {
    ...current.args, p_event: parsed.data.eventId, p_kind: parsed.data.kind, p_occurred_ms: parsed.data.occurredAtMs,
  });
  const result = receipt.safeParse(data);
  if (error || !result.success || (await punchAdmission())?.scope !== scope) return null;
  return { syncedAtMs: result.data.syncedAtMs, clockReview: result.data.clockReview };
}

export async function ownPunchDay(admission: NonNullable<Awaited<ReturnType<typeof punchAdmission>>>) {
  const client = await createSessionClient();
  const { data, error } = await client.rpc('read_attendance_v2_punch_day', admission.args);
  if ((await punchAdmission())?.scope !== admission.scope) return null;
  const times = z.array(z.object({ occurredAtMs: z.number().int().nonnegative() })).safeParse(data);
  return { ...readPunchDay(error ? null : data), times: times.success ? times.data.map(r => r.occurredAtMs) : [] };
}

const recoveryReason = z.enum(['missed', 'duplicate', 'wrong_time']);
const recoveryRow = z.strictObject({ kind: punchKind, time: z.number().int().nonnegative(), reason: recoveryReason });

export async function punchRecovery(scope: string, form?: FormData) {
  const current = await punchAdmission();
  if (!current || current.scope !== scope) return null;
  let args = { p_kind: 'read', p_reason: '', p_time: 0 };
  if (form) {
    const reason = recoveryReason.safeParse(form.get('reason'));
    const kind = punchKind.safeParse(form.get('kind'));
    if (!kind.success || !reason.success) return null;
    let time: number;
    if (reason.data === 'missed') {
      const local = z.iso.datetime({ local: true, precision: -1 }).safeParse(form.get('local'));
      if (!local.success || local.data.length !== 16) return null;
      time = Date.parse(local.data + ':00+09:00');
    } else {
      const raw = form.get('time');
      if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return null;
      time = Number(raw);
    }
    if (!Number.isSafeInteger(time) || time < 0 || time > Date.now()) return null;
    args = { p_kind: kind.data, p_reason: reason.data, p_time: time };
  }
  const db = await createSessionClient();
  const { data, error } = await db.rpc('attendance_v2_punch_recovery', { ...current.args, ...args });
  const saved = z.array(recoveryRow).max(10).safeParse(data);
  if (error || !saved.success || (await punchAdmission())?.scope !== scope) return null;
  return saved.data;
}
