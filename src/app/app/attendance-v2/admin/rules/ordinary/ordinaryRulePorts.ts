import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { ordinaryRuleWeb,type OrdinaryRulePorts } from './ordinaryRuleWeb';

export const ordinaryRuleEnabled=isAttendanceV2RuntimePermitted;
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
  if(!ordinaryRuleEnabled())return null;
  const client=await createSessionClient();
  if(!ordinaryRuleEnabled())return null;
  const result=await call(client);
  return result.error||!ordinaryRuleEnabled()?null:result.data;
}
export const ordinaryRulePorts:OrdinaryRulePorts={
  permitted:ordinaryRuleEnabled,workspace:readSelfAttendanceActiveWorkspace,
  list:(org,after)=>invoke(c=>c.rpc('list_attendance_v2_ordinary_rule_tasks',{
    p_organization_id:org,...(after!==null?{p_after_id:after}:{}),
  })),
  read:r=>invoke(c=>c.rpc('read_attendance_v2_ordinary_rule_task',{p_organization_id:r.organizationId,p_case_id:r.caseId})),
  proof:issueAttendanceV2PrivilegeDecisionReauth,
  submit:r=>{
    const args={p_organization_id:r.organizationId,p_case_id:r.caseId,p_review_id:r.reviewId,p_reauth_token:r.token};
    return r.stage==='propose'?invoke(c=>c.rpc('propose_attendance_v2_ordinary_rule',args)):
      invoke(c=>c.rpc('confirm_attendance_v2_ordinary_rule',args));
  },
};
export const ordinaryRuleReader=ordinaryRuleWeb(ordinaryRulePorts);
