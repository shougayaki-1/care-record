import { deriveNeutralPunchReview } from './neutralPunchReview';

type PunchPin = Readonly<{
  workspaceId: string;
  workerId: string;
  eventId: string;
  policyRevision: string;
}>;
type RangePolicy =
  | Readonly<{ mode: 'off' | 'store_at_punch' | 'worker_started_travel' }>
  | Readonly<{
    mode: 'range_only';
    trigger: 'punch';
    pin: PunchPin;
    radiusMetres: number;
  }>;
type RangeGrant = Readonly<{ purpose: 'punch_range_only'; pin: PunchPin }>;
type RangeSample = Readonly<{ pin: PunchPin }> & (
  | Readonly<{ status: 'permission_declined' | 'offline' | 'accuracy_unavailable' }>
  | Readonly<{ status: 'measured'; distanceMetres: number; uncertaintyMetres: number }>
);

function matches(expected: PunchPin, observed: PunchPin) {
  return (['workspaceId', 'workerId', 'eventId', 'policyRevision'] as const).every(key =>
    typeof expected[key] === 'string' && expected[key].trim().length > 0 && expected[key] === observed[key]);
}

/**
 * Local projection for an already accepted punch. The caller must independently
 * authorize this exact event and policy revision. Never request coordinates here.
 * The lazy input is an existing distance estimate, not a device or network API.
 */
export function reviewPunchRange(
  accepted: PunchPin,
  readEstimate: () => RangeSample,
  policy?: RangePolicy,
  grant?: RangeGrant,
): ReturnType<typeof deriveNeutralPunchReview> {
  if (policy?.mode !== 'range_only') return deriveNeutralPunchReview();
  try {
    if (policy.trigger !== 'punch' || grant?.purpose !== 'punch_range_only'
      || !matches(accepted, policy.pin) || !matches(accepted, grant.pin)
      || !Number.isFinite(policy.radiusMetres) || policy.radiusMetres < 0) return deriveNeutralPunchReview();

    const sample = readEstimate();
    if (!matches(accepted, sample.pin)) return deriveNeutralPunchReview();
    if (sample.status === 'permission_declined' || sample.status === 'offline' || sample.status === 'accuracy_unavailable') {
      return deriveNeutralPunchReview({ status: 'requested', reason: sample.status }, 'review_only');
    }
    if (sample.status !== 'measured' || !Number.isFinite(sample.distanceMetres) || sample.distanceMetres < 0
      || !Number.isFinite(sample.uncertaintyMetres) || sample.uncertaintyMetres < 0) return deriveNeutralPunchReview();

    // An estimate overlapping the permitted range is never grounds for escalation.
    return deriveNeutralPunchReview(sample.distanceMetres - sample.uncertaintyMetres > policy.radiusMetres
      ? { status: 'requested', reason: 'range_check_uncertain' }
      : { status: 'not_requested' }, 'review_only');
  } catch {
    // Do not propagate sensor details, log the input, or change punch acceptance.
    return deriveNeutralPunchReview();
  }
}
