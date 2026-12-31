import 'server-only';

import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted as enabled } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace as workspace } from '../../me/readSelfAttendanceWorkspace';

const seconds = z.int().min(0).max(86_400);
const rows = z.array(z.strictObject({
  caseId: z.uuid(), workDate: z.iso.date(), dueAt: z.iso.datetime({ offset: true }),
  handover: z.boolean(), correction: z.boolean(), workedSeconds: seconds.positive(), breakSeconds: seconds,
}).refine(r => r.workedSeconds + r.breakSeconds <= 86_400));

export async function readDeadlines() {
  if (!enabled()) return null;
  const start = await workspace();
  if (!start) return null;
  const client = await createSessionClient();
  if (!enabled()) return null;
  const { data, error } = await client.rpc('list_attendance_v2_review_deadlines', { p_organization_id: start.organizationId });
  const result = rows.safeParse(data);
  if (error || !result.success) return null;
  const end = await workspace();
  return enabled() && start.sessionId === end?.sessionId && start.actorId === end?.actorId &&
    start.organizationId === end?.organizationId ? result.data : null;
}
