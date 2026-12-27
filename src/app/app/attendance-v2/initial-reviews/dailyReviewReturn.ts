import { isManualWorkDate } from '../me/manual/manualIntervalInput';
import { INITIAL_REVIEW_PATH } from './reviewPresentation';
import type { ReviewReturnParams } from './workbench/reviewReturn';

export type InitialReviewReturnParams = ReviewReturnParams & Readonly<{
  returnDate?: string | string[];
}>;

export function dailyReviewHref(workDate: string) {
  return INITIAL_REVIEW_PATH + '?' + new URLSearchParams({ workDate });
}

export function dailyReviewQuery(workDate: string) {
  return '?' + new URLSearchParams({ returnDate: workDate });
}

/** Only carry the day on an authorized ready case, never infer it from an
 * arbitrary query, a held response, or a different case's day. The destination
 * independently rechecks its current list admission. */
export function dailyReviewReturn(params: InitialReviewReturnParams | undefined, actualDay?: string, now = new Date()) {
  if (!params || params.returnMonth !== undefined || params.returnDay !== undefined || params.returnAfter !== undefined ||
      params.returnKind !== undefined ||
      !isManualWorkDate(params.returnDate) || params.returnDate !== actualDay ||
      params.returnDate > new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10)) return null;
  return { href: dailyReviewHref(params.returnDate), query: dailyReviewQuery(params.returnDate) };
}
