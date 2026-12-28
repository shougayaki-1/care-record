import 'server-only';

import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from './me/readSelfAttendanceWorkspace';
import { readCloseInboxEntry } from './admin/closing/inbox/closeInbox';
import { closeInboxPorts } from './admin/closing/inbox/closeInboxPorts';
import { readIdentityTaskPage } from './admin/identity/additional/tasks/identityTaskInbox';
import { identityPagePorts } from './admin/identity/additional/tasks/identityTaskInboxPorts';
import { readSetupTaskInbox } from './admin/setup-tasks/setupTaskInbox';
import { setupTaskInboxPorts } from './admin/setup-tasks/setupTaskInboxPorts';
import { readScheduleEntry } from './admin/schedules/scheduleWorkbench';
import { scheduleWorkbenchPorts } from './admin/schedules/scheduleWorkbenchPorts';
import { readPendingReviewRootEntry } from './initial-reviews/workbench/pendingReviewWeb';
import { pendingReviewPorts } from './initial-reviews/workbench/pendingReviewPorts';
import { ordinaryPayrollWorkbenchEnabled, readOrdinaryPayrollEntry } from './payroll/ordinary/ordinaryPayrollWorkbenchPorts';
import { readOfficeSourceTasks } from './settings/official/tasks/officeSourceTaskInbox';
import { officeSourceTaskInboxPorts } from './settings/official/tasks/officeSourceTaskInboxPorts';
import { readOfficeGrantDirectory } from './admin/permissions/office/prepare/officeGrantDirectory';
import { officeGrantDirectoryPorts } from './admin/permissions/office/prepare/officeGrantDirectoryPorts';
import { readOfficeGrantTasks } from './admin/permissions/office/tasks/officeGrantTaskInbox';
import { officeGrantTaskInboxPorts } from './admin/permissions/office/tasks/officeGrantTaskInboxPorts';
import { readExternalWorkNavigation } from '@/features/attendance-v2/external-work/externalWorkPorts';
import { readHolidayCalendarEntry } from './admin/holiday-calendar/holidayCalendarWorkbench';
import { holidayCalendarPorts } from './admin/holiday-calendar/holidayCalendarWorkbenchPorts';
import { readOwnHolidayCalendarEntry } from './me/holiday-calendar/ownHolidayCalendar';
import { ownHolidayCalendarPorts } from './me/holiday-calendar/ownHolidayCalendarPorts';
import { payrollSourceEnabled,readPayrollSourceEntry } from './admin/payroll-source/payrollSourcePorts';
import { payrollItemMasterEnabled,readPayrollItemMasterEntry } from './admin/payroll-item-master/payrollItemMasterPorts';
import { readWorkerBindingTasks } from './admin/permissions/worker-bindings/workerBindingWeb';
import { workerBindingPorts } from './admin/permissions/worker-bindings/workerBindingPorts';
import { readOrdinaryRuleEntry } from './admin/rules/ordinary/ordinaryRuleWeb';
import { ordinaryRulePorts } from './admin/rules/ordinary/ordinaryRulePorts';
import { ordinaryCalculationEnabled,readOrdinaryCalculationEntry } from '@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb';
import { readVisitDutyNavigation } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import { readOrdinaryRuleHistoryEntry } from './admin/rules/ordinary/history/ruleHistoryWeb';
import { ruleHistoryPorts } from './admin/rules/ordinary/history/ruleHistoryPorts';
import { ordinaryPayrollCandidateEnabled,readOrdinaryPayrollCandidateEntry } from '@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb';
import { payrollValueEvidenceEnabled,readPayrollValueEntry } from './admin/ordinary-payroll-value/payrollValuePorts';
import { allocationClaimEnabled,readAllocationClaimEntry } from './allocation-claims/allocationClaimPorts';
import { allocationValuePolicyEnabled,readAllocationValuePolicyEntry } from './admin/allocation-value-policy/allocationValuePorts';
import type { AdditionalEntryPorts } from './rootAdditionalEntryWeb';

export const additionalRootEntryPorts:AdditionalEntryPorts={
  permitted:isAttendanceV2RuntimePermitted,
  workspace:readSelfAttendanceActiveWorkspace,
  setupPayrollPermitted:setupTaskInboxPorts.payrollPermitted,
  payrollPermitted:ordinaryPayrollWorkbenchEnabled,
  identity:()=>readIdentityTaskPage(identityPagePorts),
  setup:()=>readSetupTaskInbox(setupTaskInboxPorts),
  officeSource:()=>readOfficeSourceTasks(officeSourceTaskInboxPorts),
  officePrepare:()=>readOfficeGrantDirectory(officeGrantDirectoryPorts),
  officeGrant:()=>readOfficeGrantTasks(officeGrantTaskInboxPorts),
  schedule:()=>readScheduleEntry(scheduleWorkbenchPorts),
  pendingReview:(barrier)=>readPendingReviewRootEntry(pendingReviewPorts,undefined,barrier),
  assignedClose:beforeFinal=>readCloseInboxEntry(closeInboxPorts,beforeFinal),
  payroll:readOrdinaryPayrollEntry,
  workerBinding:beforeFinal=>readWorkerBindingTasks(workerBindingPorts,null,beforeFinal),
  ordinaryRule:beforeFinal=>readOrdinaryRuleEntry(ordinaryRulePorts,beforeFinal),
  externalWork:readExternalWorkNavigation,
  visitDuty:readVisitDutyNavigation,
  ordinaryRuleHistory:beforeFinal=>readOrdinaryRuleHistoryEntry(ruleHistoryPorts,beforeFinal),
  calendar:beforeFinal=>readHolidayCalendarEntry(holidayCalendarPorts,beforeFinal),
  ownCalendar:beforeFinal=>readOwnHolidayCalendarEntry(ownHolidayCalendarPorts,beforeFinal),
  payrollSourcePermitted:payrollSourceEnabled,
  payrollItemMasterPermitted:payrollItemMasterEnabled,
  payrollSource:readPayrollSourceEntry,
  payrollItemMaster:readPayrollItemMasterEntry,
  calculationPermitted:ordinaryCalculationEnabled,
  calculation:readOrdinaryCalculationEntry,
  payrollCandidatePermitted:ordinaryPayrollCandidateEnabled,
  payrollCandidate:readOrdinaryPayrollCandidateEntry,
  payrollValueEvidencePermitted:payrollValueEvidenceEnabled,
  payrollValueEvidence:readPayrollValueEntry,
  allocationClaimPermitted:allocationClaimEnabled,
  allocationClaims:readAllocationClaimEntry,
  allocationValuePolicyPermitted:allocationValuePolicyEnabled,
  allocationValuePolicies:readAllocationValuePolicyEntry,
};
