import 'server-only';
import { notFound } from 'next/navigation';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2OrdinaryPayrollSetupDecisionReauth } from '@/utils/supabase/reauth';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { ordinaryPayrollSetupWeb } from './ordinaryPayrollSetupWeb';
import { PayrollSetupScreen,type SetupAction } from './PayrollSetupScreen';

function permitted() {return process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED==='true';}
type SessionClient=Awaited<ReturnType<typeof createSessionClient>>;
type RpcCall=(client:SessionClient)=>PromiseLike<{data:unknown;error:unknown}>;
async function invoke(call:RpcCall) {
  if (!permitted()) return {status:'denied'};
  const client=await createSessionClient();
  if (!permitted()) return {status:'denied'};
  const {data,error}=await call(client);
  return error?null:data;
}
const scope=(ref:Readonly<{organizationId:string;decisionId:string}>)=>({p_organization_id:ref.organizationId,p_decision_id:ref.decisionId});
const web=ordinaryPayrollSetupWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,proof:issueAttendanceV2OrdinaryPayrollSetupDecisionReauth,
  read:(ref,lane)=>invoke(client=>client.rpc('read_attendance_v2_ordinary_payroll_setup',{...scope(ref),p_lane:lane})),
  submit:(ref,lane)=>invoke(client=>{
    const args={...scope(ref),p_review_id:ref.reviewId,p_reauth_token:ref.token};
    return lane==='review' ? client.rpc('confirm_attendance_v2_ordinary_payroll_setup',args)
      : client.rpc('register_attendance_v2_ordinary_payroll_setup',args);
  }),
});
export async function renderPayrollSetup(id:string,lane:'review'|'register') {
  if (!permitted()) notFound();
  const {view,pin}=await web.load(id,lane);
  if (view.status==='denied' || !permitted()) notFound();
  if (!pin || view.status!=='ready' || !view.review.canReauthenticateWithPassword) return <PayrollSetupScreen view={view}/>;
  const action:SetupAction=async form=>{
    'use server';
    return web.submit(pin,form);
  };
  return <PayrollSetupScreen view={view} action={action}/>;
}
