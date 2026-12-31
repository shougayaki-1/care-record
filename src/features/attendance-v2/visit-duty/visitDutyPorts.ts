import 'server-only';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '@/app/app/attendance-v2/me/readSelfAttendanceWorkspace';
import { isAttendanceV2RuntimePermitted } from '../access/runtimeSwitch';
import { visitDutyWeb,type VisitDutyPorts } from './visitDutyWeb';

export const visitDutyEnabled=isAttendanceV2RuntimePermitted;
type Client=Awaited<ReturnType<typeof createSessionClient>>;
async function invoke(call:(client:Client)=>PromiseLike<{data:unknown;error:unknown}>){
 if(!visitDutyEnabled())return null;
 const c=await createSessionClient();if(!visitDutyEnabled())return null;
 const r=await call(c);return r.error||!visitDutyEnabled()?null:r.data;
}
const ports:VisitDutyPorts={
 permitted:visitDutyEnabled,workspace:readSelfAttendanceActiveWorkspace,
 navigation:org=>invoke(c=>c.rpc('read_attendance_v2_visit_duty_navigation',{p_organization_id:org})),
 readOwn:s=>invoke(c=>c.rpc('read_attendance_v2_own_visit_duty_day',{p_organization_id:s.organizationId,p_work_date:s.workDate})),
 readAdmin:s=>invoke(c=>c.rpc('read_attendance_v2_visit_duty_review_page',{
  p_organization_id:s.organizationId,p_work_date:s.workDate,...(s.after?{p_after:s.after}:{}),
 })),
 submit:s=>invoke(c=>{
  const args={
  p_organization_id:s.organizationId,p_work_date:s.workDate,p_mode_version:s.modeVersion,p_view_grant:s.viewGrant,p_submit_grant:s.submitGrant,
  ...(s.expectedHead!==null?{p_expected_head:s.expectedHead}:{}),p_expected_source_pin:s.expectedSourcePin,p_request_id:s.command.requestId,p_kind:s.command.kind,
  p_intervals:s.command.intervals,p_complete:s.command.complete,p_reason:s.reason,
  };
  return s.command.extensions?c.rpc('submit_attendance_v2_visit_extension',{...args,p_extensions:s.command.extensions})
   :c.rpc('submit_attendance_v2_visit_duty_day',args);
 }),
 review:s=>invoke(c=>c.rpc('review_attendance_v2_visit_duty_day',{
  p_organization_id:s.organizationId,p_work_date:s.workDate,p_grant_version:s.grantVersion,p_mode_version:s.modeVersion,
  p_declaration_id:s.declarationId,p_expected_source_pin:s.expectedSourcePin,p_request_id:s.command.requestId,
  p_outcome:s.command.outcome,...(s.command.reason!==null?{p_reason:s.command.reason}:{}),
 })),
};
export const visitDutyReader=visitDutyWeb(ports);
export const readVisitDutyNavigation=visitDutyReader.readNavigation;

/** A closing ticket can request a single day, never a worker. Reuse the
 * independent #392 checks, keeping all worker labels and command pins here. */
export async function readVisitReviewAdmission(workDate:string, expectedWorkspace:string, workspace:VisitDutyPorts['workspace']){
 const day=await visitDutyWeb({...ports,workspace}).readAdmin(workDate);
 return day?.workDate===workDate&&day.tasks.some(({pin})=>
  pin?.workspace===expectedWorkspace&&pin.workDate===workDate)?workDate:undefined;
}
