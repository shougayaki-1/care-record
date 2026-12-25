import 'server-only';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import type { IdentityInboxPorts, IdentityPagePorts } from './identityTaskInbox';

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

export const identityPagePorts: IdentityPagePorts = {
  permitted: identityInboxPorts.permitted,
  readWorkspace: identityInboxPorts.readWorkspace,
  async readPage(organizationId, after) {
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('list_attendance_v2_additional_identity_task_page', {
      p_organization_id: organizationId, ...(after ? { p_after_id: after.id, p_after_stage: after.stage } : {}),
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
