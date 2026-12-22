// #298: derive a neutral suggestion from a caller-supplied, coarse cue.
// This is not permission, collection, storage, disclosure, or a decision on attendance.
type ReviewMode = 'off' | 'review_only';
type ReviewSignal =
  | Readonly<{ status: 'not_assessed' | 'not_requested' | 'resolved' }>
  | Readonly<{
    status: 'requested';
    reason: 'range_check_uncertain' | 'travel_check_uncertain' | 'duplicate_signal' | 'correction_signal'
      | 'permission_declined' | 'offline' | 'accuracy_unavailable';
  }>;

type ReviewProjection = Readonly<{
  status: 'not_evaluated' | 'no_review_suggested' | 'review_suggested';
  attendanceEffect: 'unchanged';
}>;

function projection(status: ReviewProjection['status']): ReviewProjection {
  return { status, attendanceEffect: 'unchanged' };
}

export function deriveNeutralPunchReview(signal?: ReviewSignal, mode: ReviewMode = 'off'): ReviewProjection {
  // OFF (or an unrecognized runtime mode) does not even inspect the cue.
  if (mode !== 'review_only') return projection('not_evaluated');
  if (signal?.status === 'not_requested' || signal?.status === 'resolved') return projection('no_review_suggested');
  if (signal?.status !== 'requested') return projection('not_evaluated');

  // Lack of permission, connectivity or precision is not adverse evidence and never generates a
  // suggestion on its own. No input reason or other detail is echoed, even for a review candidate.
  switch (signal.reason) {
    case 'permission_declined':
    case 'offline':
    case 'accuracy_unavailable':
      return projection('no_review_suggested');
    case 'range_check_uncertain':
    case 'travel_check_uncertain':
    case 'duplicate_signal':
    case 'correction_signal':
      return projection('review_suggested');
    default:
      return projection('not_evaluated');
  }
}
