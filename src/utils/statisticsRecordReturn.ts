/**
 * A return hint is created only by a same-document statistics navigation.
 * Never reads or stores client/record context in URL as return metadata,
 * localStorage, or a server. It does not grant access to either route.
 */
type Scope = { userId: string; organizationId: string };
type RecordScope = Scope & { clientId: string; reportId: string; draftKey: string };
type StatisticsView = 0 | 1 | 2;
type Location = { month: string; tabIndex: StatisticsView };
type Active = RecordScope & Location & { expiresAt: number };
type Pending = Scope & Location & { token: string; expiresAt: number };
let active: Active | undefined;
let pending: Pending | undefined;

export function clearStatisticsRecordReturn(): void {
  active = undefined;
  pending = undefined;
}
// A cleared or invalid month is not a successful empty result.
// Date.UTC aliases years below 100 into the twentieth century.
const selectableMonth = /^(?:0[1-9]\d{2}|[1-9]\d{3})-(?:0[1-9]|1[0-2])$/u;
export function isSelectableStatisticsMonth(month: string): boolean {
  return selectableMonth.test(month);
}
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const ACTIVE_MS = 30 * 60 * 1000;
const PENDING_MS = 30 * 1000;

export function rememberStatisticsRecordReturn(scope: RecordScope, month: string, tabIndex: StatisticsView = 2): boolean {
  active = undefined;
  pending = undefined;
  if (!scope.userId || !scope.organizationId || !uuid.test(scope.clientId) || !uuid.test(scope.reportId)
    || !uuid.test(scope.draftKey) || !isSelectableStatisticsMonth(month) || ![0, 1, 2].includes(tabIndex)) return false;
  active = { ...scope, month, tabIndex, expiresAt: Date.now() + ACTIVE_MS };
  return true;
}

export function completeStatisticsRecordReturn(scope: RecordScope): string | null {
  if (!active || active.expiresAt <= Date.now()) {
    active = undefined;
    return null;
  }
  if (scope.draftKey !== active.draftKey) return null;
  const entry = active;
  active = undefined;
  if (entry.userId !== scope.userId || entry.organizationId !== scope.organizationId
    || entry.clientId !== scope.clientId || entry.reportId !== scope.reportId) return null;
  let token: string;
  try {
    token = crypto.randomUUID();
  } catch {
    return null;
  }
  pending = { userId: scope.userId, organizationId: scope.organizationId, month: entry.month, tabIndex: entry.tabIndex, token, expiresAt: Date.now() + PENDING_MS };
  return `/app/statistics?recordReturn=${token}`;
}

export function takeStatisticsRecordReturnLocation(scope: Scope, token: string | null): Location | null {
  if (!pending || pending.expiresAt <= Date.now()) {
    pending = undefined;
    return null;
  }
  if (token !== pending.token) return null;
  const entry = pending;
  pending = undefined;
  return entry.userId === scope.userId && entry.organizationId === scope.organizationId ? { month: entry.month, tabIndex: entry.tabIndex } : null;
}

export function takeStatisticsRecordReturn(scope: Scope, token: string | null): string | null {
  return takeStatisticsRecordReturnLocation(scope, token)?.month ?? null;
}

/** Reuse only the unconsumed receipt issued by this navigation attempt. */
export function prepareStatisticsReadbackReturn(scope: RecordScope) {
  const href = completeStatisticsRecordReturn(scope);
  const receipt = pending;
  if (!href || !receipt) return null;
  return () => pending === receipt && receipt.expiresAt > Date.now() ? href : null;
}
