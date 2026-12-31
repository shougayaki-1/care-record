import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {readSelfAttendanceActiveWorkspace} from '../../../../me/readSelfAttendanceWorkspace';
import type {RuleHistoryPorts} from './ruleHistoryWeb';
export const ruleHistoryPorts:RuleHistoryPorts={
 permitted:isAttendanceV2RuntimePermitted,readWorkspace:readSelfAttendanceActiveWorkspace,
 async scopes(org,after){
 const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return null;
 const {data,error}=await db.rpc('list_attendance_v2_rule_history_scopes',{p_organization_id:org,...(after!==null?{p_after_grant:after}:{})});
 return error||!isAttendanceV2RuntimePermitted()?null:data;},
 async versions(org,q){
 const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return null;
 const {data,error}=await db.rpc('list_attendance_v2_rule_history',{p_organization_id:org,p_grant_version:q.grantVersion,p_from:q.from,p_until:q.until,
 ...(q.asOf!==null?{p_as_of:q.asOf}:{}),...(q.after!==null?{p_after_version:q.after}:{})});
 return error||!isAttendanceV2RuntimePermitted()?null:data;},
 async version(org,grant,version){
 const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return null;
 const {data,error}=await db.rpc('read_attendance_v2_rule_history_evidence',{p_organization_id:org,p_grant_version:grant,p_rule_version:version});
 return error||!isAttendanceV2RuntimePermitted()?null:data;},
};
