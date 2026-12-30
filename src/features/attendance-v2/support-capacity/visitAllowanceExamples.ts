import { reconcileSyntheticRecordWork, type SyntheticRecordWork } from '../synthetic/recordWorkReconciliation';
import { projectServiceAllowance, type ServiceAllowanceEvidence, type ServiceAllowanceReadPin } from './serviceAllowanceProjection';

// Entirely fictional examples. No input, pins or values from the open staff month enter this module.
export const allowanceExamples = [
  { value: 'confirmed', label: '確認済みの訪問' },
  { value: 'added', label: '残りの予定を追加' },
  { value: 'amended', label: '予定を短縮' },
  { value: 'cancelled', label: '予定を取消' },
  { value: 'changed', label: '提供実績を訂正' },
  { value: 'unknown', label: '予定の消費量が未確認' },
] as const;

export type AllowanceExampleId = typeof allowanceExamples[number]['value'];

const scope = {
  officeId: 'example-office', beneficiaryId: 'example-recipient', allowanceId: 'example-allowance',
  unit: 'seconds', startJstDate: '2028-04-01', endJstDateExclusive: '2028-05-01',
} as const;

const original = {
  scope, visitId: 'example-visit', visitRevision: 'visit-1', reconciliationRevision: 'comparison-1',
  provisionRevision: 'provision-1', providedSeconds: 5_400, claimRevision: 'claim-1', approvedClaimSeconds: 3_600,
} as const;

export function projectVisitAllowanceExample(id: AllowanceExampleId) {
  const changed = id === 'changed';
  const pin: ServiceAllowanceReadPin = {
    scope, asOfJstDate: '2028-04-10', allowanceRevision: 'allowance-1', activityRevision: 'example-' + id,
  };
  const current = changed ? {
    ...original, visitRevision: 'visit-2', reconciliationRevision: 'comparison-2',
    provisionRevision: 'provision-2', providedSeconds: 6_300,
  } : original;
  const ancillarySeconds = 900;
  // The previous confirmation is not transferred to a corrected provision. The claim value
  // in each example is explicitly supplied; it is never inferred from the allowance.
  const record: SyntheticRecordWork = {
    provided: { revision: current.provisionRevision, seconds: current.providedSeconds },
    billing: { revision: current.claimRevision, seconds: current.approvedClaimSeconds, status: 'approved' },
    ancillary: { revision: 'notes-1', seconds: ancillarySeconds }, intervals: 'verified_disjoint',
    nonBillableEvidence: {
      kind: 'verified_office_burden', providedRevision: original.provisionRevision,
      providedSeconds: original.providedSeconds, billingRevision: original.claimRevision,
      billableSeconds: original.approvedClaimSeconds,
    },
  };
  const realized = {
    scope, activityRevision: pin.activityRevision, visitId: current.visitId, sourceRevision: current.visitRevision,
    serviceJstDate: pin.asOfJstDate, state: 'realized', providedSeconds: current.providedSeconds,
    postedDebitSeconds: 3_600, currentWorkRevision: 'work-' + current.visitRevision,
    verifiedWork: {
      scope, activityRevision: pin.activityRevision, visitId: current.visitId, visitRevision: current.visitRevision,
      workRevision: 'work-' + current.visitRevision, providedSeconds: current.providedSeconds,
      ancillarySeconds, intervals: 'verified_disjoint',
    },
    currentReconciliation: current, confirmedOfficeBurden: { base: original, seconds: 1_800 },
  } as const;
  const planned = {
    scope, activityRevision: pin.activityRevision, visitId: 'example-next-visit',
    serviceJstDate: '2028-04-14', sourceRevision: 'plan-' + id,
  };
  const visits: ServiceAllowanceEvidence['visits'] = id === 'confirmed' || changed ? [realized]
    : id === 'cancelled' ? [realized, { ...planned, state: 'cancelled_unrealized' }]
    : [realized, { ...planned, state: 'planned', estimatedDebitSeconds:
      id === 'unknown' ? null : id === 'amended' ? 1_200 : 2_400 }];
  const allowanceSeconds = 3_600;
  return {
    allowanceSeconds, record: reconcileSyntheticRecordWork(record),
    capacity: projectServiceAllowance(pin, { pin, coverage: 'complete', allowanceSeconds, visits }),
  };
}
