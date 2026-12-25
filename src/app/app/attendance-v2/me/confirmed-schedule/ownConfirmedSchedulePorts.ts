import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import type { OwnConfirmedSchedulePorts } from './ownConfirmedSchedule';

export const ownConfirmedSchedulePorts: OwnConfirmedSchedulePorts = {
  enabled: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async admission(organizationId, month) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await client.rpc('read_attendance_v2_self_verified_actuals_admission', {
      p_organization_id: organizationId, ...(month ? { p_period_start: month + '-01' } : {}),
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async read(ref) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await client.rpc('read_attendance_v2_own_confirmed_schedule', {
      p_organization_id: ref.organizationId, p_period_start: ref.month + '-01', p_mode_version: ref.modeVersion,
      p_grant_version: ref.grantVersion,
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
};
