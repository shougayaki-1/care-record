import { DEFAULT_TEMPLATE } from '@/constants/formTemplates';
import type { FormItem, FormValue } from './templateHelper';
import { getReportStatusLabel } from './reportStatus';

export type ReportValuesData = Record<string, FormValue>;

export type ReportForCsvExport = {
  id: string;
  start_at: string;
  end_at: string;
  created_at: string;
  updated_at: string;
  status: string;
  approved_at: string | null;
  clients: { id: string; name: string };
  helper: { name: string } | Array<{ name: string }>;
  approved_by_user?: { name: string };
  report_values: { data: ReportValuesData } | Array<{ data: ReportValuesData }>;
};

type CsvColumnDef = {
  header: string;
  key: string;
  type: 'value' | 'bool' | 'option';
  matchValue?: string;
};

export function getReportData(report: ReportForCsvExport): ReportValuesData | null {
  if (!report.report_values) return null;
  if (Array.isArray(report.report_values)) return report.report_values[0]?.data ?? null;
  return report.report_values.data;
}

export function getReportHelperNames(report: ReportForCsvExport): string {
  const data = getReportData(report);
  const helpers = (data?._helpers as string[]) || [];
  if (helpers.length > 0) return helpers.join(', ');
  const fallbackName = Array.isArray(report.helper) ? report.helper[0]?.name : report.helper?.name;
  return fallbackName || '不明';
}

