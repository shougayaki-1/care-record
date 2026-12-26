import { ActionResultError, needsActionRecovery } from '@/utils/actionResult';

export const TRANSITION_UNKNOWN = 'REPORT_TRANSITION_OUTCOME_UNKNOWN';
export const transitionUnknownMessage = '承認・差し戻しの結果を確認できません。同じ操作を再送せず、現在の記録の状態を確認してください。';

/** Only a response from an attempted transition can be ambiguous.
 * An explicit public rejection stays distinct from a lost/unclassified result. */
export class ReportTransitionError extends ActionResultError {
  constructor(code: string, message: string, readonly reportId?: string) { super(code, message); }
}

export function transitionFailure(error: unknown, reportId?: string): ReportTransitionError {
  if (error instanceof ActionResultError && ['UNAUTHENTICATED', 'SESSION_EXPIRED', 'FORBIDDEN', 'VALIDATION_ERROR', 'VERSION_CONFLICT', 'NOT_FOUND'].includes(error.code)) return new ReportTransitionError(error.code, error.message, reportId);
  return new ReportTransitionError(TRANSITION_UNKNOWN, transitionUnknownMessage, reportId);
}

export function needsTransitionReadback(error: unknown): boolean {
  return error instanceof ActionResultError && error.code === TRANSITION_UNKNOWN;
}

export function transitionRecoveryMessage(error: ActionResultError): string {
  if (needsActionRecovery(error)) return 'セッションを確認できません。ログインし直して現在の記録を確認してください。';
  if (error.code === 'FORBIDDEN') return 'この操作を行う権限がありません。担当者に確認してください。';
  return error.message;
}

export function transitionAccessBlocked(error: unknown): boolean {
  return error instanceof ReportTransitionError && (needsActionRecovery(error) || error.code === 'FORBIDDEN');
}

/** Safe classification of known REST rejection codes during the read phase
 * only. Never expose transport/provider messages or infer expiry from timeout. */
export function transitionReadAccessError(error: unknown): ActionResultError | null {
  if (error instanceof ActionResultError && (needsActionRecovery(error) || error.code === 'FORBIDDEN')) return error;
  if (typeof error === 'object' && error !== null && 'code' in error) {
    if (error.code === 'PGRST301' || error.code === 'PGRST302') return new ActionResultError('SESSION_EXPIRED', 'セッションを確認できません。');
    if (error.code === '42501') return new ActionResultError('FORBIDDEN', '現在の状態を確認する権限がありません。');
  }
  return null;
}
