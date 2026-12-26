// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULL_PERMISSIONS } from '@/utils/permissions';

const state = vi.hoisted(() => ({
  from: vi.fn(), toast: vi.fn(), confirm: vi.fn(), audit: vi.fn(), gas: vi.fn(),
  zip: vi.fn(), pdf: vi.fn(), download: vi.fn(), shift: true,
  missing: '' as string, missingClient: false, failure: '' as string, templates: true, unset: '', linked: true,
  calls: [] as string[], templateBatches: [] as string[][],
}));
const reports = ['A', 'B', 'C'].map((id) => ({
  id, start_at: '2026-10-01T00:00:00Z', end_at: '2026-10-01T01:00:00Z',
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  status: 'approved', approved_at: null, clients: { id: `client-${id}`, name: `Client ${id}`, organization_id: 'org' },
  helper: { name: 'Helper' }, report_values: { helpers: [] },
  segment_id: id, segment: { service_type: { name: `Service ${id}` } },
}));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: 'org', effectivePermissions: FULL_PERMISSIONS }, userId: 'user', loading: false }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/reports', () => ({ auditReportExport: state.audit, softDeleteReports: vi.fn(), transitionReports: vi.fn() }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: state.gas }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: state.from } }));
vi.mock('@/utils/reportZipExport', async (original) => ({
  ...await original<typeof import('@/utils/reportZipExport')>(), downloadReportZip: state.zip,
}));
vi.mock('@react-pdf/renderer', () => ({ pdf: state.pdf }));
vi.mock('@/components/pdf/ServiceRecordDocument', () => ({ ServiceRecordDocument: () => null }));
import { useReportExport } from './useReportExport';
import type { Report } from '@/utils/reportExportData';

