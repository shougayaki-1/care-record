import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { createSessionClient } from '@/utils/supabase/auth';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { ordinaryPayrollRevisionWeb } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollRevisionWeb';
import { readSelfAttendanceActiveWorkspace } from '../../../../me/readSelfAttendanceWorkspace';
import { OrdinaryPayrollRevisionSummary } from './OrdinaryPayrollRevisionSummary';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots:{index:false,follow:false},referrer:'no-referrer' };
function permitted() {
  return isAttendanceV2RuntimePermitted() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_VERIFICATION_ENABLED==='true';
}
const read=ordinaryPayrollRevisionWeb({
  permitted,workspace:readSelfAttendanceActiveWorkspace,
  read:async ref=>{
    if (!permitted()) return {status:'denied'};
    const client=await createSessionClient();
    if (!permitted()) return {status:'denied'};
    const {data,error}=await client.rpc('read_attendance_v2_ordinary_payroll_revision',
      {p_organization_id:ref.organizationId,p_case_id:ref.caseId});
    return error?null:data;
  },
});
export default async function OrdinaryPayrollRevisionPage({params}:Readonly<{params:Promise<{caseId:string}>}>) {
  if (!permitted()) notFound();
  const comparison=await read((await params).caseId);
  if (!comparison || !permitted()) notFound();
  return <PageLayout>
    <InnerPageHeader title="給与の改定版を確認" titleComponent="h1" />
    <PageBody maxWidth="sm"><OrdinaryPayrollRevisionSummary view={comparison} /></PageBody>
  </PageLayout>;
}
