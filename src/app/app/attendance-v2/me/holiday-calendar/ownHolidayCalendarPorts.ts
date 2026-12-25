import 'server-only';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';
import type { OwnHolidayCalendarPorts } from './ownHolidayCalendar';

export const ownHolidayCalendarPorts: OwnHolidayCalendarPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async admission(org, periodStart) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const r = await db.rpc('read_attendance_v2_self_verified_actuals_admission', { p_organization_id: org,
      ...(periodStart ? { p_period_start: periodStart } : {}) });
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
  async read(q) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const r = await db.rpc('read_attendance_v2_own_holiday_calendar', { p_organization_id: q.organizationId,
      p_period_start: q.periodStart, p_mode_version: q.modeVersion, p_grant_version: q.grantVersion });
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
};
