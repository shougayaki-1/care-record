import 'server-only';
import {createSessionClient} from '@/utils/supabase/auth';
import {isAttendanceV2RuntimePermitted} from '@/features/attendance-v2/access/runtimeSwitch';
import {readSelfAttendanceActiveWorkspace} from '../../../me/readSelfAttendanceWorkspace';
import type {OfficeSourceTaskPorts} from './officeSourceTaskInbox';
export const officeSourceTaskInboxPorts:OfficeSourceTaskPorts={
 permitted:isAttendanceV2RuntimePermitted,readWorkspace:readSelfAttendanceActiveWorkspace,
 async readPage(org,after){
  const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return null;
  const {data,error}=await db.rpc('list_attendance_v2_office_source_tasks',{p_organization_id:org,...(after?{p_after_id:after.id,p_after_stage:after.stage}:{})});
  return error||!isAttendanceV2RuntimePermitted()?null:data;
 },
 async start(org,id){
  const db=await createSessionClient();if(!isAttendanceV2RuntimePermitted())return undefined;
  const {data,error}=await db.rpc('start_attendance_v2_office_source_offer',{p_organization_id:org,p_offer_id:id});
  return error||!isAttendanceV2RuntimePermitted()?undefined:data;
 },
};
