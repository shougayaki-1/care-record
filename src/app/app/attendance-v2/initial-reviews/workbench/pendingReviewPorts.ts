import 'server-only';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import type { PendingReviewPorts } from './pendingReviewWeb';
export const pendingReviewPorts: PendingReviewPorts = {
  permitted:isAttendanceV2RuntimePermitted,
  readWorkspace:readSelfAttendanceActiveWorkspace,
  async readEntry(org){
    if(!isAttendanceV2RuntimePermitted())return null;
    const db=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await db.rpc('read_attendance_v2_pending_review_entry',{p_organization_id:org});
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
  async readPage(org,periodStart,day,after){
    if(!isAttendanceV2RuntimePermitted())return null;
    const db=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await db.rpc('list_attendance_v2_pending_review_work_page',{
      p_organization_id:org,p_period_start:periodStart,
      ...(day?{p_work_date:day}:{}),...(after?{p_after_case_id:after}:{}),
    });
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
};
