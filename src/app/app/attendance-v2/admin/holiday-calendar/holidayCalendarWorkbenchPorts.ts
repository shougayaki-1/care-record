import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { HolidayCalendarPorts } from './holidayCalendarWorkbench';

export const holidayCalendarPorts: HolidayCalendarPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async admission(org) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const r = await db.rpc('read_attendance_v2_holiday_calendar_admission', { p_organization_id: org });
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
  async read(q) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const r = await db.rpc('read_attendance_v2_holiday_calendar', { p_organization_id: q.organizationId,
      p_period_from: q.from, p_period_until: q.until });
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
  async propose(q) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const args = { p_organization_id: q.organizationId,
      p_period_from: q.from, p_period_until: q.until, p_grant_version: q.grantVersion, p_expected_head: q.headPin,
      p_days: q.input.days, p_adjustments: q.input.adjustments, p_reason: q.input.reason };
    const r = q.schedulePin
      ? await db.rpc('propose_attendance_v2_holiday_calendar_with_schedule', { ...args, p_expected_schedule_pin: q.schedulePin })
      : await db.rpc('propose_attendance_v2_holiday_calendar', args);
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
  async proof(password, scope) {
    return isAttendanceV2RuntimePermitted() ? (await issueAttendanceV2PrivilegeDecisionReauth(password, scope)).token : null;
  },
  async confirm(q) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const db = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const r = await db.rpc('confirm_attendance_v2_holiday_calendar', { p_organization_id: q.organizationId,
      p_grant_version: q.grantVersion, p_proposal_id: q.proposalId, p_review_id: q.reviewId, p_proof: q.proof });
    return !isAttendanceV2RuntimePermitted() || r.error ? null : r.data;
  },
};
