import 'server-only';

import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { ordinaryPayrollAdjustmentWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollAdjustmentWeb';
import { readSelfAttendanceActiveWorkspace } from '../../../../../me/readSelfAttendanceWorkspace';

export function permittedOrdinaryAdjustment() {
  return isAttendanceV2RuntimePermitted()
    && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED === 'true';
}
type SessionClient = Awaited<ReturnType<typeof createSessionClient>>;
type RpcCall = (client: SessionClient) => PromiseLike<{ data: unknown; error: unknown }>;
async function invoke(call: RpcCall) {
  if (!permittedOrdinaryAdjustment()) return { status: 'denied' };
  const client = await createSessionClient();
  if (!permittedOrdinaryAdjustment()) return { status: 'denied' };
  const { data, error } = await call(client);
  return error ? null : data;
}

const scope = (ref: Readonly<{ organizationId: string; caseId: string }>) => ({
  p_organization_id: ref.organizationId, p_case_id: ref.caseId,
});
export const ordinaryAdjustment = ordinaryPayrollAdjustmentWeb({
  permitted: permittedOrdinaryAdjustment,
  workspace: readSelfAttendanceActiveWorkspace,
  proof: issueAttendanceV2PrivilegeDecisionReauth,
  read: ref => invoke(client => client.rpc('read_attendance_v2_ordinary_adjustment', scope(ref))),
  approve: args => invoke(client => client.rpc('approve_attendance_v2_ordinary_adjustment', {
    ...scope(args), p_review_id: args.reviewId, p_reauth_token: args.token,
  })),
  issue: args => invoke(client => client.rpc('issue_attendance_v2_ordinary_adjustment_csv', {
    ...scope(args), p_request_id: args.requestId,
  })),
  retrieve: args => invoke(client => client.rpc('retrieve_attendance_v2_ordinary_adjustment_csv', {
    ...scope(args), p_issuance_id: args.issuanceId, p_request_id: args.requestId,
  })),
});
