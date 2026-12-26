import { beforeEach, describe, expect, it, vi } from 'vitest';
const db = vi.hoisted(() => ({ in: vi.fn(), select: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: db.select }) } }));
import { loadExportTemplates, loadPdfTemplates, loadReportValues, snapshotExportReports, type Report } from './reportExportData';
const reports: Report[] = Array.from({ length: 51 }, (_, index) => ({
  id: String(index), start_at: '', end_at: '', created_at: '', updated_at: '', approved_at: null,
  status: 'approved', segment_id: null, clients: { id: `client-${index}`, name: `Client ${index}`, organization_id: 'org' },
  helper: { name: 'Helper' }, report_values: null,
}));
beforeEach(() => { db.in.mockReset(); db.select.mockReset().mockReturnValue({ in: db.in }); });

describe('export data acquisition', () => {
  it('joins reversed responses across 50-row batches by report ID', async () => {
    db.in.mockImplementation(async (_column: string, ids: string[]) => ({
      data: [...ids].reverse().map((id) => ({ report_id: id, data: { note: `Body ${id}` } })), error: null,
    }));
    const result = await loadReportValues(reports);
    expect(db.in.mock.calls.map((call) => call[1].length)).toEqual([50, 1]);
    expect(result.map((report) => [report.id, report.clients.id, report.report_values])).toEqual(
      reports.map((report) => [report.id, report.clients.id, { data: { note: `Body ${report.id}` } }]),
    );
  });

  it.each(['missing', 'null', 'error'])('rejects the entire export when the last batch is %s', async (failure) => {
    db.in.mockImplementation(async (_column: string, ids: string[]) => ({
      data: ids[0] === '50' && failure === 'missing' ? [] : ids.map((id) => ({ report_id: id, data: id === '50' && failure === 'null' ? null : {} })),
      error: ids[0] === '50' && failure === 'error' ? new Error('database error') : null,
    }));
    await expect(loadReportValues(reports)).rejects.toThrow();
  });

  it('copies selected records and nested naming metadata without changing list state', () => {
    const list = structuredClone(reports);
    const selected = ['1'];
    const snapshot = snapshotExportReports(list, selected);
    selected[0] = '2'; list[1].clients.name = 'Changed';
    expect(snapshot.map((report) => [report.id, report.clients.name])).toEqual([['1', 'Client 1']]);
    expect(snapshotExportReports(reports, [])).toEqual(reports);
    expect(snapshotExportReports(reports, ['unavailable'])).toEqual([]);
  });
});

it('distinguishes missing CSV templates from an incomplete batch without changing non-CSV reads', async () => {
  db.in.mockResolvedValueOnce({ data: [], error: null, count: 0 })
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce({ data: [{ client_id: 'a' }], error: null, count: 1 })
    .mockResolvedValueOnce({ data: null, error: null });
  await expect(loadExportTemplates(['a'], undefined, 'csv')).resolves.toEqual([]);
  await expect(loadExportTemplates(['a'], undefined, 'csv')).rejects.toThrow('Invalid CSV template response');
  await expect(loadExportTemplates(['a'], undefined, 'csv')).rejects.toThrow('Invalid CSV template response');
  await expect(loadExportTemplates(['a'])).resolves.toEqual([]);
});

it.each([null, 2])('holds incomplete CSV results when the exact count is %s', async count => {
  db.in.mockResolvedValueOnce({ data: [{ client_id: 'a', schema: null }], count, error: null })
    .mockResolvedValueOnce({ data: [{ report_id: '0', data: {} }], count, error: null });
  await expect(loadExportTemplates(['a'], undefined, 'csv')).rejects.toThrow('Invalid CSV template response');
  await expect(loadReportValues([reports[0]], undefined, 'csv')).rejects.toThrow('Invalid CSV report response');
  expect(db.select.mock.calls).toEqual([['client_id, schema', { count: 'exact' }], ['report_id, data', { count: 'exact' }]]);
});

describe('PDF template acquisition', () => {
  const template = [{ id: 'custom', label: 'Custom', type: 'text', required: false }];

  it('reads each distinct client at most once, in bounded batches, and indexes reversed results by ID', async () => {
    const ids = reports.map((report) => report.clients.id);
    db.in.mockImplementation(async (_column: string, batch: string[]) => ({
      data: [...batch].reverse().filter((id) => id !== 'client-2').map((id) => ({
        client_id: id, schema: id === 'client-1' ? null : template.map((item) => ({ ...item, label: id })),
      })), error: null,
    }));
    const loaded = await loadPdfTemplates([ids[0], ...ids, ids[50], ids[0]]);
    expect(db.in.mock.calls).toEqual([['client_id', ids.slice(0, 50)], ['client_id', [ids[50]]]]);
    expect(loaded.get('client-0')).toEqual([{ ...template[0], label: 'client-0' }]);
    expect(loaded.get('client-1')).toEqual([]);
    expect(loaded.get('client-2')).toBeUndefined();
    expect(loaded.get('client-50')).toEqual([{ ...template[0], label: 'client-50' }]);
  });

  it('does not start a template query without target clients', async () => {
    expect(await loadPdfTemplates([])).toEqual(new Map());
    expect(db.in).not.toHaveBeenCalled();
  });

  it('keeps the prior single-row contract for a duplicate template', async () => {
    db.in.mockResolvedValue({ data: [{ client_id: 'client-0', schema: null }, { client_id: 'client-0', schema: template }], error: null });
    await expect(loadPdfTemplates(['client-0'])).rejects.toThrow('Multiple PDF templates');
  });

  it('rejects a template outside the requested client batch', async () => {
    db.in.mockResolvedValue({ data: [{ client_id: 'other-client', schema: template }], error: null });
    await expect(loadPdfTemplates(['client-0'])).rejects.toThrow('Unexpected PDF template client');
  });

  it('rejects the complete load rather than returning earlier batches on a later error', async () => {
    const ids = reports.map((report) => report.clients.id);
    const error = new Error('template service unavailable');
    db.in.mockResolvedValueOnce({ data: [{ client_id: ids[0], schema: template }], error: null })
      .mockResolvedValueOnce({ data: null, error });
    await expect(loadPdfTemplates(ids)).rejects.toBe(error);
    expect(db.in).toHaveBeenCalledTimes(2);
  });
});
