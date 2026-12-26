import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../me/actuals/selfVerifiedActualsPorts';
import type { OwnVisitReferencePorts } from './readOwnVisitReferencePage';

export const ownVisitReferencePorts: OwnVisitReferencePorts = {
  permitted: selfVerifiedActualsPorts.permitted,
  readWorkspace: selfVerifiedActualsPorts.readWorkspace,
  readAdmission: selfVerifiedActualsPorts.readAdmission,
  async readConfirmedDuty(request) {
    if (!selfVerifiedActualsPorts.permitted()) return null;
    const db = await createSessionClient();
    if (!selfVerifiedActualsPorts.permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_visit_duty_day', request);
    return error || !selfVerifiedActualsPorts.permitted() ? null : data;
  },
  async readDay(request) {
    if (!selfVerifiedActualsPorts.permitted()) return null;
    const db = await createSessionClient();
    if (!selfVerifiedActualsPorts.permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_own_visit_reference_day', request);
    return error ? null : data;
  },
};
