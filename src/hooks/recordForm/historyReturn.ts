import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { buildRecordPath } from '@/utils/recordNavigation';
import type { RecordFeedItem } from '@/utils/recordFeed';

type Scope = { userId: string; organizationId: string; clientId: string; reportId: string; draftKey: string };
type Position = Scope & { day: string; key: string; mode?: 'list' | 'calendar'; filterDate?: string; session: AbortSignal; expires: number };

// Keep only a one-use position in this tab. Returning always reloads the feed.
let position: Position | undefined;

export function clearHistoryPosition() {
  position = undefined;
}

export function openHistoryRecord(userId: string, organizationId: string, day: string, record: RecordFeedItem, mode: 'list' | 'calendar' = 'calendar', filterDate = '') {
  clearHistoryPosition();
  const route = record.href?.match(/^\/app\/record\/([^/?#]+)\?reportId=([^&#]+)$/);
  if (record.kind !== 'report' || !route || route[2] !== record.id) return null;
  const clientId = route[1];
  const path = buildRecordPath(clientId, { reportId: record.id });
  const draftKey = new URLSearchParams(path.split('?')[1]).get('draftKey');
  if (!draftKey) return null;
  position = {
    userId, organizationId, clientId, reportId: record.id, draftKey, day, key: 'report:' + record.id, mode, filterDate,
    session: captureWorkspaceSession(), expires: Date.now() + 30 * 60 * 1000,
  };
  return path;
}

export function getHistoryPosition(userId: string | null, organizationId: string) {
  return position && !position.session.aborted && position.expires > Date.now()
    && position.organizationId === organizationId && position.userId === userId ? position : undefined;
}

export function prepareHistoryReturn(scope: Scope) {
  const hint = getHistoryPosition(scope.userId, scope.organizationId);
  if (!hint || hint.clientId !== scope.clientId || hint.reportId !== scope.reportId || hint.draftKey !== scope.draftKey) return null;
  return () => getHistoryPosition(scope.userId, scope.organizationId) === hint ? '/app/history' : null;
}
