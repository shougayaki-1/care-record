import 'server-only';
import { notFound } from 'next/navigation';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2FormalModeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { formalModeWeb,type FormalModeLane } from './formalModeWeb';
import { FormalModeScreen,type FormalModeAction } from './FormalModeScreen';

function permitted() {return process.env.CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED==='true';}
type SessionClient=Awaited<ReturnType<typeof createSessionClient>>;
type RpcCall=(client:SessionClient)=>PromiseLike<{data:unknown;error:unknown}>;
async function invoke(call:RpcCall) {
  if (!permitted()) return {status:'denied'};
  const client=await createSessionClient();
  if (!permitted()) return {status:'denied'};
  const {data,error}=await call(client);
  return error?null:data;
}
const scope=(ref:Readonly<{organizationId:string;decisionId:string}>)=>({p_org_id:ref.organizationId,p_decision_id:ref.decisionId});
const web=formalModeWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,proof:issueAttendanceV2FormalModeDecisionReauth,
  read:(ref,lane)=>invoke(client=>lane==='review'
    ? client.rpc('review_attendance_v2_formal_mode_confirmation',scope(ref))
    : client.rpc('review_attendance_v2_formal_mode_decision',scope(ref))),
  submit:(ref,lane)=>invoke(client=>{
    const args={...scope(ref),p_review_id:ref.reviewId,p_reauth_token:ref.token};
    return lane==='review' ? client.rpc('confirm_attendance_v2_formal_mode_decision',args)
      : client.rpc('apply_attendance_v2_formal_mode_decision',args);
  }),
});
export async function renderFormalMode(id:string,lane:FormalModeLane) {
  if (!permitted()) notFound();
  const {view,pin}=await web.load(id,lane);
  if (view.status==='denied' || !permitted()) notFound();
  if (!pin || view.status!=='ready' || !view.review.canReauthenticateWithPassword) return <FormalModeScreen view={view}/>;
  const action:FormalModeAction=async form=>{
    'use server';
    return web.submit(pin,form);
  };
  return <FormalModeScreen view={view} action={action}/>;
}
