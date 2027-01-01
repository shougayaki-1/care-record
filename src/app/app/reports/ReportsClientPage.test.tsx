// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { FULL_PERMISSIONS } from '@/utils/permissions';

const state = vi.hoisted(() => ({
  from: vi.fn(), inQuery: vi.fn(), toast: vi.fn(), confirm: vi.fn(), audit: vi.fn(), gas: vi.fn(),
  zip: vi.fn(), pdf: vi.fn(), download: vi.fn(), shift: true,
  missing: '' as string, missingClient: false, failure: '' as string, templates: true, linked: true,
  calls: [] as string[], large: false, org: 'org',
  reportFetch: vi.fn<typeof fetch>(), reportChange: false, missingSelected: false,
  reportVersionId: '', waitForBody: null as Promise<void> | null,
  rosterFetch: vi.fn<typeof fetch>(), showFilters: false,
}));
const reports = ['A', 'B', 'C'].map((id) => ({
  id, start_at: '2026-10-01T00:00:00Z', end_at: '2026-10-01T01:00:00Z',
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  status: 'approved', approved_at: null, clients: { id: `client-${id}`, name: `Client ${id}`, organization_id: 'org' },
  helper: { name: 'Helper' }, report_values: { helpers: [] },
  segment_id: id, segment: { service_type: { name: `Service ${id}` } },
}));
const largeReports = Array.from({ length: 501 }, (_, index) => {
  const id = `report-${index + 1}`;
  return { ...reports[0], id, clients: { ...reports[0].clients, id: `client-${id}`, name: '同名' } };
});
const currentReports = () => state.large ? largeReports : reports;
const serverReports = () => {
  const rows = state.reportChange
    ? [{ ...currentReports()[0], id: 'equal-count-replacement' }, ...currentReports().slice(1)]
    : currentReports();
  return rows.map((report) => report.id === state.reportVersionId ? { ...report, updated_at: '2026-10-01T02:00:00Z' } : report);
};
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: state.org, effectivePermissions: FULL_PERMISSIONS }, userId: 'user', loading: false }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/reports', () => ({ auditReportExport: state.audit, softDeleteReports: vi.fn(), transitionReports: vi.fn() }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: state.gas }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient('http://127.0.0.1:54321', 'synthetic-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => new URL(String(input)).pathname === '/rest/v1/clients'
      ? state.rosterFetch(input, init) : state.reportFetch(input, init) },
  });
  return { supabase: { from: (table: string) => table === 'reports' ? db.from(table)
    : table === 'clients' ? { select: (columns: string) => columns === 'id, name'
      ? db.from('clients').select(columns) : state.from(table).select(columns) }
      : state.from(table) } };
});
vi.mock('@/hooks/useRecordQuery', async (original) => {
  const actual = await original<typeof import('@/hooks/useRecordQuery')>();
  return { useRecordQuery: (options: Parameters<typeof actual.useRecordQuery<unknown>>[0]) => {
    const isClientRoster = options.queryKey.startsWith('report-clients');
    // Exercise the real loader, query lifecycle and Supabase transport for this roster.
    const roster = actual.useRecordQuery({ ...options, organizationId: isClientRoster ? options.organizationId : undefined });
    return isClientRoster ? roster : {
      data: options.queryKey.startsWith('report-ai-count') ? 0 : { reports: currentReports().slice(0, 50), total: currentReports().length },
      loading: false, error: null, refresh: vi.fn(),
    };
  } };
});
vi.mock('@/hooks/useReportFilters', () => ({ useReportFilters: () => ({
  filterClientId: 'all', filterStatus: 'all', startDate: '', endDate: '', onlyPending: false,
  filterShiftId: state.shift ? 'shift' : null, order: 'asc', orderBy: 'start_at', ready: true, isExportView: true,
  setFilterClientId: vi.fn(), setFilterStatus: vi.fn(), setStartDate: vi.fn(), setEndDate: vi.fn(),
  setOnlyPending: vi.fn(), setOrder: vi.fn(), setOrderBy: vi.fn(), resetFilters: vi.fn(),
}) }));
vi.mock('@/utils/reportZipExport', async (original) => ({
  ...await original<typeof import('@/utils/reportZipExport')>(), downloadReportZip: state.zip,
}));
vi.mock('@react-pdf/renderer', () => ({ pdf: state.pdf }));
vi.mock('@/components/pdf/ServiceRecordDocument', () => ({ ServiceRecordDocument: () => null }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: ({ children }: { children: ReactNode }) => state.showFilters ? <>{children}</> : null }));
vi.mock('@/components/record/RecordListTable', () => ({ RecordListTable: ({ onToggle }: { onToggle: (id: string) => void }) => <button onClick={() => onToggle('B')}>select B</button> }));
import ReportsClientPage from './ReportsClientPage';

