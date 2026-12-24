import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { ordinaryApprovalInboxWeb } from './ordinaryApprovalInboxWeb';

export const ordinaryApprovalInboxHandler = ordinaryApprovalInboxWeb({
  enabled: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async list(organizationId) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('list_attendance_v2_ordinary_approval_tasks', { p_organization_id: organizationId });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async start(organizationId, offerId) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('start_attendance_v2_ordinary_offer', {
      p_organization_id: organizationId, p_offer_id: offerId,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
});
