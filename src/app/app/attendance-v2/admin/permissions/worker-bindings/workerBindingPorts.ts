import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {issueAttendanceV2PrivilegeDecisionReauth} from '@/utils/supabase/reauth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {readSelfAttendanceActiveWorkspace} from '../../../me/readSelfAttendanceWorkspace';
import type {WorkerBindingPorts} from './workerBindingWeb';
const allowed=isAttendanceV2RuntimePermitted;
async function mutate(method:'confirm_attendance_v2_worker_binding_case'|'apply_attendance_v2_worker_binding_case',s:{organizationId:string;caseId:string;reviewId:string},token:string){
 if(!allowed())return null;const db=await createSessionClient();if(!allowed())return null;
 const {data,error}=await db.rpc(method,{p_organization_id:s.organizationId,p_case_id:s.caseId,p_review_id:s.reviewId,p_reauth_token:token});
 return error||!allowed()?null:data;
}
export const workerBindingPorts:WorkerBindingPorts={
 permitted:allowed,readWorkspace:readSelfAttendanceActiveWorkspace,
 async readPage(org,after){if(!allowed())return null;const db=await createSessionClient();if(!allowed())return null;
  const {data,error}=await db.rpc('list_attendance_v2_worker_binding_tasks',{p_organization_id:org,...(after?{p_after_id:after}:{})});return error||!allowed()?null:data;},
 async readCase(s){if(!allowed())return null;const db=await createSessionClient();if(!allowed())return null;
  const {data,error}=await db.rpc('read_attendance_v2_worker_binding_case',{p_organization_id:s.organizationId,p_case_id:s.caseId});return error||!allowed()?null:data;},
 async proof(password,binding){if(!allowed())return null;const {token}=await issueAttendanceV2PrivilegeDecisionReauth(password,binding);return allowed()?token:null;},
 review:(s,t)=>mutate('confirm_attendance_v2_worker_binding_case',s,t),apply:(s,t)=>mutate('apply_attendance_v2_worker_binding_case',s,t)
};