beforeEach(() => {
  vi.clearAllMocks(); state.missing = ''; state.missingClient = false; state.failure = ''; state.templates = true; state.linked = true; state.shift = true; state.calls = []; state.large = false; state.org = 'org';
  state.reportChange = false; state.missingSelected = false; state.reportVersionId = ''; state.waitForBody = null; state.reportFetch.mockReset();
  state.rosterFetch.mockReset().mockImplementation(async () => Response.json(reports.map((r) => r.clients)));
  state.showFilters = false;
  state.confirm.mockResolvedValue(true);
  state.audit.mockImplementation(async () => { state.calls.push('audit'); return { ok: true, data: undefined }; });
  state.gas.mockImplementation(async () => { state.calls.push('gas'); return { ok: true, data: { folderId: 'folder' } }; });
  state.zip.mockImplementation(async (_entries, _name, _signal, beforeDownload?: () => Promise<void>) => {
    await beforeDownload?.();
    state.calls.push('zip');
  });
  state.pdf.mockImplementation(() => { state.calls.push('pdf'); return { toBlob: async () => new Blob() }; });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(state.download);
  vi.stubGlobal('open', vi.fn());
  URL.createObjectURL = vi.fn(() => 'blob:test'); URL.revokeObjectURL = vi.fn();
  state.reportFetch.mockImplementation(async (input) => {
    const url = new URL(String(input));
    const ids = url.searchParams.get('id');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    const all = serverReports();
    const matching = ids ? all.filter(({ id }) => ids.slice(4, -1).split(',').includes(id) && !state.missingSelected) : all;
    const data = matching.slice(offset, offset + limit);
    if (state.failure === 'reports') return new Response(JSON.stringify({ code: 'TEST_ERROR' }), { status: 500 });
    return new Response(JSON.stringify(data), { headers: {
      'Content-Type': 'application/json',
      'Content-Range': `${offset}-${offset + data.length - 1}/${matching.length}`,
    } });
  });
  state.from.mockImplementation((table: string) => {
    state.calls.push(table);
    const data: Record<string, unknown>[] | { google_folder_id: string | null } =
      table === 'report_values' ? serverReports().filter((r) => r.id !== state.missing).map((r) => ({ report_id: r.id, data: { note: `Body ${r.id}`, travel_expenses: [{ staff_name: 'Staff', amount_yen: 100, method: 'car' }] } }))
      : table === 'form_templates' ? state.templates ? currentReports().map((r) => ({ client_id: r.clients.id, schema: [{ id: 'note', label: 'Note', type: 'text' }] })) : []
      : table === 'clients' ? currentReports().filter((r) => !state.missingClient || r.id !== 'B').map((r) => ({ ...r.clients, google_template_id: state.templates ? 'template' : null, google_folder_id: 'folder' }))
      : { google_folder_id: state.linked ? 'folder' : null };
    const result = { data, error: state.failure === table ? { message: 'private database failure' } : null };
    const chain = { select: () => chain,
      in: async (column: string, ids: string[]) => {
        state.inQuery(table, column, ids);
        if (table === 'report_values' && state.waitForBody) await state.waitForBody;
        return {
          ...result,
          data: Array.isArray(data) ? data.filter((row) => ids.some((id) => id === row[column])) : data,
        };
      },
      eq: () => chain,
      single: async () => result,
      maybeSingle: async () => ({ ...result, data: Array.isArray(data) ? data[0] ?? null : data }),
    };
    return chain;
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const formats = ['CSV', '交通費精算CSV', 'PDF', '検索結果の帳票を作成（Google Drive）'];
const clickExport = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const expectNoOutput = () => {
  expect(state.download).not.toHaveBeenCalled(); expect(state.zip).not.toHaveBeenCalled();
  expect(state.pdf).not.toHaveBeenCalled(); expect(state.gas).not.toHaveBeenCalled();
};

describe('report export handlers', () => {
  it('keeps all-client reports and export usable on a delayed roster network failure, then recovers the picker', async () => {
    state.showFilters = true;
    let finishRoster!: (response: Response) => void;
    state.rosterFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRoster = resolve; }));
    render(<ReportsClientPage />);
    await waitFor(() => expect(state.rosterFetch).toHaveBeenCalledOnce());
    const rosterUrl = new URL(String(state.rosterFetch.mock.calls[0][0]));
    expect(rosterUrl.searchParams.get('organization_id')).toBe('eq.org');
    expect(rosterUrl.searchParams.get('deleted_at')).toBe('is.null');
    expect(screen.getByText('検索結果: 3 件')).toBeTruthy();
    expect(screen.getByText('利用者一覧を読み込み中')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: '利用者' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'CSV' }).disabled).toBe(false);

    await act(async () => finishRoster(Response.json({ code: 'UPSTREAM_TIMEOUT', message: 'private roster network detail (invalid JWT)' }, { status: 502 })));
    expect(screen.getByText('検索結果: 3 件')).toBeTruthy();
    expect(screen.queryByText(/private roster network detail/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
    expect(screen.getByLabelText('開始日')).toBeTruthy();
    clickExport('CSV');
    await waitFor(() => expect(state.download).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole('button', { name: '利用者一覧を再試行' }));
    await waitFor(() => expect(state.rosterFetch).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '利用者' }).getAttribute('aria-disabled')).toBeNull());
    expect(screen.queryByRole('button', { name: '利用者一覧を再試行' })).toBeNull();
  });

  it.each([
    { status: 401, code: 'PGRST303', session: true },
    { status: 400, code: 'PGRST301', session: true },
    { status: 400, code: 'PGRST302', session: true },
    { status: 403, code: '42501', session: false },
    { status: 403, code: 'FORBIDDEN', session: false },
  ])('closes the list and aborts a pending export on a delayed real roster $status/$code', async ({ status, code, session }) => {
    state.showFilters = true;
    let finishRoster!: (response: Response) => void;
    state.rosterFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRoster = resolve; }));
    let finishExport!: () => void;
    const respond = state.reportFetch.getMockImplementation()!;
    state.reportFetch.mockImplementationOnce((input, init) => new Promise<Response>((resolve, reject) => {
      finishExport = () => { void respond(input, init).then(resolve, reject); };
    }));
    render(<ReportsClientPage />);
    await waitFor(() => expect(state.rosterFetch).toHaveBeenCalledOnce());
    clickExport('CSV');
    await waitFor(() => expect(state.reportFetch).toHaveBeenCalledOnce());
    const signal = state.reportFetch.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    await act(async () => finishRoster(Response.json({ code, message: 'private backend details' }, { status })));
    expect(screen.getByRole('alert').textContent).toContain(session ? '再度ログインしてください' : '利用者の一覧を取得する権限がありません');
    expect(screen.queryByText('private backend details')).toBeNull();
    expect(screen.queryByText('検索結果: 3 件')).toBeNull();
    expect(screen.queryByLabelText('開始日')).toBeNull();
    expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: '利用者一覧を再試行' })).toBeNull();
    expect(!!screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBe(session);
    expect(signal?.aborted).toBe(true);
    await act(async () => finishExport());
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.audit).not.toHaveBeenCalled();
    expectNoOutput();
  });

  it('keeps a confirmed same-scope roster denial through a failed retry until the roster succeeds', async () => {
    state.rosterFetch.mockResolvedValueOnce(Response.json({ code: '42501', message: 'private details' }, { status: 403 }));
    let finishRetry!: (response: Response) => void;
    state.rosterFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finishRetry = resolve; }));
    render(<ReportsClientPage />);
    await screen.findByText('利用者の一覧を取得する権限がありません');
    fireEvent.focus(window);
    await waitFor(() => expect(state.rosterFetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
    await act(async () => finishRetry(Response.json({ message: 'private retry error' }, { status: 502 })));
    expect(screen.getByText('利用者の一覧を取得する権限がありません')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
    fireEvent.focus(window);
    await screen.findByRole('button', { name: 'CSV' });
    expect(state.rosterFetch).toHaveBeenCalledTimes(3);
  });

  it('does not carry a confirmed roster denial into a new workspace', async () => {
    state.rosterFetch.mockResolvedValueOnce(Response.json({ code: '42501', message: 'private details' }, { status: 403 }));
    let finishNewRoster!: (response: Response) => void;
    state.rosterFetch.mockImplementationOnce(() => new Promise<Response>((resolve) => { finishNewRoster = resolve; }));
    const view = render(<ReportsClientPage />);
    await screen.findByText('利用者の一覧を取得する権限がありません');
    state.org = 'other-org';
    view.rerender(<ReportsClientPage />);
    await screen.findByRole('button', { name: 'CSV' });
    await waitFor(() => expect(state.rosterFetch).toHaveBeenCalledTimes(2));
    expect(new URL(String(state.rosterFetch.mock.calls[1][0])).searchParams.get('organization_id')).toBe('eq.other-org');
    expect(screen.queryByText('利用者の一覧を取得する権限がありません')).toBeNull();
    await act(async () => finishNewRoster(Response.json([])));
  });

  it.each(formats.flatMap((format) => ['A', 'B', 'C'].map((missing) => [format, missing])))('%s stops the entire export when %s has no body', async (format, missing) => {
    state.missing = missing; render(<ReportsClientPage />); clickExport(format);
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput();
  });

  it.each(['CSV', 'PDF', '検索結果の帳票を作成（Google Drive）'])('%s stops on template fetch failure', async (format) => {
    state.failure = 'form_templates'; render(<ReportsClientPage />); clickExport(format);
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput(); expect(JSON.stringify(state.toast.mock.calls)).not.toContain('private');
  });

  it.each(['clients', 'organizations'])('GAS stops before any external call on %s failure', async (table) => {
    state.failure = table; render(<ReportsClientPage />); clickExport('検索結果の帳票を作成（Google Drive）');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput();
  });

  it('rejects incomplete client results instead of silently skipping a selected client', async () => {
    state.missingClient = true; render(<ReportsClientPage />); clickExport('検索結果の帳票を作成（Google Drive）');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput();
  });

  it.each(formats)('%s stops on body fetch failure and can retry', async (format) => {
    state.failure = 'report_values'; render(<ReportsClientPage />); clickExport(format);
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput(); state.failure = ''; clickExport(format);
    await waitFor(() => expect(state.download.mock.calls.length + state.zip.mock.calls.length + state.gas.mock.calls.length).toBeGreaterThan(0));
  });

  it.each(['A', 'B', 'C'])('combined PDF also stops when %s has no body', async (missing) => {
    state.shift = false; state.missing = missing; render(<ReportsClientPage />); clickExport('PDF');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput();
  });

  it.each(formats)('%s stops when the pre-export audit fails', async (format) => {
    state.audit.mockResolvedValue({ ok: false, error: { code: 'INTERNAL_ERROR', message: '出力に失敗しました' } });
    render(<ReportsClientPage />); clickExport(format);
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput();
  });

  it('pairs each ZIP record with its body without passing filenames', async () => {
    render(<ReportsClientPage />); clickExport('PDF');
    await waitFor(() => expect(state.zip).toHaveBeenCalledOnce());
    const entries = state.zip.mock.calls[0][0];
    expect(entries).toHaveLength(3);
    entries.forEach((entry: { data: { id: string; data: { note: string } } }, i: number) => {
      const id = reports[i].id;
      expect(entry.data.id).toBe(id); expect(entry.data.data.note).toBe(`Body ${id}`);
      expect(entry).not.toHaveProperty('fileName');
    });
    expect(state.calls.indexOf('audit')).toBeLessThan(state.calls.indexOf('zip'));
  });

  it('preserves selection after failure and refetches the body on retry', async () => {
    state.missing = 'B'; render(<ReportsClientPage />); fireEvent.click(screen.getByText('select B')); clickExport('PDF');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    expectNoOutput(); expect(screen.getByText('1 件選択中')).toBeTruthy();
    expect(state.inQuery.mock.calls).toEqual([['report_values', 'report_id', ['B']]]);
    state.missing = ''; clickExport('PDF');
    await waitFor(() => expect(state.zip).toHaveBeenCalledOnce());
    expect(state.zip.mock.calls[0][0]).toHaveLength(1);
    expect(state.zip.mock.calls[0][0][0].data).toMatchObject({ id: 'B', data: { note: 'Body B' } });
    expect(state.from.mock.calls.filter(([table]) => table === 'report_values')).toHaveLength(2);
    expect(state.inQuery.mock.calls).toEqual([
      ['report_values', 'report_id', ['B']],
      ['report_values', 'report_id', ['B']],
      ['form_templates', 'client_id', ['client-B']],
    ]);
  });

  it.each(['CSV', 'PDF'])('%s permits a successfully fetched but unset form template', async (format) => {
    state.templates = false; state.shift = false; render(<ReportsClientPage />); clickExport(format);
    await waitFor(() => expect(state.download).toHaveBeenCalledOnce());
    expect(state.toast).not.toHaveBeenCalled();
    if (format === 'PDF') expect(state.pdf.mock.calls[0][0].props.reports).toHaveLength(3);
  });

  it('keeps the existing GAS skip behavior for unset Google templates', async () => {
    state.templates = false; render(<ReportsClientPage />); clickExport('検索結果の帳票を作成（Google Drive）');
    await waitFor(() => expect(state.toast).toHaveBeenCalled());
    expect(state.gas).not.toHaveBeenCalled();
  });

  it('keeps the existing warning for a successfully fetched unlinked organization', async () => {
    state.linked = false; render(<ReportsClientPage />); clickExport('検索結果の帳票を作成（Google Drive）');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('連携が設定されていません'), 'warning'));
    expectNoOutput();
  });

  it('shows the progress status throughout GAS generation and clears it on completion', async () => {
    let finishFirst!: () => void;
    const first = new Promise<void>((resolve) => { finishFirst = resolve; });
    state.gas.mockImplementationOnce(async () => {
      await first;
      return { ok: true, data: { folderId: 'folder' } };
    });
    render(<ReportsClientPage />);
    clickExport('検索結果の帳票を作成（Google Drive）');
    try {
      const progress = await screen.findByRole('progressbar', { name: '帳票作成の進捗' });
      await waitFor(() => expect(state.gas).toHaveBeenCalled());
      expect(progress.getAttribute('aria-valuenow')).toBe('0');
      expect(screen.getByText('帳票作成中...')).toBeTruthy();
      expect(screen.getByText('0 / 3')).toBeTruthy();
    } finally {
      await act(async () => finishFirst());
    }
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('作成が完了')));
    expect(screen.queryByRole('progressbar', { name: '帳票作成の進捗' })).toBeNull();
  });

  it('prepares all bodies and audits before GAS folder or PDF calls', async () => {
    render(<ReportsClientPage />); clickExport('検索結果の帳票を作成（Google Drive）');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('作成が完了')));
    expect(state.calls.indexOf('report_values')).toBeLessThan(state.calls.indexOf('gas'));
    expect(state.calls.indexOf('audit')).toBeLessThan(state.calls.indexOf('gas'));
    const pdfCalls = state.gas.mock.calls.map(([payload]) => payload).filter((payload) => payload.action === 'create_pdf');
    expect(pdfCalls.map((payload) => [payload.reportId, payload.data.Note])).toEqual([['A', 'Body A'], ['B', 'Body B'], ['C', 'Body C']]);
  });
});


