import { z } from 'zod';
import { captureWorkspaceSession } from './workspaceSessionBoundary';
import { reportListHref } from './reportListRecordReturn';
import type { ReportListFilters } from './reportListData';

type Scope = { userId: string | null; organizationId: string };
const uuid = z.uuid();
const date = z.union([z.literal(''), z.iso.date()]);
const filterSchema = z.object({
  organizationId: z.string().min(1),
  filterClientId: z.union([z.literal('all'), uuid]),
  filterStatus: z.enum(['all','pending','approved','remanded']),
  filterShiftId: uuid.nullable(), startDate: date, endDate: date,
  onlyPending: z.boolean(), order: z.enum(['asc','desc']), orderBy: z.enum(['start_at','client_name']),
});
let active: (Scope & { token: string; filters: ReportListFilters; currentMonth: boolean; expires: number; session: AbortSignal }) | undefined;

export function isReportExportSettingsReturnToken(value: string | null): boolean {
  return uuid.safeParse(value).success;
}

// Legacy marker-only entries are distinguishable from a malformed new receipt.
export function reportExportSettingsToken(params: Pick<URLSearchParams, 'get' | 'getAll'>): string | null {
  const values=params.getAll('exportReturn');
  if (values.length===0) return null;
  return values.length===1 && isReportExportSettingsReturnToken(values[0]) ? values[0] : 'invalid';
}

/** Same-document display context only. No selections, record values, free-form
 * return URLs or persistent storage. A new visit supersedes the previous one. */
export function rememberReportExportSettingsReturn(scope: Scope, filters: ReportListFilters, currentMonth: boolean): string | null {
  active=undefined;
  const data=filterSchema.safeParse(filters);
  if (!scope.userId || !data.success || scope.organizationId!==data.data.organizationId) return null;
  try {
    const token=crypto.randomUUID();
    active={...scope,token,filters:data.data,currentMonth,expires:Date.now()+30*60*1000,session:captureWorkspaceSession()};
    return token;
  } catch { return null; }
}

/** Reuse the original filter conditions, even if the calendar month rolled
 * over during settings. Successful receipt is single-use and still requires
 * the normal authorized list read on the destination. */
export function completeReportExportSettingsReturn(scope: Scope, token: string): string | null {
  if (!active || active.session.aborted || active.expires<=Date.now()) { active=undefined; return null; }
  if (!isReportExportSettingsReturnToken(token) || active.token!==token) return null;
  const previous=active;
  active=undefined;
  if (!scope.userId || scope.userId!==previous.userId || scope.organizationId!==previous.organizationId) return null;
  const parts=new Intl.DateTimeFormat('en',{year:'numeric',month:'2-digit',timeZone:'Asia/Tokyo'}).formatToParts(new Date());
  const year=Number(parts.find(part=>part.type==='year')!.value);
  const month=Number(parts.find(part=>part.type==='month')!.value);
  const prefix=`${year}-${String(month).padStart(2,'0')}`;
  const sameMonth=previous.filters.startDate===`${prefix}-01` &&
    previous.filters.endDate===`${prefix}-${new Date(Date.UTC(year,month,0)).getUTCDate()}`;
  // This display-only marker can only *restrict* a missing client fallback.
  // Do not persist it as a preference or treat it as an authorization grant.
  return reportListHref(previous.filters,previous.currentMonth && sameMonth,true)+'&exportScope=restored';
}
