import 'server-only';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import type { MonthDiscoveryPorts } from './monthDiscoveryWeb';

export const monthDiscoveryPorts: MonthDiscoveryPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readPage(organizationId, afterCaseId) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('list_attendance_v2_month_revision_months_page', {
      p_organization_id: organizationId,
      ...(afterCaseId ? { p_after_case_id: afterCaseId } : {}),
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
