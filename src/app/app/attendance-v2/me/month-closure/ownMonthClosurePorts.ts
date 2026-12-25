import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsPorts';
import type { OwnMonthClosurePorts } from './readOwnMonthClosure';

const { permitted, readWorkspace, readAdmission } = selfVerifiedActualsPorts;

export const ownMonthClosurePorts: OwnMonthClosurePorts = {
  permitted, readWorkspace, readAdmission,
  async readStatus(request) {
    if (!permitted()) return null;
    const db = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_month_closure_status', request);
    return error || !permitted() ? null : data;
  },
};
