import { projectServiceAllowance, type ServiceAllowanceEvidence, type ServiceAllowanceReadPin } from './serviceAllowanceProjection';
import { classifySyntheticExtension, reconcileSyntheticRecordWork } from '../synthetic/recordWorkReconciliation';

type Source = { visitId: string; visitRevision: string; provisionRevision: string; claimRevision: string;
  workRevision: string; reconciliationRevision: string };
const hold = { status: 'held', provisionSubmission: 'unchanged' } as const;

// Compare a single visit from an already-authorized complete allowance read.
// Keep the full period projection separate from the visit's independently verified amounts.
export function reconcileVisit(pin: ServiceAllowanceReadPin, ledger: ServiceAllowanceEvidence, expected: Source) {
  const period = projectServiceAllowance(pin, ledger);
  if (period.provided.state !== 'known') return hold;
  const visit = ledger.visits.find(v => v.visitId === expected.visitId);
  if (!visit || visit.state !== 'realized' || visit.sourceRevision !== expected.visitRevision) return hold;
  const claim = visit.currentReconciliation;
  const work = visit.verifiedWork;
  if (!claim || !work || claim.claimRevision !== expected.claimRevision || claim.provisionRevision !== expected.provisionRevision
    || claim.reconciliationRevision !== expected.reconciliationRevision || work.workRevision !== expected.workRevision) return hold;
  const single = projectServiceAllowance(pin, { ...ledger, visits: [visit] });
  if (single.approvedClaim.state !== 'known' || single.verifiedWork.state !== 'known' || single.provided.state !== 'known') return hold;
  const providedSeconds = single.provided.value;
  const billableSeconds = single.approvedClaim.value;
  const confirmed = single.confirmedOfficeBurden.state === 'known'
    && single.confirmedOfficeBurden.value === providedSeconds - billableSeconds;
  const result = reconcileSyntheticRecordWork({
    provided: { revision: claim.provisionRevision, seconds: providedSeconds },
    billing: { revision: claim.claimRevision, seconds: billableSeconds, status: 'approved' },
    ancillary: { revision: work.workRevision, seconds: work.ancillarySeconds }, intervals: work.intervals,
    nonBillableEvidence: confirmed ? { kind: 'verified_office_burden', providedRevision: claim.provisionRevision,
      billingRevision: claim.claimRevision, providedSeconds, billableSeconds } : null,
  });
  if (result.confirmedWorkSeconds !== single.verifiedWork.value) return hold;
  return { status: 'compared', ...result, basis: { ...expected }, posted: period.posted, forecast: period.forecast } as const;
}

export function proposeExtension(source: Source, current: Source, extraSeconds: number,
  reason: Parameters<typeof classifySyntheticExtension>[0]) {
  const keys = ['visitId','visitRevision','provisionRevision','claimRevision','workRevision','reconciliationRevision'] as const;
  if (keys.some(k => !source[k].trim() || source[k] !== current[k]) || !Number.isSafeInteger(extraSeconds) || extraSeconds <= 0)
    return hold;
  return { status: 'proposal', basis: { ...source }, extraSeconds, action: classifySyntheticExtension(reason),
    provisionSubmission: 'unchanged', attendanceReview: 'hold' } as const;
}
