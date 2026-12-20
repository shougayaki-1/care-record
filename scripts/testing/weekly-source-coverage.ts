/**
 * Offline #280 source-coverage contract for synthetic comparison inputs.
 *
 * A retrieval adapter must supply the required whole-week window and attest
 * which window each feed read. This validates the structure of that evidence;
 * it cannot establish authorization, snapshot consistency, or completeness of
 * individual rows. It does not plan weeks, fetch data, or allocate overtime.
 */

export type CoverageWindow = Readonly<{ startSecond: number; endSecond: number }>;
type CoveragePage = Readonly<{ requestedAfter: string | null; nextCursor: string | null }>;

export type SourceReceipt =
  | Readonly<{ status: 'failed' | 'forbidden' }>
  | Readonly<{
    status: 'fetched';
    window: CoverageWindow;
    pages: readonly CoveragePage[];
  }>;

type SourceCoverage =
  | { status: 'complete' }
  | { status: 'incomplete'; reason: 'required-window' | 'source-window' | 'failed' | 'forbidden' | 'pagination' };

function validWindow(window: CoverageWindow) {
  return Number.isSafeInteger(window.startSecond) && Number.isSafeInteger(window.endSecond)
    && window.startSecond < window.endSecond;
}

function assessSource(required: CoverageWindow, receipt: SourceReceipt): SourceCoverage {
  if (!validWindow(required)) return { status: 'incomplete', reason: 'required-window' };
  if (receipt.status !== 'fetched') return { status: 'incomplete', reason: receipt.status };
  const { window, pages } = receipt;
  if (!validWindow(window) || window.startSecond > required.startSecond || window.endSecond < required.endSecond) {
    return { status: 'incomplete', reason: 'source-window' };
  }

  const seen = new Set<string>();
  let expected: string | null = null;
  for (const [i, { requestedAfter, nextCursor }] of pages.entries()) {
    if (requestedAfter !== expected) return { status: 'incomplete', reason: 'pagination' };
    if (nextCursor === null) {
      return i === pages.length - 1 ? { status: 'complete' } : { status: 'incomplete', reason: 'pagination' };
    }
    if (nextCursor.trim().length === 0 || seen.has(nextCursor)) return { status: 'incomplete', reason: 'pagination' };
    seen.add(nextCursor);
    expected = nextCursor;
  }
  // A response is not complete until even an empty result has reached its terminal page.
  return { status: 'incomplete', reason: 'pagination' };
}

export function assessSyntheticWeeklySourceCoverage(
  required: CoverageWindow,
  receipts: Readonly<{ plan: SourceReceipt; actual: SourceReceipt }>,
): Readonly<{ plan: SourceCoverage; actual: SourceCoverage }> {
  return { plan: assessSource(required, receipts.plan), actual: assessSource(required, receipts.actual) };
}
