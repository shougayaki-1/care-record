import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { CloseCasePorts } from './closeCaseWeb';

export const closeCasePorts: CloseCasePorts = {
  permitted: isAttendanceV2RuntimePermitted,
  workspace: readSelfAttendanceActiveWorkspace,
  async read(lane, scope) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const args = { p_organization_id: scope.organizationId, p_case_id: scope.caseId };
    const result = lane === 'nonwork' ? await client.rpc('read_attendance_v2_nonwork_case', args)
      : await client.rpc('read_attendance_v2_month_close_case', args);
    return !isAttendanceV2RuntimePermitted() || result.error ? null : result.data;
  },
  async totals({ organizationId, caseId }) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('read_attendance_v2_multi_office_totals', {
      p_organization_id: organizationId, p_case_id: caseId,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async proof(password, scope) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    return (await issueAttendanceV2PrivilegeDecisionReauth(password, scope)).token;
  },
  async confirm(lane, scope) {
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return false;
    const args = { p_organization_id: scope.organizationId, p_case_id: scope.caseId, p_review_id: scope.reviewId, p_proof: scope.proof };
    const result = lane === 'nonwork' ? await client.rpc('confirm_attendance_v2_nonwork_case', args)
      : scope.revision === null ? null : await client.rpc('confirm_attendance_v2_month_close_case', { ...args, p_candidate_revision: scope.revision });
    return !isAttendanceV2RuntimePermitted() || !result || result.error ? null : result.data;
  },
};
