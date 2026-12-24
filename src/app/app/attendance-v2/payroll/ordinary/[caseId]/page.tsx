import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { ordinaryPayrollWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollWeb';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { OrdinaryPayrollWorkspace, type PayrollActions } from './OrdinaryPayrollWorkspace';
import { ordinaryTrialHandler } from './trial/ordinaryTrialPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index:false,follow:false },referrer:'no-referrer' };
function permitted() {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED==='true';
}
type SessionClient=Awaited<ReturnType<typeof createSessionClient>>;
type RpcCall=(client:SessionClient)=>PromiseLike<{data:unknown;error:unknown}>;
async function invoke(call:RpcCall) {
  if (!permitted()) return {status:'denied'};
  const client=await createSessionClient();
  if (!permitted()) return {status:'denied'};
  const {data,error}=await call(client);
  return error?null:data;
}
const scope=(ref:Readonly<{organizationId:string;caseId:string}>)=>({p_organization_id:ref.organizationId,p_case_id:ref.caseId});
const web=ordinaryPayrollWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,proof:issueAttendanceV2PrivilegeDecisionReauth,
  read:ref=>invoke(client=>client.rpc('read_attendance_v2_ordinary_payroll',scope(ref))),
  confirm:args=>invoke(client=>client.rpc('confirm_attendance_v2_ordinary_payroll',
    {...scope(args),p_stage:args.stage,p_review_id:args.reviewId,p_reauth_token:args.token})),
  issue:args=>invoke(client=>client.rpc('issue_attendance_v2_ordinary_payroll_csv',{...scope(args),p_request_id:args.requestId})),
  retrieve:args=>invoke(client=>client.rpc('retrieve_attendance_v2_ordinary_payroll_csv',
    {...scope(args),p_request_id:args.requestId,p_issuance_id:args.issuanceId})),
});
export default async function OrdinaryPayrollPage({params}:Readonly<{params:Promise<{caseId:string}>}>) {
  if (!permitted()) notFound();
  const {caseId}=await params;
  // Check optional dual trial capability before the detail's final native read.
  const trial=await ordinaryTrialHandler.read(caseId);
  const result=await web.read(caseId);
  if (result.view.status==='denied' || !permitted()) notFound();
  const pin='pin' in result ? result.pin : null;
  if (!pin || result.view.status==='held' || result.view.status==='historical') return <OrdinaryPayrollWorkspace view={result.view} />;
  const ids={confirm:randomUUID(),issue:randomUUID(),retrieve:randomUUID()};
  const act:PayrollActions=async (operation,form)=>{
    'use server';
    if (operation!=='confirm' && operation!=='issue' && operation!=='retrieve') return {status:'denied'};
    return web.dispatch(pin,operation,ids[operation],form);
  };
  const revision=`/app/attendance-v2/payroll/ordinary/${encodeURIComponent(caseId)}/revision`;
  const canTrial=trial&&pin.workspace.organizationId===trial.workspace.organizationId
    &&pin.workspace.actorId===trial.workspace.actorId&&pin.workspace.sessionId===trial.workspace.sessionId
    &&pin.current.attendanceCloseVersion===trial.context.attendanceCloseVersion
    &&pin.current.rateRevision===trial.context.rateRevision
    &&JSON.stringify(pin.current.amount)===JSON.stringify(trial.context.current);
  return <OrdinaryPayrollWorkspace view={result.view} action={act}
    trialHref={canTrial ? `/app/attendance-v2/payroll/ordinary/${encodeURIComponent(caseId)}/trial`:undefined}
    revisionHref={result.view.revisionAvailable ? revision : undefined}
    adjustmentHref={result.view.adjustmentAvailable ? `${revision}/adjustment` : undefined} />;
}
