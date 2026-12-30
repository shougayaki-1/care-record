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
  return readPunchDay(error ? null : data);
}
