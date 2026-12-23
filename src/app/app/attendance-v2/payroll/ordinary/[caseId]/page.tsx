import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2PrivilegeDecisionReauth } from '@/utils/supabase/reauth';
import { ordinaryPayrollWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollWeb';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { OrdinaryPayrollWorkspace, type PayrollActions } from './OrdinaryPayrollWorkspace';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index:false,follow:false },referrer:'no-referrer' };
function permitted() {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED==='true';
}
type Scope = Readonly<{p_organization_id:string;p_case_id:string}>;
type Rpc = (
  name:'read_attendance_v2_ordinary_payroll'|'confirm_attendance_v2_ordinary_payroll'|
    'issue_attendance_v2_ordinary_payroll_csv'|'retrieve_attendance_v2_ordinary_payroll_csv',
  args:Scope&Readonly<Record<string,string>>,
)=>PromiseLike<{data:unknown;error:unknown}>;
async function invoke(name:Parameters<Rpc>[0],args:Parameters<Rpc>[1]) {
  if (!permitted()) return {status:'denied'};
  const client=await createSessionClient();
  if (!permitted()) return {status:'denied'};
  // Replace only with the generated native signatures at integration.
  const rpc=client.rpc.bind(client) as unknown as Rpc;
  const {data,error}=await rpc(name,args);
  return error?null:data;
}
const scope=(ref:Readonly<{organizationId:string;caseId:string}>)=>({p_organization_id:ref.organizationId,p_case_id:ref.caseId});
const web=ordinaryPayrollWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,proof:issueAttendanceV2PrivilegeDecisionReauth,
  read:ref=>invoke('read_attendance_v2_ordinary_payroll',scope(ref)),
  confirm:args=>invoke('confirm_attendance_v2_ordinary_payroll',{...scope(args),p_stage:args.stage,p_review_id:args.reviewId,p_reauth_token:args.token}),
  issue:args=>invoke('issue_attendance_v2_ordinary_payroll_csv',{...scope(args),p_request_id:args.requestId}),
  retrieve:args=>invoke('retrieve_attendance_v2_ordinary_payroll_csv',{...scope(args),p_request_id:args.requestId,p_issuance_id:args.issuanceId}),
});
export default async function OrdinaryPayrollPage({params}:Readonly<{params:Promise<{caseId:string}>}>) {
  if (!permitted()) notFound();
  const result=await web.read((await params).caseId);
  if (result.view.status==='denied' || !permitted()) notFound();
  const pin='pin' in result ? result.pin : null;
  if (!pin || result.view.status==='held' || result.view.status==='historical') return <OrdinaryPayrollWorkspace view={result.view} />;
  const ids={confirm:randomUUID(),issue:randomUUID(),retrieve:randomUUID()};
  const act:PayrollActions=async (operation,form)=>{
    'use server';
    if (operation!=='confirm' && operation!=='issue' && operation!=='retrieve') return {status:'denied'};
    return web.dispatch(pin,operation,ids[operation],form);
  };
  return <OrdinaryPayrollWorkspace view={result.view} action={act} />;
}
