// Isolated synthetic example from serviceAllowanceProjection.test.ts. No database access.
import { reconcileVisit } from '../../src/features/attendance-v2/support-capacity/reconcileVisit';
import {
  type ServiceAllowanceEvidence,
  type ServiceAllowanceReadPin,
} from '../../src/features/attendance-v2/support-capacity/serviceAllowanceProjection';

const scope = {
  officeId: 'synthetic-office',
  beneficiaryId: 'synthetic-beneficiary',
  allowanceId: 'time-based-service-a',
  unit: 'seconds',
  startJstDate: '2026-12-01',
  endJstDateExclusive: '2027-01-01',
} as const;
const pin: ServiceAllowanceReadPin = {
  scope, asOfJstDate: '2026-12-22', allowanceRevision: 'limit-1', activityRevision: 'activity-1',
};
const firstReconciliation = {
  scope, visitId: 'visit-1', visitRevision: 'reconciled-1', reconciliationRevision: 'reconciliation-1',
  provisionRevision: 'provided-1', providedSeconds: 5_400, claimRevision: 'claim-1', approvedClaimSeconds: 3_600,
} as const;
const realized = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-1', sourceRevision: 'reconciled-1',
  serviceJstDate: pin.asOfJstDate, state: 'realized', providedSeconds: 5_400, postedDebitSeconds: 3_600,
  currentWorkRevision: 'work-1', currentReconciliation: firstReconciliation,
  confirmedOfficeBurden: { base: firstReconciliation, seconds: 1_800 },
} as const;
const verifiedWork = {
  scope, activityRevision: pin.activityRevision, visitId: realized.visitId, visitRevision: realized.sourceRevision,
  workRevision: 'work-1', providedSeconds: 5_400, ancillarySeconds: 900, intervals: 'verified_disjoint',
} as const;
const planned = {
  scope, activityRevision: pin.activityRevision, visitId: 'visit-2', sourceRevision: 'schedule-1',
  serviceJstDate: '2026-12-23', state: 'planned', estimatedDebitSeconds: 2_400,
} as const;
const forecastInput: ServiceAllowanceEvidence = {
  pin, coverage: 'complete', allowanceSeconds: 5_400, visits: [realized, planned],
};
const source = { visitId: realized.visitId, visitRevision: realized.sourceRevision,
  reconciliationRevision: firstReconciliation.reconciliationRevision, provisionRevision: firstReconciliation.provisionRevision,
  claimRevision: firstReconciliation.claimRevision, workRevision: verifiedWork.workRevision };
const r = reconcileVisit(pin, { ...forecastInput, visits: [{ ...realized, verifiedWork }, planned] }, source);
if (r.status !== 'compared' || r.attendanceReview !== 'no_reconciliation_hold') throw Error('held');
console.log(JSON.stringify([r.providedSeconds, r.confirmedBillableSeconds, r.confirmedOfficeBurdenSeconds,
  r.ancillarySeconds, r.confirmedWorkSeconds]));
