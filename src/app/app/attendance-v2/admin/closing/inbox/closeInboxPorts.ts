import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import type { CloseInboxPorts } from './closeInbox';

export const closeInboxPorts: CloseInboxPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async read(organizationId, entryOnly, cursor) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('list_attendance_v2_assigned_close_cases', {
      p_organization_id: organizationId, p_entry_only: entryOnly,
      ...(cursor && { p_after_case_id: cursor.after, p_after_lane: cursor.lane }),
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
