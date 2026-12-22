// #290 synthetic projection only. Source records stay separate; there are no writes or financial decisions.
type VersionedQuantity = Readonly<{ revision: string; seconds: number | null }>;
type BillingQuantity = VersionedQuantity & Readonly<{ status: 'approved' | 'unconfirmed' }>;
type NonBillableEvidence = Readonly<{
  kind: 'verified_office_burden' | 'verified_other';
  providedRevision: string;
  billingRevision: string;
  providedSeconds: number;
  billableSeconds: number;
}>;
export type SyntheticRecordWork = Readonly<{
  provided: VersionedQuantity;
  billing: BillingQuantity;
  ancillary: VersionedQuantity;
  intervals: 'verified_disjoint' | 'unresolved';
  // A reason by itself is not confirmation. The synthetic proof is scoped to both source versions and quantities.
  nonBillableEvidence: NonBillableEvidence | null;
}>;

type ReconciliationState = 'aligned' | 'ancillary_work' | 'confirmed_non_billable' | 'review_needed' | 'conflict';

function quantity(value: VersionedQuantity): number | null {
  return value.revision.trim() && value.seconds !== null && Number.isSafeInteger(value.seconds) && value.seconds >= 0
    ? value.seconds : null;
}

export function reconcileSyntheticRecordWork(input: SyntheticRecordWork) {
  const providedSeconds = quantity(input.provided);
  const ancillarySeconds = quantity(input.ancillary);
  const confirmedBillableSeconds = input.billing.status === 'approved' ? quantity(input.billing) : null;
  const combined = input.intervals === 'verified_disjoint' && providedSeconds !== null && ancillarySeconds !== null
    ? providedSeconds + ancillarySeconds : null;
  const confirmedWorkSeconds = combined !== null && Number.isSafeInteger(combined) ? combined : null;
  const discrepancySeconds = providedSeconds !== null && confirmedBillableSeconds !== null
    ? providedSeconds - confirmedBillableSeconds : null;
  const evidence = input.nonBillableEvidence;
  const confirmation = evidence && (evidence.kind === 'verified_office_burden' || evidence.kind === 'verified_other')
    && evidence.providedRevision === input.provided.revision && evidence.billingRevision === input.billing.revision
    && evidence.providedSeconds === providedSeconds && evidence.billableSeconds === confirmedBillableSeconds ? evidence : null;
  let classification: ReconciliationState;
  if (discrepancySeconds !== null && discrepancySeconds < 0) classification = 'conflict';
  else if (discrepancySeconds === null || confirmedWorkSeconds === null) classification = 'review_needed';
  else if (discrepancySeconds > 0) classification = confirmation === null ? 'review_needed' : 'confirmed_non_billable';
  else classification = ancillarySeconds ? 'ancillary_work' : 'aligned';
  const confirmedOfficeBurdenSeconds = classification === 'confirmed_non_billable'
    && confirmation?.kind === 'verified_office_burden' ? discrepancySeconds : null;
  return {
    revisions: { provided: input.provided.revision, billing: input.billing.revision, ancillary: input.ancillary.revision },
    providedSeconds, confirmedBillableSeconds, ancillarySeconds, confirmedWorkSeconds,
    discrepancySeconds, confirmedOfficeBurdenSeconds, classification,
    // Neither result authorizes saving or closing: existing provision submission is unchanged.
    provisionSubmission: 'unchanged' as const,
    attendanceReview: classification === 'review_needed' || classification === 'conflict' ? 'hold' as const : 'no_reconciliation_hold' as const,
  };
}

type SyntheticExtensionReason = 'ancillary_work' | 'service_extension_or_error' | 'other';

export function classifySyntheticExtension(reason: SyntheticExtensionReason): 'ancillary_candidate' | 'record_correction_candidate' | 'manual_review' {
  if (reason === 'ancillary_work') return 'ancillary_candidate';
  if (reason === 'service_extension_or_error') return 'record_correction_candidate';
  return 'manual_review';
}
