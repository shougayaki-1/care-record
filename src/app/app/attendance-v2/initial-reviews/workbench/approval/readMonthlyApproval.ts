import 'server-only';
import { readManualInitialReview, type ManualReviewReadPorts } from '../../manualInitialReviewWeb';
import { parsePendingSearch, readPendingReviewPage, type PendingReviewPorts } from '../pendingReviewWeb';

// Use the exact admitted continuation. A correction is never a substitute for an initial submission.
export async function readMonthlyApproval(
  raw: { month?: unknown; after?: unknown }, pending: PendingReviewPorts, manual: ManualReviewReadPorts,
) {
  const query = parsePendingSearch({ month: raw.month, after: raw.after });
  const permitted = () => pending.permitted() && manual.permitted();
  if (!query || !permitted()) return null;
  try {
    const scope = await pending.readWorkspace();
    if (!scope?.sessionId || !permitted()) return null;
    const readWorkspace = async () => {
      const current = await pending.readWorkspace();
      return current && current.actorId === scope.actorId && current.sessionId === scope.sessionId &&
        current.organizationId === scope.organizationId ? current : null;
    };
    const readDetailWorkspace = async () => {
      const current = await manual.readWorkspace();
      return current && typeof current === 'object' &&
        'actorId' in current && current.actorId === scope.actorId &&
        'organizationId' in current && current.organizationId === scope.organizationId &&
        'sessionId' in current && current.sessionId === scope.sessionId ? current : null;
    };
    const list = () => readPendingReviewPage({ ...pending, permitted, readWorkspace }, query);
    const page = await list();
    if (!page) return null;
    const items = [];
    for (const item of page.cases) {
      if (item.kind !== 'initial') continue;
      const detail = await readManualInitialReview(item.caseId, { ...manual, permitted, readWorkspace: readDetailWorkspace });
      if (detail.state !== 'ready' || !detail.confirm || detail.view.workDate !== item.workDate ||
        detail.view.workerLabel !== item.workerLabel) return null;
      items.push({ caseId: item.caseId, view: detail.view, confirm: detail.confirm });
    }
    if (JSON.stringify(await list()) !== JSON.stringify(page) || !permitted()) return null;
    return { query, items, corrections: page.cases.length - items.length, next: page.nextCaseId };
  } catch { return null; }
}
