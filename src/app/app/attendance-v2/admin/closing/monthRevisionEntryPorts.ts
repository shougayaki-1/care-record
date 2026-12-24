import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { MonthRevisionEntryPorts } from './monthRevisionEntryWeb';

export const monthRevisionEntryPorts: MonthRevisionEntryPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readEntry(organizationId) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_month_revision_entry', { p_organization_id: organizationId });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
