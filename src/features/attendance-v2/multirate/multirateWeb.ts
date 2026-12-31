import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {issueAttendanceV2PrivilegeDecisionReauth} from '@/utils/supabase/reauth';
import {readSelfAttendanceActiveWorkspace} from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import {isAttendanceV2RuntimePermitted} from '../access/runtimeSwitch';
import {allocationValueCandidateEnabled} from '@/app/app/attendance-v2/admin/allocation-value-policy/allocationValuePorts';
import {multirateReader} from './multirateReader';
export function multirateEnabled(){return isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_CANDIDATE_ENABLED==='true'&&process.env.CARE_RECORD_ATTENDANCE_V2_PAYROLL_VALUE_EVIDENCE_ENABLED==='true'&&process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED==='true';}
export const multirateDeadlineLive=(deadline:number)=>deadline>Date.now();
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
 if(!multirateEnabled())return null;const c=await createSessionClient();if(!multirateEnabled())return null;
 const x=await call(c);return x.error||!multirateEnabled()?null:x.data;
}
export const multirate=multirateReader({permitted:multirateEnabled,workspace:readSelfAttendanceActiveWorkspace,
 list:org=>invoke(c=>c.rpc('list_attendance_v2_multirate_offers',{p_organization_id:org})),
 offer:(org,offerId)=>invoke(c=>c.rpc('read_attendance_v2_multirate_offer',{p_organization_id:org,p_offer_id:offerId})),
 probe:(org,caseId)=>invoke(c=>c.rpc('probe_attendance_v2_multirate_candidate',{p_organization_id:org,p_close_case_id:caseId})),
 visitBasis:(org,caseId)=>invoke(c=>allocationValueCandidateEnabled()
  ?c.rpc('read_attendance_v2_multirate_visit_basis',{p_organization_id:org,p_close_case_id:caseId})
  :Promise.resolve({data:null,error:null})),
 candidate:(org,caseId)=>invoke(c=>c.rpc('read_attendance_v2_multirate_candidate',{p_organization_id:org,p_close_case_id:caseId})),
 proof:issueAttendanceV2PrivilegeDecisionReauth,
 submit:(org,offerId,actionId,stage,proof)=>invoke(c=>c.rpc('confirm_attendance_v2_multirate_stage',{p_organization_id:org,p_offer_id:offerId,p_action_id:actionId,p_stage:stage,p_reauth_token:proof})),
});
