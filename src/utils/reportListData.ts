import { supabase } from '@/lib/supabase';
import type { Report } from '@/utils/reportExportData';

export const REPORT_PAGE_SIZE = 50;
// Keep the established limits of auditReportExport and the mutation RPCs.
export const REPORT_EXPORT_LIMIT = 1_000;
export const REPORT_MUTATION_LIMIT = 100;

const REPORT_COLUMNS = `
  id, start_at, end_at, created_at, updated_at, status, approved_at, segment_id,
  clients!inner ( id, name, organization_id ),
  helper:profiles!reports_helper_id_fkey ( name ),
  approved_by_user:profiles!reports_approved_by_fkey ( name ),
  report_values ( helpers: data->_helpers ),
  segment:shift_segments ( service_type:service_types ( name ) )
`;

export type ReportListFilters = {
  organizationId: string;
  filterClientId: string;
  filterStatus: string;
  filterShiftId: string | null;
  startDate: string;
  endDate: string;
  onlyPending: boolean;
  order: 'asc' | 'desc';
  orderBy: 'start_at' | 'client_name';
};
type ReportListPage = { reports: Report[]; total: number };
export const EMPTY_REPORT_PAGE: ReportListPage = { reports: [], total: 0 };

export class ReportListRequestError extends Error {}
export const reportListChanged = () => new ReportListRequestError('検索結果が変わったため処理を中止しました。再検索してからやり直してください。');
const tooMany = () => new ReportListRequestError('対象が1,000件を超えています。利用者や日付で絞り込んでください。');

function reportsQuery(filters: ReportListFilters) {
  // A single related-table filter avoids a capped list of report IDs (or an
  // oversized URL) for shifts. Both relations retain their existing RLS.
  let query = supabase.from('reports')
    .select(REPORT_COLUMNS + (filters.filterShiftId ? ', matching_shift:report_shifts!inner()' : ''), { count: 'exact' })
    .eq('clients.organization_id', filters.organizationId)
    .is('deleted_at', null)
    .neq('status', 'draft');

  if (filters.filterShiftId) query = query.eq('matching_shift.shift_id', filters.filterShiftId);
  if (filters.filterClientId !== 'all') query = query.eq('client_id', filters.filterClientId);
  if (filters.startDate) query = query.gte('start_at', `${filters.startDate}T00:00:00`);
  if (filters.endDate) query = query.lte('end_at', `${filters.endDate}T23:59:59`);
  if (filters.onlyPending) query = query.in('status', ['pending', 'remanded']);
  else if (filters.filterStatus !== 'all') query = query.eq('status', filters.filterStatus);

  // clients is a many-to-one relation. This is a top-level related ordering,
  // not the supplementary ordering of the embedded client data.
  return query.order(filters.orderBy === 'start_at' ? 'start_at' : 'clients(name)', {
    ascending: filters.order === 'asc',
  }).order('id', { ascending: true });
}

async function readReports(query: ReturnType<typeof reportsQuery>, organizationId: string, start: number, size: number, signal?: AbortSignal) {
  let request = query.range(start, start + size - 1);
  if (signal) request = request.abortSignal(signal);
  const { data, error, count } = await request;
  signal?.throwIfAborted();
  if (error) throw error;
  if (count === null || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data)) throw reportListChanged();
  const reports = data as unknown as Report[];
  if (reports.length !== Math.max(0, Math.min(count - start, size))
      || new Set(reports.map(({ id }) => id)).size !== reports.length
      || reports.some(({ id, clients }) => !id || clients?.organization_id !== organizationId)) throw reportListChanged();
  return { reports, total: count };
}

export async function loadReportPage(filters: ReportListFilters, page: number, signal?: AbortSignal): Promise<ReportListPage> {
  const start = page * REPORT_PAGE_SIZE;
  const read = (offset: number, size: number) => readReports(reportsQuery(filters), filters.organizationId, offset, size, signal);
  try {
    return await read(start, REPORT_PAGE_SIZE);
  } catch (error) {
    if (start === 0 || typeof error !== 'object' || error === null || !('code' in error) || error.code !== 'PGRST103') throw error;
    // The SDK doesn't return the count for a range error. Read the exact total
    // in the same scope so the page can move to the last valid offset, not 0.
    signal?.throwIfAborted();
    const { total } = await read(0, 1);
    return start >= total ? { reports: [], total } : read(start, REPORT_PAGE_SIZE);
  }
}

