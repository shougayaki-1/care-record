import 'server-only';
import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { readSelfAttendanceActiveWorkspace } from './readSelfAttendanceWorkspace';
import { pinWorkspace } from '../admin/identity/additional/additionalIdentityWeb';

export async function readEvidence<T>(decision: string, purpose: string, schema: z.ZodType<T>) {
  if (!isAttendanceV2RuntimePermitted() || !z.uuid().safeParse(decision).success) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor) return null;
  const own = await readAttendanceV2SelfContext({ organizationId: actor.organizationId, projection: 'current' });
  if (own.status !== 'available-context' || own.mode !== 'formal' || own.actorId !== actor.actorId) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('read_attendance_v2_workflow_evidence', {
    p_org: actor.organizationId, p_mode: own.modeVersion, p_grant: own.grantVersion, p_decision: decision,
  });
  const parsed = z.strictObject({
    comparison: z.strictObject({ purpose: z.literal(purpose), day: z.iso.date(), measures: z.array(z.number().int().nonnegative()).max(32) }),
    evidence: schema,
  }).safeParse(data);
  if (error || !parsed.success) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || pinWorkspace(after) !== pinWorkspace(actor) || !isAttendanceV2RuntimePermitted()) return null;
  return parsed.data;
}
