import 'server-only';
import { isAttendanceV2RuntimePermitted as permitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import type { ImpactPorts } from './impactWeb';

export const impactPorts: ImpactPorts = {
  permitted,
  readWorkspace: readSelfAttendanceActiveWorkspace,
  async readCase({ organizationId, caseId }) {
    if (!permitted()) return null;
    const db = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await db.rpc('read_attendance_v2_identity_impact', {
      p_organization_id: organizationId, p_case_id: caseId,
    });
    return error || !permitted() ? null : data;
  },
  async proof(password, binding) {
    if (!permitted()) return null;
    const { token } = await issueAttendanceV2PrivilegeDecisionReauth(password, binding);
    return permitted() ? token : null;
  },
  async refer({ organizationId, caseId, reviewId, pin }, token) {
    if (!permitted()) return null;
    const db = await createSessionClient();
    if (!permitted()) return null;
    const { data, error } = await db.rpc('confirm_attendance_v2_identity_impact', {
      p_organization_id: organizationId, p_case_id: caseId, p_review_id: reviewId,
      p_pin: pin, p_reauth_token: token,
    });
    return error || !permitted() ? null : data;
  },
};
