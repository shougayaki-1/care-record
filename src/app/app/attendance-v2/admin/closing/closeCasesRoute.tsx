import 'server-only';
import { withSafeError } from '@/utils/errors';
import { requestTotals } from './requestTotals';

import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { closeCasePorts as ports } from './closeCasePorts';
import { readSelfAttendanceActiveWorkspace } from '../../me/readSelfAttendanceWorkspace';
import { readMultiOfficeTotals, prepareCloseCase, confirmCloseCase, type CloseLane, type CloseOutcome } from './closeCaseWeb';
import { CloseCasePanel } from './CloseCasePanel';
import { closeNavigation, requestedMissingDay, type CloseNavigationQuery } from './closeNavigation';
import { ordinaryCalculationEnabled,readOrdinaryCalculationReceipt } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { ordinaryPayrollCandidateEnabled,readOrdinaryPayrollCandidateReceipt } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { pendingReviewPorts } from '../../initial-reviews/workbench/pendingReviewPorts';
import { readPendingReviewPage } from '../../initial-reviews/workbench/pendingReviewWeb';
import { readVisitReviewAdmission } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { pinWorkspace } from '../identity/additional/additionalIdentityWeb';
import { closeInboxPath, readCloseInboxEntry } from './inbox/closeInbox';
import { closeInboxPorts } from './inbox/closeInboxPorts';
import { candidateRecheckAction } from '../ordinary-calculation/candidateRecheckServer';

// A day in the review queue identifies neither the worker nor a closing grant.
// Only the exact currently admitted ticket can offer a route back.
export async function readClosingReturn(caseId:string, day:string, after?:string) {
  const prepared=await prepareCloseCase('month',caseId,ports);
  if(!prepared || !isAttendanceV2RuntimePermitted())return null;
  const {view,pin}=prepared;
  const query={month:day.slice(0,7),after,checkDay:day};
  if(!requestedMissingDay(view,query))return null;
  const navigation=closeNavigation(caseId,view,query,pin.expectedWorkspace,null,null,undefined);
  const href=navigation.missingDayLinks?.[day];
  return href?{href,workspace:pin.expectedWorkspace}:null;
}

type InboxEntry = Awaited<ReturnType<typeof readCloseInboxEntry>>;
function inboxReturn(entry: InboxEntry, workspace: string) {
  return entry?.workspace === workspace && entry.available && entry.deadline > Date.now() &&
    isAttendanceV2RuntimePermitted() ? closeInboxPath : undefined;
}

