import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { readOrdinaryPayrollCandidatePage, readOrdinaryPayrollCandidateReceipt, ordinaryPayrollCandidateEnabled } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { pinWorkspace } from '../identity/additional/additionalIdentityWeb';
import { readPayrollPeriodDirectory } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollPeriodDirectory';
import { PayrollPeriodDirectoryScreen } from './PayrollPeriodDirectoryScreen';
import { statements, statementsEnabled } from './statementPorts';
import { directorySearch } from './candidateNavigation';
import { payrollDirectoryQuery, readVerificationInbox, type DirectorySearch } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import { OrdinaryPayrollCandidateList, ORDINARY_PAYROLL_CANDIDATE_PATH, payrollCaseReference } from './OrdinaryPayrollCandidateScreen';
import { VerificationInboxScreen, VerificationLinks } from './VerificationInbox';
import { payrollSourceVerification, payrollSourceVerificationEnabled } from './payrollVerificationPorts';
import { externalPayrollVerification } from './externalPayrollVerificationPorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function OrdinaryPayrollCandidatePage({searchParams}:Readonly<{
  searchParams:Promise<DirectorySearch>;
}>){
  if(!ordinaryPayrollCandidateEnabled())notFound();
  const query=payrollDirectoryQuery.safeParse(await searchParams);
  if(!query.success||!ordinaryPayrollCandidateEnabled())notFound();
  const {after,before,verification}=query.data;
  const request=after?{direction:'after' as const,anchorCaseId:after}
    :before?{direction:'before' as const,anchorCaseId:before}:{direction:'first' as const};
  if (verification) {
    if (!payrollSourceVerificationEnabled()) notFound();
    const inbox = await readVerificationInbox({
      enabled: payrollSourceVerificationEnabled,
      list: readOrdinaryPayrollCandidatePage,
      async assigned(id, source, guard) {
        if (source === 'external') return externalPayrollVerification.readAssignment(id, guard);
        const result = await payrollSourceVerification.read(id, guard);
        return result && { pin: result.pin, kind: result.action.kind, stage: result.action.stage, progress: result.action.progress };
      },
    }, request, verification);
    if (!payrollSourceVerificationEnabled()) notFound();
    if (!inbox) {
      if (after || before) {
        // The case and the page anchor can expire together. Preserve the
        // one-time explanation across this redirect, never an expired ID.
        const notice = query.data.unavailable ? '&unavailable=1' : '';
        redirect(ORDINARY_PAYROLL_CANDIDATE_PATH + directorySearch({ verification }) + notice);
      }
      notFound();
    }
    const tasks = inbox.tasks.map(task => ({ ...task, reference: payrollCaseReference(task.caseId) }));
    return <VerificationInboxScreen inbox={{ ...inbox, tasks }} query={{ ...query.data, verification }}/>;
  }
  if (query.data.periods) {
    const result = await readPayrollPeriodDirectory({
      enabled: ordinaryPayrollCandidateEnabled,
      statementsEnabled,
      list: readOrdinaryPayrollCandidatePage,
      candidate: (id, guard) => readOrdinaryPayrollCandidateReceipt(id, current => guard(current ? pinWorkspace(current) : null)),
      statement: (id, guard) => statements.read(id, guard),
    }, request);
    if (!ordinaryPayrollCandidateEnabled()) notFound();
    if (!result) {
      if (after || before) redirect(ORDINARY_PAYROLL_CANDIDATE_PATH + '?periods=1');
      notFound();
    }
    return <PayrollPeriodDirectoryScreen directory={result} query={query.data}/>;
  }
  const page=await readOrdinaryPayrollCandidatePage(request);
  if(!ordinaryPayrollCandidateEnabled())notFound();
  if(!page){
    // Consumed, expired and inaccessible anchors all follow the same path.
    // The first page must be authorized independently on a fresh request.
    if(after||before)redirect(ORDINARY_PAYROLL_CANDIDATE_PATH);
    notFound();
  }
  return <OrdinaryPayrollCandidateList {...page}
    verificationLinks={payrollSourceVerificationEnabled() ? <VerificationLinks query={query.data}/> : undefined}/>;
}
