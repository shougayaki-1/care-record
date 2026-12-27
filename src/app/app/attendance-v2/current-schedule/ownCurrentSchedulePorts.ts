import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../me/actuals/selfVerifiedActualsPorts';
import type { OwnCurrentSchedulePorts } from './ownCurrentScheduleWeb';

export const ownCurrentSchedulePorts: OwnCurrentSchedulePorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: selfVerifiedActualsPorts.readWorkspace,
  readAdmission: selfVerifiedActualsPorts.readAdmission,
  readActuals: selfVerifiedActualsPorts.readMonth,
  async readCurrentPlan(selection) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_current_schedule', selection);
    return error ? null : data;
  },
};
