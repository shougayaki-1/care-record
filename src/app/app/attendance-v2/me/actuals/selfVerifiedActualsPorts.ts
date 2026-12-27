import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import type { SelfVerifiedActualsPorts } from './selfVerifiedActualsWeb';

export const selfVerifiedActualsPorts: SelfVerifiedActualsPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readAdmission(organizationId, periodStart) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_self_verified_actuals_admission', {
      p_organization_id: organizationId,
      ...(periodStart ? { p_period_start: periodStart } : {}),
    });
    return error ? null : data;
  },
  async readCorrectionNavigation(workspace, modeVersion, day) {
    const { readOwnCorrectionNavigation } = await import('../../manualRevisionServer');
    return readOwnCorrectionNavigation(workspace, modeVersion, day);
  },
  async readManualDaily(request) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_manual_daily_comparison', request);
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async readMonth(request) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_self_verified_actuals', request);
    return error ? null : data;
  },
};