export function buildTravelSettlementCsv(reports: ReportForCsvExport[]): { csv: string; missingCount: number; itemCount: number } {
  const rows: string[][] = [['訪問日', '利用者', 'スタッフ', '移動手段', '精算額(円)', '記録ID']];
  let missingCount = 0;
  const methodLabel: Record<string, string> = { car: '車', public_transport: '公共交通機関', other: 'その他', none: '交通費なし' };
  for (const report of reports.filter((item) => item.status === 'approved')) {
    const data = getReportData(report) as unknown as { travel_expenses?: Array<{ staff_id: string; staff_name: string; method: string; amount_yen: number | null }> } | null;
    const expenses = data?.travel_expenses;
    if (!Array.isArray(expenses) || expenses.length === 0 || expenses.some((expense) => expense.amount_yen == null || !expense.staff_name)) {
      missingCount++;
      continue;
    }
    for (const expense of expenses) {
      const visitDate = new Date(report.start_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
      rows.push([visitDate, report.clients.name, expense.staff_name, methodLabel[expense.method] ?? 'その他', String(expense.amount_yen), report.id]);
    }
  }
  const escapeCell = (cell: string) => {
    const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return { csv: '\uFEFF' + rows.map((row) => row.map(escapeCell).join(',')).join('\n'), missingCount, itemCount: rows.length - 1 };
}

function safeText(value: string) {
  return /^[\t\r\n]|^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u.test(value) ? `'${value}` : value;
}

function csvCell(value: unknown, quote = false) {
  const text = String(value ?? '');
  const safe = typeof value === 'number' ? text : safeText(text);
  return quote || safe !== text || /[,"\r\n]/.test(text) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

type ClientTemplate = { client_id: string; schema: FormItem[] | null };

function expandTemplate(schema: FormItem[]): CsvColumnDef[] {
  const columns: CsvColumnDef[] = [];
  const keys = new Set<string>();
  for (const item of schema) {
    if (item.type === 'section') continue;
    const key = item.id;
    if (!key.trim() || !item.label.trim() || keys.has(key)) throw new Error('Ambiguous CSV answer key');
    keys.add(key);
    if (['multicheckbox', 'select'].includes(item.type) && item.options) {
      for (const option of new Set(item.options.split(',').map(value => value.trim()).filter(Boolean))) {
        columns.push({ header: `${item.label}_${option}`, key, type: 'option', matchValue: option });
      }
    } else {
      columns.push({ header: item.label, key, type: item.type === 'checkbox' ? 'bool' : 'value' });
    }
    if (item.hasDetail) {
      const detail = `${key}_detail`;
      if (keys.has(detail)) throw new Error('Ambiguous CSV detail key');
      keys.add(detail);
      columns.push({ header: `${item.label}_詳細`, key: detail, type: 'value' });
    }
  }
  return columns;
}

function answerCell(data: ReportValuesData, column: CsvColumnDef) {
  if (!Object.hasOwn(data, column.key)) return '';
  const value = data[column.key];
  if (column.type === 'bool') return value === true || value === 'true' ? '○' : '';
  if (column.type === 'option') {
    const matched = Array.isArray(value) ? value.includes(column.matchValue ?? '') : value === column.matchValue;
    return matched ? '○' : '';
  }
  if (value == null) return '';
  return csvCell(Array.isArray(value) ? value.join(' ') : value, true);
}

// Match the record form's fallback, without adding every possible default answer to the export.
function resolveForms(reports: ReportForCsvExport[], templates: ClientTemplate[]) {
  const clients = new Set(reports.map(report => report.clients.id));
  const forms = new Map<string, CsvColumnDef[]>();
  for (const { client_id, schema } of templates) {
    if (!clients.delete(client_id)) throw new Error('Unexpected CSV template client');
    if (schema !== null) forms.set(client_id, expandTemplate(schema));
  }
  const defaults = expandTemplate(DEFAULT_TEMPLATE);
  const used = new Set<CsvColumnDef>();
  const defaultClients = new Set<string>();
  for (const report of reports) {
    const id = report.clients.id;
    if (forms.has(id)) continue;
    defaultClients.add(id);
    const data = getReportData(report) ?? {};
    for (const column of defaults) {
      if (used.has(column)) continue;
      const value = data[column.key];
      if (value !== '' && (!Array.isArray(value) || value.length > 0) && answerCell(data, column)) used.add(column);
    }
  }
  const populated = defaults.filter(column => used.has(column));
  for (const id of defaultClients) forms.set(id, populated);
  return forms;
}

// Keep first-seen column order, but resolve the answer key only in the report's own form.
function buildDynamicColumns(forms: Map<string, CsvColumnDef[]>, fixed: string[]) {
  const reserved = new Map(fixed.map(header => [header, header]));
  for (const columns of forms.values()) {
    for (const { header } of columns) {
      const safe = safeText(header);
      if (reserved.has(safe) && reserved.get(safe) !== header) throw new Error('Ambiguous CSV heading');
      reserved.set(safe, header);
    }
  }

  const headers = new Set<string>();
  const byClient = new Map<string, Map<string, CsvColumnDef>>();
  for (const [id, columns] of forms) {
    const fields = new Map<string, CsvColumnDef>();
    byClient.set(id, fields);
    for (const column of columns) {
      const base = column.header;
      let header = base;
      let suffix = 2;
      // Preserve literal labels such as "備考_2" even if they occur in a later form.
      if (fixed.includes(base) || fields.has(base)) {
        do { header = `${base}_${suffix++}`; } while (reserved.has(safeText(header)) || fields.has(header));
      }
      headers.add(header);
      fields.set(header, column);
    }
  }
  return { headers: [...headers], byClient };
}

export function buildReportsCsv(
  reports: ReportForCsvExport[],
  templates: ClientTemplate[],
): string {
  const fixedHeader = [
    '記録ID',
    'ステータス',
    '利用者ID',
    '利用者名',
    '実施ヘルパー',
    '入力者名',
    '開始日付',
    '開始時刻',
    '終了日付',
    '終了時刻',
    'サービス時間(h)',
    '移動時間(h)',
    '往復距離(km)',
    '交通費(円)',
    '承認者名',
    '承認日時',
    '作成日時',
    '更新日時',
  ];
  for (const report of reports) {
    const data = getReportData(report);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid CSV report body');
  }
  const { headers, byClient } = buildDynamicColumns(resolveForms(reports, templates), fixedHeader);
  const headerRow = [...fixedHeader, ...headers].map(header => csvCell(header));

  const rows = reports.map((report) => {
    const data = getReportData(report) || {};
    const start = new Date(report.start_at);
    const end = new Date(report.end_at);
    const formatDate = (date: Date) => (
      `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`
    );
    const formatTime = (date: Date) => (
      `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    );
    const fallbackInputter = Array.isArray(report.helper)
      ? report.helper[0]?.name
      : report.helper?.name;

    if (data._helpers != null && (!Array.isArray(data._helpers)
      || !data._helpers.every(name => typeof name === 'string' && name.trim()))) {
      throw new Error('Invalid CSV helpers');
    }
    const row = [
      report.id,
      getReportStatusLabel(report.status, report.status),
      report.clients.id,
      report.clients.name,
      getReportHelperNames(report),
      fallbackInputter || '不明',
      formatDate(start),
      formatTime(start),
      formatDate(end),
      formatTime(end),
      data.service_time || '0',
      data.travel_time || '0',
      data.round_trip_distance_km || '0',
      data.travel_cost_yen || '0',
      report.approved_by_user?.name || '',
      report.approved_at ? new Date(report.approved_at).toLocaleString() : '',
      new Date(report.created_at).toLocaleString(),
      new Date(report.updated_at).toLocaleString(),
    ].map(value => csvCell(value));

    const fields = byClient.get(report.clients.id);
    headers.forEach((header) => {
      const column = fields?.get(header);
      row.push(column ? answerCell(data, column) : '');
    });
    return row.join(',');
  });

  return '\uFEFF' + [headerRow.join(','), ...rows].join('\n');
}