// A single scoped statement pins the bounded metadata manifest. OFFSET scans
// across multiple statements can miss a row when the count stays unchanged.
export async function loadReportManifest(filters: ReportListFilters, displayedTotal: number, signal?: AbortSignal): Promise<Report[]> {
  signal?.throwIfAborted();
  if (displayedTotal > REPORT_EXPORT_LIMIT) throw tooMany();
  const { reports, total } = await readReports(reportsQuery(filters), filters.organizationId, 0, REPORT_EXPORT_LIMIT, signal);
  if (total > REPORT_EXPORT_LIMIT) throw tooMany();
  if (total !== displayedTotal) throw reportListChanged();
  return reports;
}

// The user pinned explicit IDs, not OFFSET positions. Read them by ID within
// the same filters and RLS, and reject changed/missing IDs instead of guessing
// from selected-row snapshots. Bounded batches keep UUID query URLs small.
export async function revalidateSelectedReports(filters: ReportListFilters, pinned: readonly Report[], signal?: AbortSignal): Promise<void> {
  if (pinned.length > REPORT_EXPORT_LIMIT) throw tooMany();
  for (let start = 0; start < pinned.length; start += REPORT_PAGE_SIZE) {
    signal?.throwIfAborted();
    const expected = pinned.slice(start, start + REPORT_PAGE_SIZE);
    const ids = expected.map(({ id }) => id);
    const { reports, total } = await readReports(reportsQuery(filters).in('id', ids), filters.organizationId, 0, ids.length, signal);
    const byId = new Map(reports.map((report) => [report.id, report]));
    const ordered = ids.map((id) => byId.get(id));
    if (total !== expected.length || reports.length !== expected.length || !ordered.every((report, index) => report && sameReportVersion(expected[index], report))) {
      throw reportListChanged();
    }
  }
}

/** Read the original selected IDs, without the status filter that a successful
 * transition may have changed. All other filters and existing RLS stay pinned.
 * Missing rows cannot prove that the transition completed. Do not return data
 * beyond the exact originally selected IDs. */
export async function readTransitionStates(filters: ReportListFilters, ids: readonly string[], signal?: AbortSignal) {
  if (!ids.length || ids.length > REPORT_MUTATION_LIMIT || new Set(ids).size !== ids.length) throw reportListChanged();
  const states: Record<'pending' | 'approved' | 'remanded', number> = { pending: 0, approved: 0, remanded: 0 };
  for (let start = 0; start < ids.length; start += REPORT_PAGE_SIZE) {
    signal?.throwIfAborted();
    const batch = ids.slice(start, start + REPORT_PAGE_SIZE);
    const { reports } = await readReports(reportsQuery({ ...filters, onlyPending: false, filterStatus: 'all' }).in('id', batch), filters.organizationId, 0, batch.length, signal);
    if (reports.length !== batch.length || !reports.every(row => batch.includes(row.id))) return null;
    for (const row of reports) {
      if (row.status !== 'pending' && row.status !== 'approved' && row.status !== 'remanded') return null;
      states[row.status]++;
    }
  }
  return states;
}

function sameReportVersion(a: Report, b: Report): boolean {
  return a.id === b.id && a.updated_at === b.updated_at && a.status === b.status;
}

export function assertSameReportManifest(expected: readonly Report[], current: readonly Report[]): void {
  if (expected.length !== current.length || !expected.every((report, index) => sameReportVersion(report, current[index]))) {
    throw reportListChanged();
  }
}

export async function loadReportAiCount(organizationId: string): Promise<number> {
  const { count, error } = await supabase.from('ai_import_candidates')
    .select('id', { count: 'exact', head: true }).eq('organization_id', organizationId);
  if (error) throw error;
  return count ?? 0;
}
