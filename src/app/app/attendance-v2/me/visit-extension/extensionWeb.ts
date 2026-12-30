import 'server-only';
import { z } from 'zod';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import { pinWorkspace } from '../../admin/identity/additional/additionalIdentityWeb';

const reason = z.enum(['ancillary_work', 'service_extension_or_error', 'other']);
const receipt = z.strictObject({
  provided: z.number().int().positive(), extra: z.number().int().positive(), reason: reason.nullable(),
}).refine(x => x.provided + x.extra <= 86400);

export async function visitExtension(decision: string, write?: { expected: string; value: unknown }) {
  if (!isAttendanceV2RuntimePermitted() || !z.uuid().safeParse(decision).success) return null;
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w) return null;
  const pin = pinWorkspace(w);
  if (write && pin !== write.expected) return null;
  const own = await readAttendanceV2SelfContext({ organizationId: w.organizationId, projection: 'current' });
  if (own.status !== 'available-context' || own.mode !== 'formal' || own.actorId !== w.actorId) return null;
  const parsed = reason.safeParse(write?.value);
  if (write && !parsed.success) return null;
  const client = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { data, error } = await client.rpc('attendance_v2_own_extension_proposal', {
    p_org: w.organizationId, p_mode: own.modeVersion, p_grant: own.grantVersion, p_decision: decision,
    ...(parsed.success ? { p_reason: parsed.data } : {}),
  });
  const current = await readSelfAttendanceActiveWorkspace();
  const row = receipt.safeParse(data);
  if (error || !row.success || !current || pinWorkspace(current) !== pin || !isAttendanceV2RuntimePermitted()) return null;
  return { pin, ...row.data };
}
