import 'server-only';
import { notFound } from 'next/navigation';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2FormalModeDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { formalModeWeb,type FormalModeLane } from './formalModeWeb';
import { FormalModeScreen,type FormalModeAction } from './FormalModeScreen';

function permitted() {return process.env.CARE_RECORD_ATTENDANCE_V2_FORMAL_MODE_CONTROL_ENABLED==='true';}
type Scope=Readonly<{p_org_id:string;p_decision_id:string}>;
type Rpc=(name:'review_attendance_v2_formal_mode_confirmation'|'confirm_attendance_v2_formal_mode_decision'|
  'review_attendance_v2_formal_mode_decision'|'apply_attendance_v2_formal_mode_decision',
  args:Scope&Readonly<Record<string,string>>)=>PromiseLike<{data:unknown;error:unknown}>;
async function invoke(name:Parameters<Rpc>[0],args:Parameters<Rpc>[1]) {
  if (!permitted()) return {status:'denied'};
  const client=await createSessionClient();
  if (!permitted()) return {status:'denied'};
  const rpc=client.rpc.bind(client) as unknown as Rpc;
  const {data,error}=await rpc(name,args);
  return error?null:data;
}
const scope=(ref:Readonly<{organizationId:string;decisionId:string}>)=>({p_org_id:ref.organizationId,p_decision_id:ref.decisionId});
const web=formalModeWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,proof:issueAttendanceV2FormalModeDecisionReauth,
  read:(ref,lane)=>invoke(lane==='review'?'review_attendance_v2_formal_mode_confirmation':'review_attendance_v2_formal_mode_decision',scope(ref)),
  submit:(ref,lane)=>invoke(lane==='review'?'confirm_attendance_v2_formal_mode_decision':'apply_attendance_v2_formal_mode_decision',
    {...scope(ref),p_review_id:ref.reviewId,p_reauth_token:ref.token}),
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
