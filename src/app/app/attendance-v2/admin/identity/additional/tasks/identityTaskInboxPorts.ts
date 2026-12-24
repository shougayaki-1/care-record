import 'server-only';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import type { IdentityInboxPorts } from './identityTaskInbox';

export const identityInboxPorts: IdentityInboxPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readTasks(organizationId) {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('list_attendance_v2_additional_identity_tasks', { p_organization_id: organizationId });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
