import type { ReportListFilters } from './reportListData';

type Scope = { userId: string; organizationId: string; clientId: string; reportId: string; draftKey: string };
type Entry = Scope & { href: string; expires: number };
let active: Entry | undefined;
let generation = 0;

export function clearReportListRecordReturn(): void {
  active = undefined;
  generation++;
}
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** Same-document, one-shot list context. Never accept a return URL from the
 * record query, and do not persist selected rows or results. */
export function rememberReportListReturn(scope: Scope, filters: ReportListFilters, currentMonth: boolean, exportView: boolean) {
  generation++;
  active = undefined;
  if (!scope.userId || scope.organizationId !== filters.organizationId || !uuid.test(scope.clientId) ||
      !uuid.test(scope.reportId) || !uuid.test(scope.draftKey)) return;
  const params = new URLSearchParams({
    clientId: filters.filterClientId, recordStatus: filters.filterStatus,
    from: filters.startDate, to: filters.endDate, status: filters.onlyPending ? 'unapproved' : 'all',
    order: filters.order, orderBy: filters.orderBy,
  });
  if (filters.filterShiftId) params.set('shiftId', filters.filterShiftId);
  if (currentMonth) params.set('period', 'current_month');
  if (exportView) params.set('view', 'export');
  active = { ...scope, href: '/app/reports?' + params, expires: Date.now() + 30 * 60 * 1000 };
}

export function completeReportListReturn(scope: Scope): string | null {
  if (!active || active.expires <= Date.now()) { active = undefined; return null; }
  if (active.draftKey !== scope.draftKey) return null;
  const previous = active;
  active = undefined;
  return previous.userId === scope.userId && previous.organizationId === scope.organizationId &&
    previous.clientId === scope.clientId && previous.reportId === scope.reportId ? previous.href : null;
}

/** An interrupted exit keeps only the original list lifetime, never a new 30 minutes. */
export function prepareReportListReadbackReturn(scope: Scope) {
  const expires = active?.expires;
  const href = completeReportListReturn(scope);
  if (!href || !expires) return null;
  const attempt = generation;
  return () => generation === attempt && expires > Date.now() ? href : null;
}
