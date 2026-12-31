import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { warnings } from './warnings';

export async function readWorkWarnings() {
  if (!isAttendanceV2RuntimePermitted()) return [];
  const current = await readSelfAttendanceActiveWorkspace();
  if (!current) return [];
  const client = await createSessionClient();
  const { data, error } = await client.rpc('read_attendance_v2_work_warnings', { p_org: current.organizationId });
  const result = warnings.safeParse(data);
  if (error || !result.success) return [];
  const check = await readSelfAttendanceActiveWorkspace();
  if (!isAttendanceV2RuntimePermitted() || check?.organizationId !== current.organizationId ||
    check.actorId !== current.actorId || check.sessionId !== current.sessionId) return [];
  return result.data;
}