beforeEach(() => {
  vi.clearAllMocks(); state.missing = ''; state.missingClient = false; state.failure = ''; state.templates = true; state.unset = ''; state.linked = true; state.shift = true; state.calls = []; state.templateBatches = [];
  state.confirm.mockImplementation(async () => { state.calls.push('confirm'); return true; });
  state.audit.mockImplementation(async () => { state.calls.push('audit'); return { ok: true, data: undefined }; });
  state.gas.mockImplementation(async () => { state.calls.push('gas'); return { ok: true, data: { status: 'success', folderId: 'folder' } }; });
  state.zip.mockImplementation(async () => { state.calls.push('zip'); });
  state.pdf.mockImplementation(() => { state.calls.push('pdf'); return { toBlob: async () => new Blob() }; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { state.calls.push('download'); state.download(); });
  vi.stubGlobal('open', vi.fn());
  URL.createObjectURL = vi.fn(() => 'blob:test'); URL.revokeObjectURL = vi.fn();
  state.from.mockImplementation((table: string) => {
    state.calls.push(table);
    const data = table === 'report_values' ? reports.filter((r) => r.id !== state.missing).map((r) => ({ report_id: r.id, data: { note: `Body ${r.id}`, travel_expenses: [{ staff_name: 'Staff', amount_yen: 100, method: 'car' }] } }))
      : table === 'form_templates' ? state.templates ? reports.map((r) => ({ client_id: r.clients.id, schema: [{ id: 'note', label: 'Note', type: 'text' }] })) : []
      : table === 'clients' ? reports.filter((r) => !state.missingClient || r.id !== 'B').map((r) => ({ ...r.clients, google_template_id: state.templates && r.id !== state.unset ? 'template' : null, google_folder_id: 'folder' }))
      : { google_folder_id: state.linked ? 'folder' : null };
    const result = { data, error: state.failure === table ? { message: 'private database failure' } : null };
    const chain = { select: () => chain,
      in: async (column: string, ids: string[]) => {
        if (table === 'clients') {
          expect(column).toBe('id');
          return { ...result, data: Array.isArray(data) ? data.filter((row) => 'id' in row && ids.includes(row.id)) : data };
        }
        if (table !== 'form_templates') return result;
        expect(column).toBe('client_id');
        state.templateBatches.push(ids);
        return { ...result, data: Array.isArray(data) ? data.filter((row) => 'client_id' in row && ids.includes(row.client_id)) : data };
      }, eq: () => chain,
      single: async () => result,
      maybeSingle: async () => ({ ...result, data: Array.isArray(data) ? data[0] ?? null : data }),
    };
    return chain;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });


const modes = [
  ['CSV', 'handleExportCSV', ['confirm', 'audit', 'form_templates', 'report_values', 'download']],
  ['travel', 'handleExportTravelCosts', ['report_values', 'audit', 'download']],
  ['ZIP', 'handleBulkDownloadPDF', ['confirm', 'audit', 'report_values', 'form_templates', 'zip']],
  ['GAS', 'handleCreateGasPdf', ['clients', 'form_templates', 'organizations', 'confirm', 'report_values', 'audit', 'gas']],
] as const;
const mount = (selected: readonly string[] = []) => renderHook(
  ({ selected }) => useReportExport({ organizationId: 'org', reports: reports as Report[], selected, filterShiftId: 'shift' }),
  { initialProps: { selected } },
);

describe('export controller', () => {
  it.each(modes)('%s preserves confirmation, acquisition, audit and output order', async (_name, handler, expected) => {
    const { result } = mount();
    await act(() => result.current[handler]());
    const positions = expected.map((call) => state.calls.indexOf(call));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(state.audit).toHaveBeenCalledWith('org', ['A', 'B', 'C'], handler === 'handleExportCSV' || handler === 'handleExportTravelCosts' ? 'csv' : 'pdf');
    expect(result.current.exporting).toBe(false);
    expect(result.current.gasProgress).toBeNull();
  });

  it('combined PDF keeps audit and body acquisition before rendering and download', async () => {
    const { result } = renderHook(() => useReportExport({ organizationId: 'org', reports: reports as Report[], selected: ['B'], filterShiftId: null }));
    await act(() => result.current.handleBulkDownloadPDF());
    expect(state.calls).toEqual(['confirm', 'audit', 'report_values', 'form_templates', 'pdf', 'download']);
    expect(state.pdf.mock.calls[0][0].props.reports[0].id).toBe('B');
  });

  it.each([false, true])('keeps PDF data and order with repeated and unconfigured clients (ZIP=%s)', async (zip) => {
    const targets = [
      reports[0], { ...reports[2], clients: reports[0].clients },
      { ...reports[1], clients: { ...reports[1].clients, id: 'client-unconfigured' } },
    ] as Report[];
    const { result } = renderHook(() => useReportExport({ organizationId: 'org', reports: targets,
      selected: ['B', 'C', 'A'], filterShiftId: zip ? 'shift' : null }));
    await act(() => result.current.handleBulkDownloadPDF());
    expect(state.audit).toHaveBeenCalledWith('org', ['A', 'C', 'B'], 'pdf');
    expect(state.templateBatches).toEqual([['client-A', 'client-unconfigured']]);
    const output = zip ? state.zip.mock.calls[0][0].map((entry: { data: unknown }) => entry.data)
      : state.pdf.mock.calls[0][0].props.reports;
    expect(output).toEqual(['A', 'C', 'B'].map((id) => expect.objectContaining({ id,
      clientName: id === 'B' ? 'Client B' : 'Client A', template: id === 'B' ? [] : [{ id: 'note', label: 'Note', type: 'text' }],
      data: expect.objectContaining({ note: `Body ${id}` }),
    })));
    if (zip) {
      expect(state.zip.mock.calls[0][0].map((entry: { fileName: string }) => entry.fileName)).toEqual([
        expect.stringContaining('Client A_Service A_'), expect.stringContaining('Client A_Service C_'), expect.stringContaining('Client B_Service B_'),
      ]);
    } else expect(state.download).toHaveBeenCalledOnce();
  });

  it('does not hand off partial PDF/ZIP output when template retrieval fails', async () => {
    state.failure = 'form_templates';
    const { result } = mount(['B']);
    await act(() => result.current.handleBulkDownloadPDF());
    expect(state.toast).toHaveBeenCalledWith('PDF作成中にエラーが発生しました', 'error');
    expect(state.zip).not.toHaveBeenCalled();
    expect(state.download).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(false);
  });

  it.each(modes)('%s fixes the target before awaiting and blocks other formats until completion', async (_name, handler) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (handler === 'handleExportTravelCosts') state.audit.mockImplementation(async () => { await gate; return { ok: true, data: undefined }; });
    else state.confirm.mockImplementation(async () => { await gate; return true; });
    const { result, rerender } = mount(['B']);
    let running!: Promise<void>;
    act(() => { running = result.current[handler](); });
    await waitFor(() => expect(result.current.exporting).toBe(true));
    rerender({ selected: ['C'] });
    await act(async () => {
      await result.current.handleExportCSV();
      await result.current.handleExportTravelCosts();
      await result.current.handleBulkDownloadPDF();
      await result.current.handleCreateGasPdf();
    });
    expect(state.gas).not.toHaveBeenCalled(); expect(state.pdf).not.toHaveBeenCalled(); expect(state.zip).not.toHaveBeenCalled(); expect(state.download).not.toHaveBeenCalled();
    await act(async () => { release(); await running; });
    expect(state.audit).toHaveBeenCalledTimes(1);
    expect(state.audit.mock.calls[0][1]).toEqual(['B']);
    expect(result.current.exporting).toBe(false);
    if (handler === 'handleBulkDownloadPDF') expect(state.zip.mock.calls[0][0][0].data.id).toBe('B');
    if (handler === 'handleCreateGasPdf') expect(state.gas.mock.calls.filter(([p]) => p.action === 'create_pdf').map(([p]) => p.reportId)).toEqual(['B']);
  });

  it.each(['handleExportCSV', 'handleBulkDownloadPDF', 'handleCreateGasPdf'] as const)('%s releases the lock after cancellation', async (handler) => {
    state.confirm.mockResolvedValue(false);
    const { result } = mount(['B']);
    await act(() => result.current[handler]());
    expect(state.audit).not.toHaveBeenCalled(); expect(state.download).not.toHaveBeenCalled();
    expect(result.current.exporting).toBe(false); expect(result.current.gasProgress).toBeNull();
    state.confirm.mockResolvedValue(true);
    await act(() => result.current.handleExportCSV());
    expect(state.download).toHaveBeenCalledOnce();
  });

  it.each(modes)('%s retains selection and releases the lock on audit failure for retry', async (_name, handler) => {
    state.audit.mockResolvedValue({ ok: false, error: { code: 'INTERNAL_ERROR', message: '出力に失敗しました' } });
    const { result } = mount(['B']);
    await act(() => result.current[handler]());
    expect(result.current.exporting).toBe(false); expect(result.current.gasProgress).toBeNull();
    expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(state.download).not.toHaveBeenCalled(); expect(state.gas).not.toHaveBeenCalled();
    state.audit.mockResolvedValue({ ok: true, data: undefined });
    await act(() => result.current[handler]());
    expect(state.audit.mock.calls.map((call) => call[1])).toEqual([['B'], ['B']]);
  });
});

describe('Drive export results', () => {
  const folderUrl = 'https://drive.google.com/drive/folders/folder';
  const folder = { ok: true, data: { status: 'success', folderId: 'folder', folderUrl } };

  it('stops before confirmation, audit and export if no templates are configured', async () => {
    state.templates = false;
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('3件すべて未作成'), 'warning');
    expect(state.calls).toEqual(['clients']);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('confirms only configured work, audits the selection and reports skipped records', async () => {
    state.unset = 'B';
    state.gas.mockResolvedValue(folder);
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.confirm).toHaveBeenCalledTimes(1);
    expect(state.confirm.mock.calls[0][0].message).toMatch(/2件の帳票.*\n.*未設定の1件/);
    expect(state.audit).toHaveBeenCalledWith('org', ['A', 'B', 'C'], 'pdf');
    expect(state.gas.mock.calls.filter(([p]) => p.action === 'create_pdf').map(([p]) => p.reportId)).toEqual(['A', 'C']);
    expect(state.toast).toHaveBeenCalledWith(expect.stringMatching(/作成済み2件.*未作成1件/), 'warning');
    expect(window.open).toHaveBeenCalledWith(folderUrl, '_blank', 'noopener,noreferrer');
  });

  it.each([undefined, 'https://drive.google.com/drive/folders/other', 'https://invalid.example/'])('counts confirmed PDFs without promising to open an unavailable destination %s', async url => {
    state.gas.mockImplementation(async p => p.action === 'create_pdf'
      ? { ok: true, data: { status: 'success' } }
      : { ok: true, data: { ...folder.data, folderUrl: p.clientId === 'client-C' ? url : folderUrl } });
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.toast).toHaveBeenCalledWith('作成が完了しました。Googleドライブに3件保存しました。');
    expect(window.open).not.toHaveBeenCalled();
  });

  it.each(['manage_client_folder', 'create_sub_folder'])('stops on missing %s ID', async action => {
    state.gas.mockImplementation(async p => p.action === action ? { ok: true, data: { status: 'success' } } : folder);
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.gas.mock.calls.some(([p]) => p.action === 'create_pdf')).toBe(false);
    expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('counts all remaining reports as uncreated on a folder failure between PDFs', async () => {
    state.gas.mockImplementation(async p => p.clientId === 'client-B'
      ? { ok: false, error: { code: 'FORBIDDEN', message: 'private' } } : folder);
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.toast).toHaveBeenCalledWith(expect.stringMatching(/作成済み1件、未作成2件、結果不明0件/), 'error');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('keeps the confirmed result if opening the folder is blocked', async () => {
    state.gas.mockResolvedValue(folder);
    vi.mocked(window.open).mockImplementation(() => { throw new Error('blocked'); });
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('3件保存'));
  });

  it.each([{ ok: true, data: {} }, { ...folder, error: {} }, { ok: 'true', data: { status: 'success' } }, null])('separates confirmed, unsubmitted and uncertain PDFs on interrupted creation %j', async reply => {
    state.gas.mockImplementation(async p => {
      if (p.reportId !== 'B') return folder;
      if (!reply) throw new Error('private');
      return reply;
    });
    const { result } = mount();
    await act(() => result.current.handleCreateGasPdf());
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.toast).toHaveBeenCalledWith(expect.stringMatching(/作成済み1件、未作成1件、結果不明1件/), 'error');
    expect(state.gas.mock.calls.some(([p]) => p.clientId === 'client-C')).toBe(false);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('suppresses completion after the operation stops during a PDF request', async () => {
    const controller = new AbortController();
    state.gas.mockImplementation(async p => {
      if (p.reportId === 'A') controller.abort();
      return folder;
    });
    const { result } = renderHook(() => useReportExport({
      organizationId: 'org', reports: reports as Report[], selected: [], filterShiftId: 'shift',
      getOperationSignal: () => controller.signal,
    }));
    await act(() => result.current.handleCreateGasPdf());
    expect(state.gas).toHaveBeenCalledTimes(3);
    expect(state.toast).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(result.current.gasProgress).toBeNull();
    expect(result.current.exporting).toBe(false);
  });
});
