import {allocationValueDeadlineLive} from '../../allocation-value-policy/allocationValueWeb';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { ordinaryPayrollCandidateEnabled, readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { OrdinaryPayrollCandidateScreen,ORDINARY_PAYROLL_CANDIDATE_PATH } from '../OrdinaryPayrollCandidateScreen';
import { allocationValueCandidateEnabled,allocationValueReader } from '../../allocation-value-policy/allocationValuePorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryPayrollCandidateCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const id=caseKey.safeParse((await params).caseId);
  if(!id.success||!ordinaryPayrollCandidateEnabled())notFound();
  // This extra authorized probe is performed before the final ordinary read.
  const variable=allocationValueCandidateEnabled()?await allocationValueReader.readClaims(id.data):null;
  const found=await readOrdinaryPayrollCandidateReceipt(id.data);
  if(found===null||!ordinaryPayrollCandidateEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
  // Ordinary receipt is minted only after its final native read and exact
  // current actor/workspace/session recheck. Never expose either proof.
  const link=variable?.tasks.length&&variable.workspace===found.workspace&&allocationValueCandidateEnabled()&&allocationValueDeadlineLive(variable.deadline)?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/allocation-values':undefined;
  return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link}/>;
}
