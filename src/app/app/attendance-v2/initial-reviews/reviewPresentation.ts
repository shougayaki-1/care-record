export const INITIAL_REVIEW_PATH = '/app/attendance-v2/initial-reviews';
export const REVIEW_REASON_MAX_CODE_POINTS = 500;

export type ReviewDecision = 'approve' | 'remand';
export type ReviewCommand = Readonly<{ action: 'approve' }> | Readonly<{ action: 'remand'; reason: string }>;
export type ReviewOutcome = 'approved' | 'remanded' | 'changed' | 'held' | 'denied' | 'unknown';
export type ReviewOperation = (command: ReviewCommand) => Promise<ReviewOutcome>;
export type InitialReviewInterval = Readonly<{ kind: 'work' | 'break'; from: string; until: string }>;
export type InitialReviewDisplay = Readonly<{
  workDate: string; workerLabel: string; intervals: readonly InitialReviewInterval[]; workedSeconds: number;
  decisionState: 'pending' | 'approved' | 'remanded';
}>;

/** A remand reason is shown to the worker. Never silently truncate it. */
export function validManualReviewReason(reason: string): boolean {
  return reason.length > 0 && reason === reason.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(reason)
    && Array.from(reason).length <= REVIEW_REASON_MAX_CODE_POINTS && new TextEncoder().encode(reason).length <= 2_000;
}

export function reviewWorkedDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds % 3_600 / 60);
  const remainder = seconds % 60;
  return `${hours}時間${minutes}分${remainder === 0 ? '' : `${remainder}秒`}`;
}
