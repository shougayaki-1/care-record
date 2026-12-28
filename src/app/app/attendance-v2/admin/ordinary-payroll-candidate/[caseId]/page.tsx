import {allocationValueDeadlineLive} from '../../allocation-value-policy/allocationValueWeb';
import { randomUUID } from 'node:crypto';
import { withActionResult } from '@/utils/errors';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryPayrollCandidateEnabled, readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { OrdinaryPayrollCandidateScreen,ORDINARY_PAYROLL_CANDIDATE_PATH,payrollCaseReference } from '../OrdinaryPayrollCandidateScreen';
import { allocationValueCandidateEnabled,allocationValueReader } from '../../allocation-value-policy/allocationValuePorts';
import { PayrollVerification } from '../PayrollVerification';
import { payrollSourceVerification, payrollSourceVerificationEnabled } from '../payrollVerificationPorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryPayrollCandidateCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const id=caseKey.safeParse((await params).caseId);
  if(!id.success||!ordinaryPayrollCandidateEnabled())notFound();
  // This extra authorized probe is performed before the final ordinary read.
  const variable=allocationValueCandidateEnabled()?await allocationValueReader.readClaims(id.data):null;
  // The separately admitted route returns the same authorized candidate
  // with an independent amount check. Everyone else keeps the read-only path.
  const verified=payrollSourceVerificationEnabled()?await payrollSourceVerification.read(id.data):null;
  const found=verified??await readOrdinaryPayrollCandidateReceipt(id.data);
  if(found===null||!ordinaryPayrollCandidateEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
  if(verified&&!payrollSourceVerificationEnabled())notFound();
  // Ordinary receipt is minted only after its final native read and exact
  // current actor/workspace/session recheck. Never expose either proof.
  const link=variable?.tasks.length&&variable.workspace===found.workspace&&allocationValueCandidateEnabled()&&allocationValueDeadlineLive(variable.deadline)?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/allocation-values':undefined;
  const reference=payrollCaseReference(id.data);
  if(!verified)return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} reference={reference}/>;
  const pin=verified.pin;
  const requestId=randomUUID();
  async function submitAction(form:FormData) {
    'use server';
    return withActionResult('verifyAttendanceV2PayrollSource',async()=>payrollSourceVerification.dispatch(pin,requestId,form));
  }
  return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} reference={reference}
    verification={<PayrollVerification key={reference+'-'+verified.action.sealVersion+'-'+verified.action.stage}
      view={verified.action} reference={reference} submitAction={submitAction}/>}/>;
}
