import 'server-only';
import { sanitizeDbError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { ordinaryPayrollCandidateEnabled } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { payrollVerificationHandler } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationWeb';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';

export function payrollSourceVerificationEnabled() {
  return ordinaryPayrollCandidateEnabled()
    && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED === 'true'
    && process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_SOURCE_VERIFICATION_ENABLED === 'true';
}

type Client = Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call: (client: Client) => PromiseLike<{ data: unknown; error: unknown }>) {
  if (!payrollSourceVerificationEnabled()) return null;
  const client = await createSessionClient();
  if (!payrollSourceVerificationEnabled()) return null;
  const { data, error } = await call(client);
  if (error) throw sanitizeDbError(error, 'verifyAttendanceV2PayrollSource');
  return payrollSourceVerificationEnabled() ? data : null;
}

export const payrollSourceVerification = payrollVerificationHandler({
  permitted: payrollSourceVerificationEnabled,
  workspace: readSelfAttendanceActiveWorkspace,
  proof: issueAttendanceV2PrivilegeDecisionReauth,
  read: ref => invoke(c => c.rpc('read_attendance_v2_payroll_verification', {
    p_organization_id: ref.organizationId, p_case_id: ref.caseId,
  })),
  apply: a => invoke(c => c.rpc('apply_attendance_v2_payroll_verification', {
    p_organization_id: a.organizationId, p_case_id: a.caseId,
    p_stage: a.stage, p_expected_pin: a.pin, p_request_id: a.requestId, p_reauth_token: a.token,
  })),
});
