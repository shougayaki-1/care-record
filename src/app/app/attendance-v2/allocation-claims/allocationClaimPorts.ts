import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { allocationClaimWeb } from './allocationClaimWeb';

export function allocationClaimEnabled(){
 return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED==='true';
}
// Narrow pre-typegen boundary, aligned with 451's exact RPC signatures.
// Replace this adapter with generated RPC typing after native migrations and
// official typegen have been verified; responses always stay unknown here.
type Reply=PromiseLike<{data:unknown;error:unknown}>;
type ClaimRpc={
 (name:'list_attendance_v2_allocation_claims',args:{p_organization_id:string;p_after:string|null}):Reply;
 (name:'read_attendance_v2_allocation_claim',args:{p_organization_id:string;p_case_id:string}):Reply;
 (name:'act_attendance_v2_allocation_claim',args:{p_organization_id:string;p_case_id:string;p_action_id:string;p_stage:'submit'|'confirm';p_operand:string|null;p_decision:'confirmed'|'returned'|null;p_reauth_token:string}):Reply;
};
async function invoke(call:(rpc:ClaimRpc)=>Reply){
 if(!allocationClaimEnabled())return null;
 const client=await createSessionClient();
 if(!allocationClaimEnabled())return null;
 const rpc=client.rpc.bind(client) as unknown as ClaimRpc;
 const r=await call(rpc);
 return r.error||!allocationClaimEnabled()?null:r.data;
}
export const allocationClaimReader=allocationClaimWeb({
 permitted:allocationClaimEnabled,workspace:readSelfAttendanceActiveWorkspace,
 list:(org,after)=>invoke(rpc=>rpc('list_attendance_v2_allocation_claims',{p_organization_id:org,p_after:after})),
 read:ref=>invoke(rpc=>rpc('read_attendance_v2_allocation_claim',{p_organization_id:ref.organizationId,p_case_id:ref.caseId})),
 proof:issueAttendanceV2PrivilegeDecisionReauth,
 act:cmd=>invoke(rpc=>rpc('act_attendance_v2_allocation_claim',{p_organization_id:cmd.organizationId,p_case_id:cmd.caseId,
   p_action_id:cmd.actionId,p_stage:cmd.stage,p_operand:cmd.operand,p_decision:cmd.decision,p_reauth_token:cmd.token})),
});
export async function readAllocationClaimEntry(beforeFinal:()=>Promise<unknown>){
 const found=await allocationClaimReader.readInbox(null,beforeFinal);
 if(!found?.tasks.length||!allocationClaimEnabled())return null;
 const deadline=Math.min(...found.tasks.map(task=>Date.parse(task.expiresAt)));
 return deadline>Date.now()?{workspace:found.workspace,available:true as const,deadline}:null;
}
