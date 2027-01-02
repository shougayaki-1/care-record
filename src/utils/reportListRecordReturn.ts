import type { ReportListFilters } from './reportListData';

type Scope = { userId: string; organizationId: string; clientId: string; reportId: string; draftKey: string };
export type ReportListReturnPosition = Readonly<{ page: number; index: number; reportId: string }>;
type Entry = Scope & { href: string; expires: number; filterKey: string; position?: ReportListReturnPosition };
type Pending = Pick<Scope, 'userId' | 'organizationId'> & { token: string; expires: number; filterKey: string; position: ReportListReturnPosition };
let pending: Pending | undefined;
let active: Entry | undefined;
let generation = 0;

export function clearReportListRecordReturn(): void {
  active = undefined;
  pending = undefined;
  generation++;
}
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

const filterKey = (f: ReportListFilters, currentMonth: boolean, exportView: boolean) => JSON.stringify([
  f.organizationId, f.filterClientId, f.filterStatus, f.startDate, f.endDate, f.onlyPending, f.filterShiftId, f.order, f.orderBy, currentMonth, exportView,
]);

/** Serialize only known list display coordinates to the fixed reports route. */
export function reportListHref(filters: ReportListFilters, currentMonth: boolean, exportView: boolean): string {
  const params = new URLSearchParams({
    clientId: filters.filterClientId, recordStatus: filters.filterStatus,
    from: filters.startDate, to: filters.endDate, status: filters.onlyPending ? 'unapproved' : 'all',
    order: filters.order, orderBy: filters.orderBy,
  });
  if (filters.filterShiftId) params.set('shiftId', filters.filterShiftId);
  if (currentMonth) params.set('period', 'current_month');
  if (exportView) params.set('view', 'export');
  return '/app/reports?' + params;
}

/** Same-document, one-shot list context. Never accept a return URL from the
 * record query, and do not persist selected rows or results. */
export function rememberReportListReturn(scope: Scope, filters: ReportListFilters, currentMonth: boolean, exportView: boolean, position?: { page: number; index: number }) {
  generation++;
  active = undefined;
  pending = undefined;
  if (!scope.userId || scope.organizationId !== filters.organizationId || !uuid.test(scope.clientId) ||
      !uuid.test(scope.reportId) || !uuid.test(scope.draftKey)) return;
  // The fixed 50-row list contract bounds the local hint; arbitrary URL offsets are never accepted.
  const validPosition = position && Number.isSafeInteger(position.page) && position.page >= 0 && position.page <= Math.floor(Number.MAX_SAFE_INTEGER / 50)
    && Number.isSafeInteger(position.index) && position.index >= 0 && position.index < 50;
  active = { ...scope, href: reportListHref(filters, currentMonth, exportView), expires: Date.now() + 30 * 60 * 1000,
    filterKey: filterKey(filters, currentMonth, exportView), position: validPosition ? { ...position, reportId: scope.reportId } : undefined };
}

export function completeReportListReturn(scope: Scope): string | null {
  if (!active || active.expires <= Date.now()) { active = undefined; return null; }
  if (active.draftKey !== scope.draftKey) return null;
  const previous = active;
  active = undefined;
  if (previous.userId !== scope.userId || previous.organizationId !== scope.organizationId ||
      previous.clientId !== scope.clientId || previous.reportId !== scope.reportId) return null;
  if (!previous.position) return previous.href;
  let token: string;
  try { token = crypto.randomUUID(); } catch { return previous.href; }
  pending = { userId: scope.userId, organizationId: scope.organizationId, token, filterKey: previous.filterKey,
    position: previous.position, expires: Math.min(previous.expires, Date.now() + 30_000) };
  return `${previous.href}&reportReturn=${token}`;
}

export function takeReportListReturnPosition(scope: Pick<Scope, 'userId' | 'organizationId'>, token: string | null, filters: ReportListFilters, currentMonth: boolean, exportView: boolean): ReportListReturnPosition | null {
  if (!pending || pending.expires <= Date.now()) { pending = undefined; return null; }
  if (token !== pending.token) return null;
  const entry = pending;
  pending = undefined;
  return entry.userId === scope.userId && entry.organizationId === scope.organizationId &&
    entry.filterKey === filterKey(filters, currentMonth, exportView) ? entry.position : null;
}

/** An interrupted exit keeps only the original list lifetime, never a new 30 minutes. */
export function prepareReportListReadbackReturn(scope: Scope) {
  const original = active;
  const href = completeReportListReturn(scope);
  if (!href || !original) return null;
  const attempt = generation;
  const receipt = pending;
  return () => {
    if (generation !== attempt || original.expires <= Date.now()) return null;
    return !receipt || (pending === receipt && receipt.expires > Date.now()) ? href : original.href;
  };
}