describe('exports with the independently paged list', () => {
  it.each(['CSV', 'PDF'] as const)('includes all 501 records in unselected %s, including the 501st same-name and same-time record', async (format) => {
    state.large = true; state.shift = false;
    render(<ReportsClientPage />);
    expect(screen.getByText('検索結果: 501 件')).toBeTruthy();
    clickExport(format);
    await waitFor(() => expect(state.download).toHaveBeenCalledOnce());
    expect(state.audit).toHaveBeenCalledWith('org', largeReports.map(({ id }) => id), format === 'PDF' ? 'pdf' : 'csv');
    expect(state.reportFetch).toHaveBeenCalledTimes(3);
    for (const [input] of state.reportFetch.mock.calls) {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/rest/v1/reports');
      expect(url.searchParams.get('clients.organization_id')).toBe('eq.org');
      expect(url.searchParams.get('limit')).toBe('1000');
    }
    const valueBatches = state.inQuery.mock.calls.filter(([table]) => table === 'report_values');
    expect(valueBatches.flatMap(([, , ids]) => ids)).toEqual(largeReports.map(({ id }) => id));
    if (format === 'PDF') expect(state.pdf.mock.calls[0][0].props.reports.map(({ id }: { id: string }) => id)).toEqual(largeReports.map(({ id }) => id));
    else {
      const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
      const result = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(blob);
      });
      expect(result).toContain('Body report-501');
      expect(result.trimEnd().split(/\r?\n/)).toHaveLength(502);
    }
  });

  it('does not audit or output a subset if the metadata statement fails', async () => {
    state.large = true; state.shift = false; state.failure = 'reports';
    render(<ReportsClientPage />);
    clickExport('CSV');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith('出力対象を読み込めませんでした。再試行してください。', 'error'));
    expect(state.audit).not.toHaveBeenCalled();
    expectNoOutput();
  });
});


