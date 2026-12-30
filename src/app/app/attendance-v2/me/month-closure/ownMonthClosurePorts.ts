import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsPorts';
import { ownManualWorkspacePin, readOwnDashboardAccess } from '../manual/ownDayReturn';
import type { OwnMonthClosurePorts } from './readOwnMonthClosure';

const { permitted, readWorkspace, readAdmission } = selfVerifiedActualsPorts;

export const ownMonthClosurePorts: OwnMonthClosurePorts = {
  permitted, readWorkspace, readAdmission,
  async readDashboardAccess(workspace, modeVersion) {
    return (await readOwnDashboardAccess(ownManualWorkspacePin(workspace), modeVersion)).state;
  },
  async readStatus(request) {
    if (!permitted()) return null;
    const db = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_month_progress', request);
    if (error) throw new Error('Month progress unavailable');
    return permitted() ? data : null;
  },
};
