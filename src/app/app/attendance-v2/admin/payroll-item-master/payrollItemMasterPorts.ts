import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {issueAttendanceV2PrivilegeDecisionReauth} from '@/utils/supabase/reauth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {readSelfAttendanceActiveWorkspace} from '../../me/readSelfAttendanceWorkspace';
import {payrollItemMasterWeb} from './payrollItemMasterWeb';

export function payrollItemMasterEnabled(){
  return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_ITEM_MASTER_ENABLED==='true';
}
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
  if(!payrollItemMasterEnabled())return null;
  const c=await createSessionClient();
  if(!payrollItemMasterEnabled())return null;
  const v=await call(c);
  return v.error||!payrollItemMasterEnabled()?null:v.data;
}
export const payrollItemMasterReader=payrollItemMasterWeb({
  permitted:payrollItemMasterEnabled,readWorkspace:readSelfAttendanceActiveWorkspace,
  list:org=>invoke(c=>c.rpc('list_attendance_v2_payroll_item_master_cases',{p_organization_id:org})),
  read:ref=>invoke(c=>c.rpc('read_attendance_v2_payroll_item_master_case',{p_organization_id:ref.organizationId,p_case_id:ref.caseId})),
  proof:issueAttendanceV2PrivilegeDecisionReauth,
  submit:ref=>invoke(c=>c.rpc('confirm_attendance_v2_payroll_item_master_stage',{
    p_organization_id:ref.organizationId,p_case_id:ref.caseId,p_action_id:ref.actionId,p_stage:ref.stage,p_reauth_token:ref.token,
  })),
});
export async function readPayrollItemMasterEntry(){
  const q=await payrollItemMasterReader.list();
  if(!q||!payrollItemMasterEnabled())return null;
  const maxDeadline=(stage:'propose'|'confirm')=>{
    const times=q.tasks.flatMap(t=>t.stage===stage&&t.expiresAt?[Date.parse(t.expiresAt)]:[]);
    return times.length?Math.max(...times):null;
  };
  return {workspace:q.workspace,proposalUntil:maxDeadline('propose'),confirmationUntil:maxDeadline('confirm'),
    selected:q.tasks.some(t=>t.stage==='selected')};
}
