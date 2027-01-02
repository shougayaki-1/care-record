// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';

const state = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  confirm: vi.fn(),
  showToast: vi.fn(),
  save: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-fixture' }),
  useRouter: () => state.router,
  useSearchParams: () => new URLSearchParams('draftKey=fixture-draft'),
}));
vi.mock('@/context/WorkspaceContext', async () => {
  const { FULL_PERMISSIONS } = await import('@/utils/permissions');
  const currentOrg = { id: 'org-fixture', role: 'owner', effectivePermissions: FULL_PERMISSIONS };
  return { useWorkspace: () => ({ currentOrg, loading: false, userId: 'user-fixture' }) };
});
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/reports', () => ({
  auditReportView: vi.fn().mockResolvedValue({ ok: true }),
  discardReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: { success: true } }),
  getReportImages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getReportImageUploadReviewCount: vi.fn(),
  reconcileReportImageUpload: vi.fn(),
  loadReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: null }),
  saveReportAutosave: vi.fn(),
  saveReport: state.save,
  softDeleteReports: vi.fn(),
  transitionReports: vi.fn(),
  uploadReportImage: vi.fn(),
}));
vi.mock('@/app/actions/reportShifts', () => ({
  getLinkedShifts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getShiftSuggestions: vi.fn().mockResolvedValue({ ok: true, data: [] }),
}));
vi.mock('@/context/FeatureFlagsContext', () => ({ useFeatureFlags: () => ({ aiImportEnabled: true, reportImageRecoveryEnabled: false }) }));
vi.mock('@/components/record/McpRemandReason', () => ({ McpRemandReason: () => null }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const data: Record<string, unknown> = {
        clients: { id: 'client-fixture', name: '合成利用者' },
        form_templates: { schema: [{ id: 'note', label: '支援メモ', type: 'text' }] },
        staffs: [{ id: 'staff-fixture', name: '合成職員', user_id: 'user-fixture' }],
        assignments: [{ staff_id: 'staff-fixture', default_travel_cost_yen: 0 }],
        service_types: [],
        staff_roles: [],
      };
      const response = Promise.resolve({ data: data[table] ?? null, error: null });
      const query = {
        select: () => query, eq: () => query, is: () => query, order: () => query,
        single: () => response, maybeSingle: () => response, then: response.then.bind(response),
      };
      return query;
    },
  },
}));

import RecordPage from './page';

beforeEach(() => {
  vi.clearAllMocks();
  state.confirm.mockResolvedValue(true);
  state.save.mockResolvedValue({
    ok: true,
    data: { success: true, reportId: 'report-fixture', revisionId: 'v1', version: 1, replayed: false },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('lets a worker return from stalled AI reading and save the untouched manual draft', async () => {
  let deliverLate!: (value: Response) => void;
  const pendingResponse = new Promise<Response>((resolve) => { deliverLate = resolve; });
  const fetchReading = vi.fn().mockReturnValue(pendingResponse);
  vi.stubGlobal('fetch', fetchReading);
  render(<ThemeProvider theme={theme}><RecordPage /></ThemeProvider>);
  const note = await screen.findByLabelText('支援メモ') as HTMLInputElement;
  fireEvent.change(note, { target: { value: '手入力を保持するメモ' } });
  const draft = screen.getByRole('button', { name: '下書き' });
  fireEvent.click(screen.getByRole('button', { name: 'AIで読み取り（上書き）' }));
  const dialog = await screen.findByRole('dialog', { name: 'AIで記録を読み取る' });
  fireEvent.change(within(dialog).getByLabelText('記録ファイル'), {
    target: { files: [new File(['synthetic'], 'fixture.pdf', { type: 'application/pdf' })] },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'AIで読み取る' }));
  const confirm = await screen.findByRole('dialog', { name: '確認' });
  fireEvent.click(within(confirm).getByRole('button', { name: '続ける' }));
  await waitFor(() => expect(fetchReading).toHaveBeenCalledOnce());
  await waitFor(() => expect(confirm.isConnected).toBe(false));
  expect(draft).toHaveProperty('disabled', true);
  const cancel = within(dialog).getByRole('button', { name: 'キャンセル' });
  expect(cancel).toHaveProperty('disabled', false);
  fireEvent.click(cancel);

  expect(fetchReading.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'AIで記録を読み取る' })).toBeNull());
  expect(note.value).toBe('手入力を保持するメモ');
  expect(draft).toHaveProperty('disabled', false);
  fireEvent.click(draft);
  await waitFor(() => expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    status: 'draft',
    values: expect.objectContaining({ note: '手入力を保持するメモ' }),
  })));

  // Simulate an intermediary that still supplies the cancelled operation's result.
  const record = {
    type: 'record', index: 0, fileIndex: 0,
    result: {
      meta: { date: '2026-10-02', start_at: '09:00', end_at: '10:00', client_name: '合成利用者', helper_names: [], client_id_candidate: null, helper_id_candidates: [] },
      values: { note: '無視する読取結果' }, confidence: 'high', warnings: [],
    },
  };
  await act(async () => {
    deliverLate(new Response(`event: record\ndata: ${JSON.stringify(record)}\n\nevent: done\ndata: {"type":"done","total":1}\n\n`));
  });
  expect(note.value).toBe('手入力を保持するメモ');
  expect(state.save).toHaveBeenCalledOnce();
  expect(state.showToast).not.toHaveBeenCalledWith(expect.stringContaining('読み取り結果を入力'), expect.anything());
  expect(state.showToast).not.toHaveBeenCalledWith(expect.stringContaining('読み取りに失敗'), expect.anything());
});
