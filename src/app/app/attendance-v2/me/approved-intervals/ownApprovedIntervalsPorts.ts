import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../actuals/selfVerifiedActualsPorts';
import type { OwnApprovedIntervalsPorts } from './readOwnApprovedIntervalsPage';

const { permitted, readWorkspace, readAdmission } = selfVerifiedActualsPorts;

export const ownApprovedIntervalsPorts: OwnApprovedIntervalsPorts = {
  permitted, readWorkspace, readAdmission,
  async readDay(request) {
    if (!permitted()) return null;
    const db = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_approved_day_intervals', request);
    return error || !permitted() ? null : data;
  },
};
