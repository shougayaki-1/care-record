import { supabase } from '@/lib/supabase';
import type { ReportStatus } from '@/utils/reportStatus';
import type { ReportValuesData } from '@/utils/reportsExport';
import type { FormItem } from '@/utils/templateHelper';

export type Report = {
  id: string; start_at: string; end_at: string; created_at: string; updated_at: string; status: ReportStatus; approved_at: string | null;
  segment_id: string | null;
  segment?: { service_type: { name: string } | null } | null;
  clients: { id: string; name: string; organization_id: string };
  helper: { name: string };
  approved_by_user?: { name: string };
  report_values: { helpers: string[] | null } | { helpers: string[] | null }[] | null;
};

export type ExportReport = Omit<Report, 'report_values'> & {
  report_values: { data: ReportValuesData } | { data: ReportValuesData }[];
};

const REPORT_PAGE_SIZE = 50;
const EXPORT_CLIENT_BATCH_SIZE = 50;

export async function loadReportValues(reports: Report[], signal?: AbortSignal, format?: 'csv'): Promise<ExportReport[]> {
  const valuesById = new Map<string, ReportValuesData>();
  for (let start = 0; start < reports.length; start += REPORT_PAGE_SIZE) {
    signal?.throwIfAborted();
    const ids = reports.slice(start, start + REPORT_PAGE_SIZE).map((report) => report.id);
    const { data, error, count } = await supabase.from('report_values')
      .select('report_id, data', format === 'csv' ? { count: 'exact' } : undefined).in('report_id', ids);
    signal?.throwIfAborted();
    if (error) throw error;
    if (format === 'csv' && (error !== null || !Array.isArray(data) || count !== data.length
      || data.length !== ids.length || data.some(row => !ids.includes(row.report_id)))) {
      throw new Error('Invalid CSV report response');
    }
    for (const row of data ?? []) {
      if (format === 'csv' && valuesById.has(row.report_id)) throw new Error('Duplicate CSV report');
      valuesById.set(row.report_id, row.data as ReportValuesData);
    }
  }
  return reports.map((report) => {
    const value = valuesById.get(report.id);
    if (value == null) throw new Error('Export report body is missing');
    return { ...report, report_values: { data: value } };
  });
}

// Capture selection and metadata before the first await (including confirmation).
export function snapshotExportReports(reports: Report[], selected: readonly string[]): Report[] {
  return structuredClone(selected.length > 0 ? reports.filter((report) => selected.includes(report.id)) : reports);
}

async function loadExportTemplateBatch(clientIds: string[], signal?: AbortSignal, format?: 'csv') {
  signal?.throwIfAborted();
  const { data, error, count } = await supabase.from('form_templates')
    .select('client_id, schema', format === 'csv' ? { count: 'exact' } : undefined).in('client_id', clientIds);
  signal?.throwIfAborted();
  if (error) throw error;
  if (format === 'csv' && (error !== null || !Array.isArray(data) || count !== data.length
    || data.some(row => !clientIds.includes(row.client_id) || (row.schema !== null && !Array.isArray(row.schema))))) {
    throw new Error('Invalid CSV template response');
  }
  return (data ?? []).map((template) => ({ client_id: template.client_id, schema: template.schema as FormItem[] | null }));
}

export async function loadExportTemplates(clientIds: readonly string[], signal?: AbortSignal, format?: 'csv') {
  const ids = [...new Set(clientIds)];
  const templates = [];
  for (let start = 0; start < ids.length; start += EXPORT_CLIENT_BATCH_SIZE) {
    templates.push(...await loadExportTemplateBatch(ids.slice(start, start + EXPORT_CLIENT_BATCH_SIZE), signal, format));
  }
  return templates;
}

export async function loadGasExportClients(clientIds: readonly string[], signal?: AbortSignal) {
  const ids = [...new Set(clientIds)];
  const clients = [];
  for (let start = 0; start < ids.length; start += EXPORT_CLIENT_BATCH_SIZE) {
    signal?.throwIfAborted();
    const { data, error } = await supabase.from('clients').select('id, name, google_template_id, google_folder_id')
      .in('id', ids.slice(start, start + EXPORT_CLIENT_BATCH_SIZE));
    signal?.throwIfAborted();
    if (error) throw error;
    clients.push(...data ?? []);
  }
  const fetched = new Set(clients.map(({ id }) => id));
  if (fetched.size !== clients.length || fetched.size !== ids.length || ids.some((id) => !fetched.has(id))) {
    throw new Error('Export client is missing or invalid');
  }
  return clients;
}

export async function loadPdfTemplates(clientIds: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, FormItem[]>> {
  const ids = [...new Set(clientIds)];
  const templates = new Map<string, FormItem[]>();
  for (let start = 0; start < ids.length; start += EXPORT_CLIENT_BATCH_SIZE) {
    const batch = ids.slice(start, start + EXPORT_CLIENT_BATCH_SIZE);
    const requested = new Set(batch);
    for (const { client_id, schema } of await loadExportTemplateBatch(batch, signal)) {
      if (!requested.has(client_id)) throw new Error('Unexpected PDF template client');
      // Keep the old maybeSingle() contract: never choose an arbitrary duplicate.
      if (templates.has(client_id)) throw new Error('Multiple PDF templates for a client');
      templates.set(client_id, schema ?? []);
    }
  }
  return templates;
}
