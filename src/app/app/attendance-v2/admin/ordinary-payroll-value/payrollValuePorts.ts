import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { payrollValueWeb } from './payrollValueWeb';

export function payrollValueEvidenceEnabled(){
  return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED==='true';
}
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(c:Client)=>PromiseLike<{data:unknown;error:unknown}>){
  if(!payrollValueEvidenceEnabled())return null;
  const c=await createSessionClient();
  if(!payrollValueEvidenceEnabled())return null;
  const r=await call(c);
  return r.error||!payrollValueEvidenceEnabled()?null:r.data;
}
export const payrollValueReader=payrollValueWeb({
  permitted:payrollValueEvidenceEnabled,workspace:readSelfAttendanceActiveWorkspace,
  list:org=>invoke(c=>c.rpc('list_attendance_v2_payroll_ordinary_value_cases',{p_organization_id:org})),
  read:ref=>invoke(c=>c.rpc('read_attendance_v2_payroll_ordinary_value_case',{p_organization_id:ref.organizationId,p_case_id:ref.caseId})),
  proof:issueAttendanceV2PrivilegeDecisionReauth,
  submit:ref=>invoke(c=>c.rpc('confirm_attendance_v2_payroll_ordinary_value_stage',{
    p_organization_id:ref.organizationId,p_case_id:ref.caseId,p_action_id:ref.actionId,p_stage:ref.stage,p_reauth_token:ref.token,
  })),
});
export async function readPayrollValueEntry(beforeFinal:()=>Promise<unknown>){
  const found=await payrollValueReader.readInbox(beforeFinal);
  if(!found?.tasks.length||!payrollValueEvidenceEnabled())return null;
  const deadline=(stage:'propose'|'confirm')=>{
    const times=found.tasks.flatMap(t=>t.stage===stage&&t.expiresAt!==null?[Date.parse(t.expiresAt)]:[]);
    return times.length?Math.max(...times):null;
  };
  return {workspace:found.workspace,proposalUntil:deadline('propose'),confirmationUntil:deadline('confirm'),
    selected:found.tasks.some(t=>t.stage==='selected')};
}
