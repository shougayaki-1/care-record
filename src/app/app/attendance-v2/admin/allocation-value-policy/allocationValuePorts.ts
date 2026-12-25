import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {issueAttendanceV2PrivilegeDecisionReauth} from '@/utils/supabase/reauth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {ordinaryPayrollCandidateEnabled} from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import {allocationClaimEnabled} from '../../allocation-claims/allocationClaimPorts';
import {readSelfAttendanceActiveWorkspace} from '../../me/readSelfAttendanceWorkspace';
import {allocationValueWeb} from './allocationValueWeb';

export function allocationValuePolicyEnabled(){
 return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_POLICY_ENABLED==='true';
}
export function allocationValueCandidateEnabled(){
 return ordinaryPayrollCandidateEnabled()&&allocationClaimEnabled()&&process.env.CARE_RECORD_ATTENDANCE_V2_ALLOCATION_VALUE_CANDIDATE_ENABLED==='true';
}
// Native 460–462 have not yet been applied or officially type-generated.
// Keep this temporary exact-name/argument boundary narrow; do not edit
// generated database types. All results remain unknown/strictly validated.
type Reply=PromiseLike<{data:unknown;error:unknown}>;
type Rpc={
 (name:'list_attendance_v2_allocation_value_policies',args:{p_organization_id:string;p_after:string|null}):Reply;
 (name:'read_attendance_v2_allocation_value_policy',args:{p_organization_id:string;p_case_id:string}):Reply;
 (name:'confirm_attendance_v2_allocation_value_policy_stage',args:{p_organization_id:string;p_case_id:string;p_action_id:string;p_stage:'propose'|'confirm';p_reauth_token:string}):Reply;
 (name:'list_attendance_v2_allocation_value_claims',args:{p_organization_id:string;p_close_case_id:string;p_after:string|null}):Reply;
 (name:'read_attendance_v2_allocation_value_candidate',args:{p_organization_id:string;p_close_case_id:string;p_claim_id:string}):Reply;
};
async function invoke(permitted:()=>boolean,call:(rpc:Rpc)=>Reply){
 if(!permitted())return null;const client=await createSessionClient();if(!permitted())return null;
 const r=await call(client.rpc.bind(client) as unknown as Rpc);
 return r.error||!permitted()?null:r.data;
}
export const allocationValueReader=allocationValueWeb({
 policyPermitted:allocationValuePolicyEnabled,candidatePermitted:allocationValueCandidateEnabled,workspace:readSelfAttendanceActiveWorkspace,
 listPolicy:(org,after)=>invoke(allocationValuePolicyEnabled,rpc=>rpc('list_attendance_v2_allocation_value_policies',{p_organization_id:org,p_after:after})),
 readPolicy:ref=>invoke(allocationValuePolicyEnabled,rpc=>rpc('read_attendance_v2_allocation_value_policy',{p_organization_id:ref.organizationId,p_case_id:ref.caseId})),
 reauth:issueAttendanceV2PrivilegeDecisionReauth,
 actPolicy:v=>invoke(allocationValuePolicyEnabled,rpc=>rpc('confirm_attendance_v2_allocation_value_policy_stage',
  {p_organization_id:v.organizationId,p_case_id:v.caseId,p_action_id:v.actionId,p_stage:v.stage,p_reauth_token:v.token})),
 listClaims:(org,closeCaseId,after)=>invoke(allocationValueCandidateEnabled,rpc=>rpc('list_attendance_v2_allocation_value_claims',
  {p_organization_id:org,p_close_case_id:closeCaseId,p_after:after})),
 readLine:(org,closeCaseId,claimId)=>invoke(allocationValueCandidateEnabled,rpc=>rpc('read_attendance_v2_allocation_value_candidate',
  {p_organization_id:org,p_close_case_id:closeCaseId,p_claim_id:claimId})),
});
export async function readAllocationValuePolicyEntry(beforeFinal:()=>Promise<unknown>){
 const found=await allocationValueReader.readPolicyInbox(null,beforeFinal);
 return found?.tasks.length&&allocationValuePolicyEnabled()&&found.deadline>Date.now()
  ?{workspace:found.workspace,available:true as const,deadline:found.deadline}:null;
}