export async function renderCloseCase(lane: CloseLane, caseId: string, query:CloseNavigationQuery={}) {
  let scopeLost=false;
  const boundWorkspace=(expected:string)=>async()=>{
    if(scopeLost||!isAttendanceV2RuntimePermitted())return null;
    const w=await readSelfAttendanceActiveWorkspace().catch(()=>null);
    if(!w||pinWorkspace(w)!==expected){
      scopeLost=true;
      return null;
    }
    return w;
  };
  let entry: InboxEntry = null;
  const prepared = await prepareCloseCase(lane, caseId, ports, async expected => {
    entry = await readCloseInboxEntry({ ...closeInboxPorts, workspace: boundWorkspace(expected) }).catch(() => null);
  });
  if (!prepared || scopeLost || !isAttendanceV2RuntimePermitted()) notFound();
  const { view, pin } = prepared;
  // The existing native exact-case candidate readers only admit the current
  // finalized artifact of this case. Never search by a worker display name.
  const selectedDay=lane==='month'?requestedMissingDay(view,query):undefined;
  const probeTime=lane==='month'&&view.status==='finalized'&&ordinaryCalculationEnabled();
  const probeAmount=lane==='month'&&view.status==='finalized'&&ordinaryPayrollCandidateEnabled();
  const time=probeTime?await readOrdinaryCalculationReceipt(caseId):null;
  const amount=probeAmount?await readOrdinaryPayrollCandidateReceipt(caseId):null;
  // Only one explicitly selected missing day; don't fan out to 31 reads or
  // infer which worker's case is in a day-level queue. Bind both reads to
  // the source principal, and let the destination independently re-admit.
  const readWorkspace=boundWorkspace(pin.expectedWorkspace);
  const day=selectedDay?await readPendingReviewPage({...pendingReviewPorts,readWorkspace},
    {month:selectedDay.slice(0,7),workDate:selectedDay}):null;
  const visitDay=selectedDay&&!scopeLost&&isAttendanceV2RuntimePermitted()
    ?await readVisitReviewAdmission(selectedDay,pin.expectedWorkspace,readWorkspace):undefined;
  if(scopeLost)notFound();
  if(selectedDay||probeTime||probeAmount){
    const current=await prepareCloseCase(lane,caseId,ports);
    if(!current||current.pin.expectedWorkspace!==pin.expectedWorkspace||current.pin.expectedTicket!==pin.expectedTicket)
      notFound();
  }
  if(!isAttendanceV2RuntimePermitted())notFound();
  // Only project first-page counts. A matching date does not identify this worker.
  const summary=day&&selectedDay?{
    day:selectedDay,
    initial:day.cases.filter(item=>item.kind==='initial').length,
    correction:day.cases.filter(item=>item.kind==='correction').length,
    hasMore:day.nextCaseId!==null,
  }:undefined;
  const navigation=lane==='month'?closeNavigation(caseId,view,query,pin.expectedWorkspace,
    ordinaryCalculationEnabled()?time:null,ordinaryPayrollCandidateEnabled()?amount:null,summary,Date.now(),visitDay):undefined;
  // Only the independently authorized links on this exact ticket can be
  // offered again. A finalized ticket by itself does not identify a period.
  const admitted = navigation?.timeHref ? time : navigation?.amountHref ? amount : null;
  const recheckAction = view.status === 'finalized' && admitted ? candidateRecheckAction({
    source: 'closing', pin, caseId, workspace: pin.expectedWorkspace,
    periodStart: admitted.view.periodStart, periodEndExclusive: admitted.view.periodEndExclusive,
    timeDeadline: navigation?.timeHref ? time?.deadline : undefined,
    amountDeadline: navigation?.amountHref ? amount?.deadline : undefined,
  }) : undefined;
  async function confirm(previous: CloseOutcome, form: FormData) {
    'use server';
    if (previous !== 'idle' || !isAttendanceV2RuntimePermitted()) return { outcome: 'unavailable' as const };
    const outcome = await confirmCloseCase(pin, previous, form, ports);
    // The active ticket may have been consumed. Never reuse the old
    // admission or cursor, or let a failed inbox read change the receipt.
    const latest = isAttendanceV2RuntimePermitted()
      ? await readCloseInboxEntry(closeInboxPorts).catch(() => null) : null;
    return { outcome, inboxHref: inboxReturn(latest, pin.expectedWorkspace) };
  }
  // A new read binds a different action. Never carry password input across tickets
  // or use a server-side ticket identifier as the public React key.
  const actionable = view.status === 'ready' && view.canReauthenticateWithPassword;
  const multiOffice = lane === 'month' && ports.totals && 'periodStart' in view
    ? await readMultiOfficeTotals(pin, view, ports) : undefined;
  if (!isAttendanceV2RuntimePermitted() || ('expiresAt' in view && Date.parse(view.expiresAt) <= Date.now())) notFound();
  async function request(form: FormData) {
    'use server';
    return withSafeError('requestTotals', () => requestTotals(caseId, pin.expectedWorkspace, form));
  }
  return <CloseCasePanel request={lane === 'month' && 'days' in view ? request : undefined} multiOffice={multiOffice} key={actionable || recheckAction ? randomUUID() : undefined} lane={lane} view={view} navigation={navigation}
    recheckAction={recheckAction}
    inboxHref={inboxReturn(entry, pin.expectedWorkspace)}
    nonworkReadbackHref={lane === 'nonwork' && actionable
      ? '/app/attendance-v2/admin/closing/nonwork/' + pin.caseId : undefined}
    action={actionable ? confirm : undefined} />;
}
