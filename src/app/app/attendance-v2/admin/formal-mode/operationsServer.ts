import 'server-only';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { mode, operation } from './operation';

const inbox = z.strictObject({
  mode, modeVersion: z.int().positive(), effectiveFrom: z.iso.date().nullable(),
  items: z.array(z.strictObject({
    decisionId: z.uuid(), lane: z.enum(['review', 'apply']), action: operation,
    expiresAt: z.iso.datetime({ offset: true }),
  })),
});
const archive = z.array(z.strictObject({
  month: z.iso.date().refine(day => day.endsWith('-01')), reopened: z.boolean(),
})).nonempty();

export const controlsEnabled = () => process.env.CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED === 'true';

async function readScoped<T>(enabled: () => boolean, schema: z.ZodType<T>,
  rpc: 'read_attendance_v2_formal_mode_inbox' | 'read_attendance_v2_stopped_history') {
  if (!enabled()) return null;
  const workspace = await readSelfAttendanceActiveWorkspace();
  if (!workspace || !enabled()) return null;
  const client = await createSessionClient();
  const { data, error } = await client.rpc(rpc, { p_org_id: workspace.organizationId });
  if (error) throw sanitizeDbError(error, rpc);
  const result = schema.safeParse(data);
  if (!result.success || !enabled()) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || after.actorId !== workspace.actorId || after.organizationId !== workspace.organizationId
    || after.sessionId !== workspace.sessionId || !enabled()) return null;
  return { organizationId: workspace.organizationId, data: result.data };
}

// The separately authorized control plane also has to work during a stop.
export async function readFormalModeInbox() {
  return withSafeError('readFormalModeInbox', () =>
    readScoped(controlsEnabled, inbox, 'read_attendance_v2_formal_mode_inbox'));
}

export async function readStoppedHistory() {
  return withSafeError('readStoppedHistory', () =>
    readScoped(isAttendanceV2RuntimePermitted, archive, 'read_attendance_v2_stopped_history'));
}
