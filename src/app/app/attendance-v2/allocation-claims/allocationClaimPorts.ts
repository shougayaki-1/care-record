import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import type { Database } from '@/types/database.generated';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../me/readSelfAttendanceWorkspace';
import { allocationClaimWeb } from './allocationClaimWeb';

export function allocationClaimEnabled(){
 return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ALLOCATION_CLAIM_ENABLED==='true';
}
// Official 244-generated RPC contract; the SQL action accepts explicit NULL
// for exactly one mutually exclusive operand/decision even though generated
// function Args use string for both. Keep that exception narrow and retain
// strict unknown-response validation in allocationClaimWeb.
type ActArgs=Database['public']['Functions']['act_attendance_v2_allocation_claim']['Args'];
type NullableActArgs=Omit<ActArgs,'p_operand'|'p_decision'|'p_stage'>&{
 p_operand:string|null;p_decision:'confirmed'|'returned'|null;p_stage:'submit'|'confirm';
};
type SessionClient=Awaited<ReturnType<typeof createSessionClient>>;
type Reply=PromiseLike<{data:unknown;error:unknown}>;
async function invoke(call:(client:SessionClient)=>Reply){
 if(!allocationClaimEnabled())return null;
 const client=await createSessionClient();
 if(!allocationClaimEnabled())return null;
 const r=await call(client);
 return r.error||!allocationClaimEnabled()?null:r.data;
}
export const allocationClaimReader=allocationClaimWeb({
 permitted:allocationClaimEnabled,workspace:readSelfAttendanceActiveWorkspace,
 list:(org,after)=>invoke(client=>client.rpc('list_attendance_v2_allocation_claims',
   {p_organization_id:org,...(after===null?{}:{p_after:after})})),
 read:ref=>invoke(client=>client.rpc('read_attendance_v2_allocation_claim',{p_organization_id:ref.organizationId,p_case_id:ref.caseId})),
 proof:issueAttendanceV2PrivilegeDecisionReauth,
 act:cmd=>{
  const args:NullableActArgs={p_organization_id:cmd.organizationId,p_case_id:cmd.caseId,p_action_id:cmd.actionId,
   p_stage:cmd.stage,p_operand:cmd.operand,p_decision:cmd.decision,p_reauth_token:cmd.token};
  // PostgreSQL requires these explicit null arguments; never substitute empty
  // strings or omit them. Stage/operand/decision were checked by the reader.
  return invoke(client=>client.rpc('act_attendance_v2_allocation_claim',args as ActArgs));
 },
});
export async function readAllocationClaimEntry(beforeFinal:()=>Promise<unknown>){
 const found=await allocationClaimReader.readInbox(null,beforeFinal);
 if(!found?.tasks.length||!allocationClaimEnabled())return null;
 const deadline=Math.min(...found.tasks.map(task=>Date.parse(task.expiresAt)));
 return deadline>Date.now()?{workspace:found.workspace,available:true as const,deadline}:null;
}
