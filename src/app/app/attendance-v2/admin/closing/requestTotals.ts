import 'server-only';
import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { pinWorkspace } from '../identity/additional/additionalIdentityWeb';

export async function requestTotals(caseId: string, pin: string, input: FormData) {
  const w = await readSelfAttendanceActiveWorkspace();
  if (!w || !isAttendanceV2RuntimePermitted() || pinWorkspace(w) !== pin) return false;
  const day = z.tuple([z.iso.date()]).safeParse(input.getAll('workDate'));
  if (!day.success || !z.uuid().safeParse(caseId).success) return false;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('request_attendance_v2_multi_office', {
    p_org: w.organizationId, p_case: caseId, p_day: day.data[0],
  });
  const after = await readSelfAttendanceActiveWorkspace();
  return !error && data === true && !!after && pinWorkspace(after) === pin && isAttendanceV2RuntimePermitted();
}
