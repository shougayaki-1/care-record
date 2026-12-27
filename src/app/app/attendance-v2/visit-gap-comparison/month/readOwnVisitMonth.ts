import 'server-only';

import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { selfVerifiedActualsPorts } from '../../me/actuals/selfVerifiedActualsPorts';
import { resolveSelfAttendanceMonth } from '../../me/selfAttendanceMonth';
import { admissionSchema, monthSchema, sameWorkspace } from '../readOwnVisitReferencePage';
import { parseVisitMonth } from './visitMonth';

const query = z.strictObject({ month: monthSchema });
const { permitted, readWorkspace, readAdmission } = selfVerifiedActualsPorts;
const jstDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });

/** Only this opt-in page reads the monthly provider. Its two passes compare
 * the native source/declaration/approval pins and own authority per day.
 * Recheck the browser identity and pinned #240 month around that RPC. */
export async function readOwnVisitMonth(input: unknown, now: Date) {
  if (!permitted()) return null;
  const selection = query.safeParse(input);
  if (!selection.success) return null;
  const month = resolveSelfAttendanceMonth(selection.data.month, now);
  if (!month) return null;
  try {
    const workspace = await readWorkspace();
    if (!workspace?.sessionId || !permitted()) return null;
    const { organizationId } = workspace;
    const start = month.period.startDate;
    const admit = async () => admissionSchema.safeParse(await readAdmission(organizationId, start)).data;
    const initial = await admit();
    if (!initial || initial.month !== month.month || !permitted() ||
      !sameWorkspace(workspace, await readWorkspace()) || !permitted()) return null;
    let value: unknown;
    try {
      const db = await createSessionClient();
      if (!permitted()) return null;
      const { data, error } = await db.rpc('read_attendance_v2_own_visit_month', {
        p_organization_id: organizationId, p_period_start: start,
        p_mode_version: initial.modeVersion, p_grant_version: initial.grantVersion,
      });
      if (!error) value = data;
    } catch {
      // An unavailable provider supplies neither a zero nor a previous result.
    }
    if (!permitted()) return null;
    const latest = await admit();
    if (!latest || latest.month !== initial.month || latest.grantVersion !== initial.grantVersion ||
      latest.modeVersion !== initial.modeVersion || !permitted() ||
      !sameWorkspace(workspace, await readWorkspace()) || !permitted()) return null;
    const today = jstDay.format(now);
    return { month, result: today === jstDay.format(new Date()) ? parseVisitMonth(value, month, today) : null };
  } catch { return null; }
}
