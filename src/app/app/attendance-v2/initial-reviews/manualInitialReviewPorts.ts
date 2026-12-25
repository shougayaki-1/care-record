import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import type { ManualReviewPorts } from './manualInitialReviewWeb';

export const manualInitialReviewPorts: ManualReviewPorts = {
  permitted: isAttendanceV2RuntimePermitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async listCases({ organizationId, workDate }) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('list_attendance_v2_manual_review_queue', {
      p_organization_id: organizationId, p_work_date: workDate,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async readCase({ organizationId, caseId }) {
    if (!isAttendanceV2RuntimePermitted()) return null;
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return null;
    const { data, error } = await client.rpc('read_attendance_v2_manual_review_day', {
      p_organization_id: organizationId, p_case_id: caseId,
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
  async writeCase(request) {
    if (!isAttendanceV2RuntimePermitted()) return { status: 'denied' };
    const client = await createSessionClient();
    if (!isAttendanceV2RuntimePermitted()) return { status: 'denied' };
    const { data, error } = await client.rpc('write_attendance_v2_manual_review_day', {
      p_organization_id: request.organizationId, p_case_id: request.caseId,
      p_source_revision: request.sourceRevision, p_view_grant_version: request.viewGrantVersion,
      p_approve_grant_version: request.approveGrantVersion, p_mode_version: request.modeVersion,
      p_policy_version: request.policyVersion, p_request_id: request.requestId, p_operation: request.operation,
      ...(request.decisionVersion !== null ? { p_expected_decision_version: request.decisionVersion } : {}),
      ...(request.reason !== null ? { p_reason: request.reason } : {}),
    });
    return error || !isAttendanceV2RuntimePermitted() ? null : data;
  },
};
