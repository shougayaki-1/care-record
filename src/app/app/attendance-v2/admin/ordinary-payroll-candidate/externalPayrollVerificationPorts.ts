import 'server-only';
import { sanitizeDbError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { externalPayrollVerificationHandler } from '@/features/attendance-v2/ordinary-payroll-candidate/externalPayrollVerificationWeb';
import { readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { payrollSourceVerificationEnabled } from './payrollVerificationPorts';

type Client = Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
  if(!payrollSourceVerificationEnabled())return null;
  const client=await createSessionClient();
  if(!payrollSourceVerificationEnabled())return null;
  const {data,error}=await call(client);
  if(error)throw sanitizeDbError(error,'verifyAttendanceV2ExternalPayroll');
  return payrollSourceVerificationEnabled()?data:null;
}
export const externalPayrollVerification=externalPayrollVerificationHandler({
  permitted:payrollSourceVerificationEnabled,workspace:readSelfAttendanceActiveWorkspace,
  comparison:readOrdinaryPayrollCandidateReceipt,
  read:s=>invoke(c=>c.rpc('read_attendance_v2_external_payroll_case',{p_organization_id:s.organizationId,p_case_id:s.caseId})),
  proof:issueAttendanceV2PrivilegeDecisionReauth,
  apply:s=>invoke(c=>c.rpc('apply_attendance_v2_external_payroll_result',{p_organization_id:s.organizationId,p_result_id:s.resultId,p_stage:s.stage,
    p_expected_pin:s.pin,p_request_id:s.requestId,p_reauth_token:s.token})),
});
