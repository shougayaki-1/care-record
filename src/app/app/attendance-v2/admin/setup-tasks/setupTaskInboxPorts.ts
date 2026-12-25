import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { SetupTaskPorts } from './setupTaskInbox';
const payrollPermitted=()=>isAttendanceV2RuntimePermitted()&&process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED==='true';
export const setupTaskInboxPorts:SetupTaskPorts={
 permitted:isAttendanceV2RuntimePermitted,payrollPermitted,readWorkspace:readSelfAttendanceActiveWorkspace,
 async readPage(org,payroll,after){
  const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted()||payrollPermitted()!==payroll)return null;
  const {data,error}=await db.rpc('list_attendance_v2_ordinary_setup_tasks',{p_organization_id:org,p_include_payroll:payroll,
   ...(after?{p_after_id:after.id,p_after_kind:after.kind,p_after_stage:after.stage}:{})});
  return error||!isAttendanceV2RuntimePermitted()||payrollPermitted()!==payroll?null:data;
 },
};
