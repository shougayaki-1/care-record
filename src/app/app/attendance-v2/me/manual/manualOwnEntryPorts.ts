import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import type { ManualEntryPorts } from './manualOwnEntryWeb';

/** Only the purpose-specific authenticated RPCs in 214 can read or write. */
export const manualOwnEntryPorts: ManualEntryPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readDay({ organizationId, workDate }) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('read_attendance_v2_manual_initial_day', {
      p_organization_id: organizationId, p_work_date: workDate,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async submitDay(request) {
    if (!isAttendanceV2RuntimePermitted()) return { status: 'denied' };
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return { status: 'denied' };
    const { data, error } = await client.rpc('submit_attendance_v2_manual_initial_day', {
      p_organization_id: request.organizationId, p_work_date: request.workDate,
      p_mode_version: request.modeVersion, p_grant_version: request.grantVersion, p_binding_version: request.bindingVersion,
      p_selection_revision: request.selectionRevision, p_selection_head_version: request.selectionHeadVersion,
      p_request_id: request.requestId, p_confirm_complete: request.confirmComplete,
      p_intervals: request.intervals.map(({ kind, startSecond, endSecond }) => ({ kind, startSecond, endSecond })),
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
