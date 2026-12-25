import 'server-only';
import { z } from 'zod';
import { asNullableRpcArg, asJson } from '@/types/json';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { externalWorkDate, externalWorkUid } from './externalWorkModel';
import type { ExternalWorkPorts } from './externalWorkWeb';

export const externalWorkPorts:ExternalWorkPorts={
  permitted:isAttendanceV2RuntimePermitted,
  readWorkspace:readSelfAttendanceActiveWorkspace,
  async readOwn({organizationId,date}) {
    if(!isAttendanceV2RuntimePermitted())return null;
    const c=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await c.rpc('read_attendance_v2_external_work_own_day',{p_organization_id:organizationId,p_work_date:date});
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
  async readReview({organizationId,date}) {
    if(!isAttendanceV2RuntimePermitted())return null;
    const c=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await c.rpc('read_attendance_v2_external_work_review_day',{p_organization_id:organizationId,p_work_date:date});
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
  async submit(input) {
    if(!isAttendanceV2RuntimePermitted())return null;
    const c=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await c.rpc('submit_attendance_v2_external_work_day',{
      p_organization_id:input.organizationId,p_work_date:input.date,p_view_grant:input.viewGrant,p_submit_grant:input.submitGrant,
      p_mode:input.mode,p_expected_head:asNullableRpcArg(input.expectedHead),p_request_id:input.requestId,p_kind:input.kind,
      p_intervals:asJson(input.intervals),p_revision_reason:input.reason,
    });
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
  async review(input) {
    if(!isAttendanceV2RuntimePermitted())return null;
    const c=await createSessionClient();
    if(!isAttendanceV2RuntimePermitted())return null;
    const {data,error}=await c.rpc('review_attendance_v2_external_work_day',{
      p_organization_id:input.organizationId,p_work_date:input.date,p_grant:input.grant,p_mode:input.mode,
      p_declaration_id:input.declarationId,p_request_id:input.requestId,p_outcome:input.action,p_reason:asNullableRpcArg(input.reason),
    });
    return error||!isAttendanceV2RuntimePermitted()?null:data;
  },
};

const workspace=z.strictObject({actorId:externalWorkUid,organizationId:externalWorkUid,sessionId:externalWorkUid});
const navigation=z.strictObject({status:z.literal('ready'),ownDate:externalWorkDate.nullable(),adminDate:externalWorkDate.nullable()});
/** Root navigation requires an actual read-only native permission result.
 * An existing general attendance entitlement never links to these routes. */
export async function readExternalWorkNavigation(afterSiblingReads?:()=>Promise<unknown>) {
  if(!isAttendanceV2RuntimePermitted())return null;
  try{
    const before=workspace.safeParse(await readSelfAttendanceActiveWorkspace());
    if(!before.success||!isAttendanceV2RuntimePermitted())return null;
    const sameWorkspace=async()=>{
      const observed=workspace.safeParse(await readSelfAttendanceActiveWorkspace());
      return observed.success&&JSON.stringify(before.data)===JSON.stringify(observed.data)&&isAttendanceV2RuntimePermitted();
    };
    const readNavigation=async()=>{
      if(!isAttendanceV2RuntimePermitted())return null;
      const c=await createSessionClient();
      if(!isAttendanceV2RuntimePermitted())return null;
      const {data,error}=await c.rpc('read_attendance_v2_external_work_navigation',{p_organization_id:before.data.organizationId});
      const answer=navigation.safeParse(error?null:data);
      return answer.success?answer.data:null;
    };
    const first=await readNavigation();
    if(!first||!await sameWorkspace())return null;
    if(afterSiblingReads)await afterSiblingReads();
    if(!await sameWorkspace())return null;
    const final=await readNavigation();
    if(!final||JSON.stringify(first)!==JSON.stringify(final)||!await sameWorkspace())return null;
    if(final.ownDate===null&&final.adminDate===null)return null;
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    if([final.ownDate,final.adminDate].some(date=>date!==null&&date>=today))return null;
    return {workspace:before.data,ownDate:final.ownDate,adminDate:final.adminDate};
  }catch{return null;}
}
