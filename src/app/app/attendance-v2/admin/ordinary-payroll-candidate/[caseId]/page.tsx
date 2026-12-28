import {allocationValueDeadlineLive} from '../../allocation-value-policy/allocationValueWeb';
import { randomUUID } from 'node:crypto';
import { withActionResult } from '@/utils/errors';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryPayrollCandidateEnabled, readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { OrdinaryPayrollCandidateScreen,ORDINARY_PAYROLL_CANDIDATE_PATH,payrollCaseReference } from '../OrdinaryPayrollCandidateScreen';
import { allocationValueCandidateEnabled,allocationValueReader } from '../../allocation-value-policy/allocationValuePorts';
import { ExternalPayrollVerification } from '../ExternalPayrollVerification';
import { externalPayrollVerification } from '../externalPayrollVerificationPorts';
import { PayrollVerification } from '../PayrollVerification';
import { payrollSourceVerification, payrollSourceVerificationEnabled } from '../payrollVerificationPorts';
import { multirate, multirateEnabled, multirateDeadlineLive } from '@/features/attendance-v2/multirate/multirateWeb';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryPayrollCandidateCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const id=caseKey.safeParse((await params).caseId);
  if(!id.success||!ordinaryPayrollCandidateEnabled())notFound();
  // This extra authorized probe is performed before the final ordinary read.
  const variable=allocationValueCandidateEnabled()?await allocationValueReader.readClaims(id.data):null;
  // Navigation-only probe: no monetary calculation or result disclosure. The
  // destination independently checks the same current case again.
  const multi=multirateEnabled()?await multirate.probe(id.data):null;
  // The separately admitted route returns the same authorized candidate
  // with an independent amount check. Everyone else keeps the read-only path.
  const external=payrollSourceVerificationEnabled()?await externalPayrollVerification.read(id.data):null;
  const verified=payrollSourceVerificationEnabled()&&!external?await payrollSourceVerification.read(id.data):null;
  const found=verified??await readOrdinaryPayrollCandidateReceipt(id.data);
  if(found===null||!ordinaryPayrollCandidateEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
  if((verified||external)&&!payrollSourceVerificationEnabled())notFound();
  // Ordinary receipt is minted only after its final native read and exact
  // current actor/workspace/session recheck. Never expose either proof.
  const link=variable?.tasks.length&&variable.workspace===found.workspace&&allocationValueCandidateEnabled()&&allocationValueDeadlineLive(variable.deadline)?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/allocation-values':undefined;
  const multirateHref=multi&&multi.workspace===found.workspace&&multirateEnabled()&&multirateDeadlineLive(multi.deadline)
    ?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/multirate':undefined;
  const reference=payrollCaseReference(id.data);
  if(external){
    if(found.view.status!=='internal-comparison'||found.view.reviewState!=='internal-comparison-only'||external.pin.workspace!==found.workspace||!allocationValueDeadlineLive(external.pin.deadline))notFound();
    const externalPin=external.pin,requestId=randomUUID();
    async function submitExternal(form:FormData){
      'use server';
      return withActionResult('verifyAttendanceV2ExternalPayroll',async()=>externalPayrollVerification.dispatch(externalPin,requestId,form));
    }
    return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} multirateHref={multirateHref} reference={reference}
      externalVerification={<ExternalPayrollVerification key={reference+'-'+external.view.stage} view={external.view} reference={reference} submitAction={submitExternal}/>}/>;
  }
  if(!verified)return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} multirateHref={multirateHref} reference={reference}/>;
  const pin=verified.pin;
  const requestId=randomUUID();
  async function submitAction(form:FormData) {
    'use server';
    return withActionResult('verifyAttendanceV2PayrollSource',async()=>payrollSourceVerification.dispatch(pin,requestId,form));
  }
  return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} multirateHref={multirateHref} reference={reference}
    verification={<PayrollVerification key={reference+'-'+verified.action.sealVersion+'-'+verified.action.stage}
      view={verified.action} reference={reference} submitAction={submitAction}/>}/>;
}
