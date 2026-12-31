import {allocationValueDeadlineLive} from '../../allocation-value-policy/allocationValueWeb';
import { randomUUID } from 'node:crypto';
import { withActionResult } from '@/utils/errors';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { ordinaryPayrollCandidateEnabled, readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { directorySearch } from '../candidateNavigation';
import { payrollDirectoryQuery, type DirectorySearch } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import { OrdinaryPayrollCandidateScreen,ORDINARY_PAYROLL_CANDIDATE_PATH,payrollCaseReference } from '../OrdinaryPayrollCandidateScreen';
import { statementsEnabled, statementEntry } from '../statementPorts';
import { allocationValueCandidateEnabled,allocationValueReader } from '../../allocation-value-policy/allocationValuePorts';
import { ExternalPayrollVerification } from '../ExternalPayrollVerification';
import { externalPayrollVerification } from '../externalPayrollVerificationPorts';
import { PayrollVerification } from '../PayrollVerification';
import { payrollSourceVerification, payrollSourceVerificationEnabled } from '../payrollVerificationPorts';
import { multirate, multirateEnabled, multirateDeadlineLive } from '@/features/attendance-v2/multirate/multirateWeb';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const caseKey=z.uuid().regex(/^[0-9a-f-]+$/u);

export default async function OrdinaryPayrollCandidateCasePage({params,searchParams}:Readonly<{
  params:Promise<{caseId:string}>; searchParams?:Promise<DirectorySearch>;
}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const id=caseKey.safeParse((await params).caseId);
  if(!id.success||!ordinaryPayrollCandidateEnabled())notFound();
  const query = payrollDirectoryQuery.safeParse((await searchParams) ?? {});
  if (!query.success || query.data.unavailable || !ordinaryPayrollCandidateEnabled()) notFound();
  const { verification, periods } = query.data;
  if (verification && !payrollSourceVerificationEnabled()) notFound();
  const reference = payrollCaseReference(id.data);
  const verificationReturn = verification
    ? ORDINARY_PAYROLL_CANDIDATE_PATH + directorySearch(query.data) + '#task-' + reference : undefined;
  // Use only the already-displayed reference; never re-emit an incoming
  // ordinary list cursor. The list independently loads its first visible page.
  const directoryReturn = verification ? undefined
    : ORDINARY_PAYROLL_CANDIDATE_PATH + directorySearch({ periods }) + '#candidate-' + reference;
  // This extra authorized probe is performed before the final ordinary read.
  const canOpen = !verification && statementsEnabled() ? await statementEntry(id.data, true) : null;
  const variable=allocationValueCandidateEnabled()?await allocationValueReader.readClaims(id.data):null;
  // Navigation-only probe: no monetary calculation or result disclosure. The
  // destination independently checks the same current case again.
  const multi=multirateEnabled()?await multirate.probe(id.data):null;
  // The separately admitted route returns the same authorized candidate
  // with an independent amount check. Everyone else keeps the read-only path.
  // A task link selects a workflow, never an actor or authority. Do not
  // silently open the other workflow when a case changes hands or expires.
  const external=verification!=='internal'&&payrollSourceVerificationEnabled()?await externalPayrollVerification.read(id.data):null;
  const verified=verification!=='external'&&payrollSourceVerificationEnabled()&&!external?await payrollSourceVerification.read(id.data):null;
  if (verificationReturn && !external && !verified) {
    if (!payrollSourceVerificationEnabled()) notFound();
    redirect(ORDINARY_PAYROLL_CANDIDATE_PATH + directorySearch(query.data) + '&unavailable=1');
  }
  const found=external ? external.comparison : verified??await readOrdinaryPayrollCandidateReceipt(id.data);
  if(found===null||!ordinaryPayrollCandidateEnabled()||!allocationValueDeadlineLive(found.deadline))notFound();
  if((verified||external)&&!payrollSourceVerificationEnabled())notFound();
  // Ordinary receipt is minted only after its final native read and exact
  // current actor/workspace/session recheck. Never expose either proof.
  const link=variable?.tasks.length&&variable.workspace===found.workspace&&allocationValueCandidateEnabled()&&allocationValueDeadlineLive(variable.deadline)?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/allocation-values':undefined;
  const multirateHref=multi&&multi.workspace===found.workspace&&multirateEnabled()&&multirateDeadlineLive(multi.deadline)
    ?ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/multirate':undefined;
  if(external){
    if(found.view.status!=='internal-comparison'||found.view.reviewState!=='internal-comparison-only'
      ||external.pin.caseId!==id.data||external.pin.workspace!==found.workspace||!allocationValueDeadlineLive(external.pin.deadline))notFound();
    const externalPin=external.pin,requestId=randomUUID();
    async function submitExternal(form:FormData){
      'use server';
      return withActionResult('verifyAttendanceV2ExternalPayroll',async()=>externalPayrollVerification.dispatch(externalPin,requestId,form));
    }
    return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} multirateHref={multirateHref} reference={reference}
      verificationReturn={verificationReturn} directoryReturn={directoryReturn}
      externalVerification={<ExternalPayrollVerification key={randomUUID()} view={external.view} reference={reference} submitAction={submitExternal}/>}/>;
  }
  if(!verified)return <OrdinaryPayrollCandidateScreen view={found.view}
    periodProgress={canOpen?.workspace===found.workspace && statementsEnabled() ? canOpen?.progress : undefined}
    statementHref={canOpen && canOpen.workspace===found.workspace && statementsEnabled() ? ORDINARY_PAYROLL_CANDIDATE_PATH+'/'+id.data+'/statement'+ directorySearch({ periods }) : undefined} allocationValuesHref={link} multirateHref={multirateHref} reference={reference} directoryReturn={directoryReturn}/>;
  const pin=verified.pin;
  const requestId=randomUUID();
  async function submitAction(form:FormData) {
    'use server';
    return withActionResult('verifyAttendanceV2PayrollSource',async()=>payrollSourceVerification.dispatch(pin,requestId,form));
  }
  return <OrdinaryPayrollCandidateScreen view={found.view} allocationValuesHref={link} multirateHref={multirateHref} reference={reference}
    verificationReturn={verificationReturn} directoryReturn={directoryReturn}
    verification={<PayrollVerification key={randomUUID()}
      view={verified.action} reference={reference} submitAction={submitAction}/>}/>;
}
