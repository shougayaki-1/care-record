import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { SchedulePorts } from './scheduleWorkbench';

export const scheduleWorkbenchPorts: SchedulePorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async admission(organizationId) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await client.rpc('read_attendance_v2_schedule_admission', { p_organization_id: organizationId });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async read(scope) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await client.rpc('read_attendance_v2_schedule_day', { p_organization_id: scope.organizationId, p_work_date: scope.day });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async readAbsences(scope) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const result = await client.rpc('read_attendance_v2_schedule_no_assignment_day', {
      p_organization_id: scope.organizationId, p_work_date: scope.day });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async proposeAbsence(scope) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const result = await client.rpc('propose_attendance_v2_schedule_no_assignment', {
      p_organization_id: scope.organizationId, p_work_date: scope.day, p_grant_version: scope.grantVersion,
      p_absence_pin: scope.absencePin, p_reason: scope.reason, ...(scope.expectedPrevious ? { p_expected_previous: scope.expectedPrevious } : {}),
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async confirmAbsence(scope) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const result = await client.rpc('confirm_attendance_v2_schedule_no_assignment', {
      p_organization_id: scope.organizationId, p_proposal_id: scope.proposalId,p_review_id: scope.reviewId,
      p_grant_version: scope.grantVersion,p_proof: scope.proof,
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async propose(scope) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const result = await client.rpc('propose_attendance_v2_schedule', {
      p_organization_id: scope.organizationId, p_work_date: scope.day, p_grant_version: scope.grantVersion,
      p_source_pin: scope.sourcePin, ...(scope.expectedPrevious ? { p_expected_previous: scope.expectedPrevious } : {}),
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async proof(password, scope) {
    return isAttendanceV2RuntimePermitted() ? (await issueAttendanceV2PrivilegeDecisionReauth(password, scope)).token : null;
  },
  async confirm(scope) {
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return 'held';
    const result = await client.rpc('confirm_attendance_v2_schedule', {
      p_organization_id: scope.organizationId, p_proposal_id: scope.proposalId, p_review_id: scope.reviewId,
      p_grant_version: scope.grantVersion, p_proof: scope.proof,
    });
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
};
