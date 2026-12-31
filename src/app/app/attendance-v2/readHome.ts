import 'server-only';
import { hasStatementSetup } from './admin/ordinary-payroll-candidate/settings/statementSetup';
import { readStoppedHistory } from './admin/formal-mode/operationsServer';
import { readAuthorityReviews } from './admin/permissions/authority/authority';
import { canReadGroupTotal } from './group-total/readGroupTotal';
import { workflowLinks } from './workflow/access';
import { multiOfficeInbox } from './admin/permissions/multi-office/inbox';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readMonthRevisionEntry } from './admin/closing/monthRevisionEntryWeb';
import { monthRevisionEntryPorts } from './admin/closing/monthRevisionEntryPorts';
import { ordinaryApprovalInboxHandler } from './admin/permissions/ordinary-approval/ordinaryApprovalInboxPorts';
import { manualInitialReviewPorts } from './initial-reviews/manualInitialReviewPorts';
import { manualReviewTodayJst, readManualReviewQueue } from './initial-reviews/manualInitialReviewWeb';
import { readAdditionalRootEntries } from './rootAdditionalEntryWeb';
import { additionalRootEntryPorts } from './rootAdditionalEntryPorts';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';
import { readOwnCorrectionEntry } from './manualRevisionServer';
import { resolveColdManualDayEntry } from './me/manual/coldManualDayEntry';
import { manualOwnEntryPorts } from './me/manual/manualOwnEntryPorts';
import { readSelfVerifiedActualsEntry } from './me/actuals/selfVerifiedActualsWeb';
import { selfVerifiedActualsPorts } from './me/actuals/selfVerifiedActualsPorts';
import { readWorkWarnings } from './work-limits/read';

export type DecisionPhases=Readonly<{propose:boolean;confirm:boolean;selected?:boolean}>;
export function hasDecision(v:DecisionPhases){return v.propose||v.confirm||v.selected===true;}

// Role discovery is shared by the page and the account menu. A denied
// workspace, disabled release or empty set of operations has no entry.
export async function readAttendanceHome() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const history = await readStoppedHistory().catch(() => null);
  if (!isAttendanceV2RuntimePermitted()) return null;
  if (history) return { history } as const;
  const legacyReads = Promise.all([
    readAuthorizedAttendanceV2Entry(),
    readManualReviewQueue(manualReviewTodayJst(), manualInitialReviewPorts),
    resolveColdManualDayEntry(undefined, manualOwnEntryPorts),
    ordinaryApprovalInboxHandler.read(),
    readSelfVerifiedActualsEntry(selfVerifiedActualsPorts),
    readMonthRevisionEntry(monthRevisionEntryPorts),
    readOwnCorrectionEntry(),
  ]);
  const additional=await readAdditionalRootEntries(additionalRootEntryPorts,legacyReads.then(()=>undefined,()=>undefined));
  const [entry, manualReview, manualDay, ordinaryApproval, selfActuals, revisionMonth, ownCorrection]=await legacyReads;
  const {identity,setup,officeSource,officePrepare,officeGrant,scheduleDay,pendingMonth:pendingReviewMonth,payrollMonth,section11}=additional;
  const hasSource=hasDecision(section11.payrollSource),hasItem=hasDecision(section11.payrollItemMaster),hasRule=hasDecision(section11.ordinaryRule);
  const newPrep=Boolean(section11.workerBinding.length||hasRule||section11.calendarRange||hasSource||hasItem||section11.ordinaryRuleHistory||hasDecision(section11.payrollValueEvidence));
  const newOwn=Boolean(section11.externalOwnDay||section11.calendarOwnMonth||section11.visitDutyOwnDay);
  const reviews = await multiOfficeInbox().catch(() => null);
  const assignments = await workflowLinks().catch(() => null);
  const warnings = await readWorkWarnings().catch(() => []);
  const newReview=Boolean(warnings.length || assignments||reviews||section11.externalAdminDay||section11.calculationCandidate||section11.visitDutyAdminDay||section11.payrollCandidate||section11.assignedClose);
  const [groupTotal, authority, salarySetup] = await Promise.all([
    canReadGroupTotal(),
    readAuthorityReviews().then(r => !!r?.items.length).catch(() => false),
    hasStatementSetup(),
  ]);
  const canOpenInitialReview = manualReview.state !== 'denied';
  if (!isAttendanceV2RuntimePermitted() || (entry.kind === 'hidden' && !groupTotal && !authority && !salarySetup && !canOpenInitialReview && manualDay.state !== 'choose' && !ordinaryApproval && !selfActuals && !revisionMonth && !ownCorrection && !pendingReviewMonth && !identity && !setup && !officeSource && !officePrepare && !officeGrant && !scheduleDay && !payrollMonth && !newPrep && !newOwn && !newReview && !section11.allocationClaims && !section11.allocationValuePolicies)) return null;

  return {
    history: null, entry, manualDay, ordinaryApproval, selfActuals, revisionMonth, ownCorrection,
    additional, hasSource, hasItem, hasRule, newPrep, newOwn, reviews, assignments, warnings,
    groupTotal, authority, salarySetup, canOpenInitialReview,
  } as const;
}