describe('export manifest and scope races', () => {
  it('uses the fresh small manifest when the displayed row was already stale at invocation', async () => {
    state.shift = false;
    render(<ReportsClientPage />);
    expect(screen.getByText('検索結果: 3 件')).toBeTruthy();
    state.reportChange = true;
    clickExport('CSV');
    await waitFor(() => expect(state.download).toHaveBeenCalledOnce());
    expect(state.audit).toHaveBeenCalledWith('org', ['equal-count-replacement', 'B', 'C'], 'csv');
  });

  it('pins fresh small results instead of the stale 3-row list and aborts equal-total changes during confirmation', async () => {
    state.shift = false;
    let answer!: (value: boolean) => void;
    state.confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<ReportsClientPage />);
    clickExport('CSV');
    await waitFor(() => expect(state.confirm).toHaveBeenCalledOnce());
    expect(state.reportFetch).toHaveBeenCalledOnce();
    expect(new URL(String(state.reportFetch.mock.calls[0][0])).searchParams.get('limit')).toBe('1000');
    state.reportChange = true;
    await act(async () => answer(true));
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('再検索'), 'error');
    expect(state.audit).not.toHaveBeenCalled();
    expectNoOutput();
  });

  it('does not use a completed old-organization manifest after switching scope during the fetch', async () => {
    const respond = state.reportFetch.getMockImplementation()!;
    let answer!: () => void;
    state.reportFetch.mockImplementationOnce((input, init) => new Promise<Response>((resolve, reject) => {
      answer = () => { void respond(input, init).then(resolve, reject); };
    }));
    const view = render(<ReportsClientPage />);
    clickExport('CSV');
    await waitFor(() => expect(state.reportFetch).toHaveBeenCalledOnce());
    const signal = state.reportFetch.mock.calls[0][1]?.signal;
    state.org = 'other-org';
    view.rerender(<ReportsClientPage />);
    expect(signal?.aborted).toBe(true);
    await act(async () => answer());
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.audit).not.toHaveBeenCalled();
    expectNoOutput();
  });

  it('does not audit output for a selected row missing after confirmation', async () => {
    let answer!: (value: boolean) => void;
    state.confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<ReportsClientPage />);
    fireEvent.click(screen.getByText('select B'));
    clickExport('CSV');
    await waitFor(() => expect(state.confirm).toHaveBeenCalledOnce());
    state.missingSelected = true;
    await act(async () => answer(true));
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('再検索'), 'error');
    expect(state.audit).not.toHaveBeenCalled();
    expectNoOutput();
  });

  it.each([
    ['CSV', false], ['PDF', true], ['交通費精算CSV', false], ['検索結果の帳票を作成（Google Drive）', false],
  ] as const)('suppresses all %s output when a report changes during a deferred body fetch (selected=%s)', async (format, selectOne) => {
    state.shift = false;
    let releaseBody!: () => void;
    state.waitForBody = new Promise<void>((resolve) => { releaseBody = resolve; });
    render(<ReportsClientPage />);
    if (selectOne) fireEvent.click(screen.getByText('select B'));
    clickExport(format);
    await waitFor(() => expect(state.inQuery).toHaveBeenCalledWith('report_values', 'report_id', selectOne ? ['B'] : ['A', 'B', 'C']));
    state.reportVersionId = selectOne ? 'B' : 'A';
    await act(async () => releaseBody());
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('再検索'), 'error');
    expect(state.download).not.toHaveBeenCalled();
    expect(state.zip).not.toHaveBeenCalled();
    expect(state.gas).not.toHaveBeenCalled();
  });

  it('does not download a PDF whose render finishes after an organization change', async () => {
    state.shift = false;
    let finishPdf!: (blob: Blob) => void;
    state.pdf.mockImplementationOnce(() => ({ toBlob: () => new Promise<Blob>((resolve) => { finishPdf = resolve; }) }));
    const view = render(<ReportsClientPage />);
    clickExport('PDF');
    await waitFor(() => expect(state.pdf).toHaveBeenCalledOnce());
    state.org = 'other-org';
    view.rerender(<ReportsClientPage />);
    await act(async () => finishPdf(new Blob()));
    expect(state.download).not.toHaveBeenCalled();
  });
});
