// @vitest-environment jsdom
import { createRecordMenuGuard, RecordMenuGuardContext } from "@/context/RecordMenuGuard";
import RecordMenuLink from "@/components/layout/RecordMenuLink";
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  confirm: vi.fn(),
  showToast: vi.fn(),
  save: vi.fn(),
  loadDraft: vi.fn(),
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
  loadReportAutosave: state.loadDraft,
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
  state.loadDraft.mockReset().mockResolvedValue({ ok: true, data: null });
  state.save.mockResolvedValue({
    ok: true,
    data: { success: true, reportId: 'report-fixture', revisionId: 'v1', version: 1, replayed: false },
  });
});
afterEach(cleanup);

async function openRecord() {
  render(<RecordPage />);
  const start = await screen.findByLabelText('開始日時', { exact: true }) as HTMLInputElement;
  const end = screen.getByLabelText('終了日時', { exact: true }) as HTMLInputElement;
  const note = screen.getByLabelText('支援メモ') as HTMLInputElement;
  return { start, end, note };
}

it.each(['2026-10-02T22:59', '2026-10-02T23:00'])('blocks end %s before confirmation, then sends a corrected overnight record once', async invalidEnd => {
  const { start, end, note } = await openRecord();
  fireEvent.change(start, { target: { value: '2026-10-02T23:00' } });
  fireEvent.change(end, { target: { value: invalidEnd } });
  fireEvent.change(note, { target: { value: '保持する入力' } });
  fireEvent.change(screen.getByLabelText('サービス提供'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: '送信' }));

  expect(await screen.findByText('終了日時は開始日時より後にしてください')).toBeTruthy();
  expect(end.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(end);
  expect(note.value).toBe('保持する入力');
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();

  fireEvent.change(end, { target: { value: '2026-10-03T01:00' } });
  expect(screen.queryByText('終了日時は開始日時より後にしてください')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '送信' }));
  await waitFor(() => expect(state.router.push).toHaveBeenCalledWith('/app/record'));
  expect(state.confirm).toHaveBeenCalledOnce();
  expect(state.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    status: 'pending',
    startAt: new Date('2026-10-02T23:00').toISOString(),
    endAt: new Date('2026-10-03T01:00').toISOString(),
    values: expect.objectContaining({ note: '保持する入力' }),
  }));
});

it('locates a blank start date while preserving the draft exception for other fields', async () => {
  const { start, end, note } = await openRecord();
  fireEvent.change(start, { target: { value: '' } });
  fireEvent.change(end, { target: { value: '2026-10-02T10:00' } });
  fireEvent.change(note, { target: { value: '下書きメモ' } });
  fireEvent.click(screen.getByRole('button', { name: '下書き' }));
  expect(await screen.findByText('開始日時を正しく入力してください')).toBeTruthy();
  expect(document.activeElement).toBe(start);
  expect(state.save).not.toHaveBeenCalled();

  fireEvent.change(start, { target: { value: '2026-10-02T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: '下書き' }));
  await waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save).toHaveBeenLastCalledWith(expect.objectContaining({
    status: 'draft', values: expect.objectContaining({ note: '下書きメモ', service_time: '' }),
  }));
  expect(state.confirm).not.toHaveBeenCalled();
});

it('returns to the unmodified inputs after a time validation failure in close-and-save', async () => {
  const { end, note } = await openRecord();
  fireEvent.change(end, { target: { value: '' } });
  fireEvent.change(note, { target: { value: '閉じる前の入力' } });
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '下書き保存' }));
  expect(await screen.findByText('終了日時を正しく入力してください')).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(note.value).toBe('閉じる前の入力');
  expect(state.save).not.toHaveBeenCalled();
  expect(state.router.back).not.toHaveBeenCalled();
});

it('restores intentionally cleared timestamps without filling them from the form defaults', async () => {
  state.loadDraft.mockResolvedValue({ ok: true, data: { client_id: 'client-fixture', report_id: null, payload: {
    startDateTime: '', endDateTime: '', serviceTime: '1', answers: { note: '自動保存から復元' },
  }, autosave_revision: 7 } });
  const { start, end, note } = await openRecord();
  await waitFor(() => expect(note.value).toBe('自動保存から復元'));
  expect(start.value).toBe('');
  expect(end.value).toBe('');
  expect(state.save).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '送信' }));
  expect(await screen.findByText('開始日時を正しく入力してください')).toBeTruthy();
  expect(screen.getByText('終了日時を正しく入力してください')).toBeTruthy();
  expect(document.activeElement).toBe(start);
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();
});

it('retains defaults for missing timestamps in older autosaves', async () => {
  state.loadDraft.mockResolvedValue({ ok: true, data: { client_id: 'client-fixture', report_id: null, payload: {
    answers: { note: '日時キーのない旧下書き' },
  }, autosave_revision: 2 } });
  const { start, end, note } = await openRecord();
  await waitFor(() => expect(note.value).toBe('日時キーのない旧下書き'));
  expect(start.value).not.toBe('');
  expect(end.value).not.toBe('');
  expect(Date.parse(end.value)).toBeGreaterThan(Date.parse(start.value));
  expect(state.save).not.toHaveBeenCalled();
});

it('continues to restore concrete timestamps from a saved draft', async () => {
  state.loadDraft.mockResolvedValue({ ok: true, data: { client_id: 'client-fixture', report_id: null, payload: {
    answers: { note: '日時を含む旧下書き' },
    startDateTime: '2026-10-03T09:00', endDateTime: '2026-10-03T10:00',
  }, autosave_revision: 4 } });
  const { start, end, note } = await openRecord();
  await waitFor(() => expect(note.value).toBe('日時を含む旧下書き'));
  expect(start.value).toBe('2026-10-03T09:00');
  expect(end.value).toBe('2026-10-03T10:00');
  expect(state.save).not.toHaveBeenCalled();
});

it('keeps a visible warning for an unverified draft without losing the new input or adding a save step', async () => {
  state.loadDraft.mockResolvedValue({ ok: true, data: {
    client_id: 'other-client', report_id: null, payload: { answers: { note: '別の利用者の合成下書き' } }, autosave_revision: 1,
  } });
  const { note } = await openRecord();
  const warning = await screen.findByText(/自動保存を停止しました/);
  expect(note.value).not.toContain('別の利用者');
  fireEvent.change(note, { target: { value: '現在の入力' } });
  expect(warning.isConnected).toBe(true);
  expect(screen.queryByText(/自動保存されています|次の入力時に再試行/)).toBeNull();
  expect(note.value).toBe('現在の入力');
  expect(state.loadDraft).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
  expect(state.confirm).not.toHaveBeenCalled();
});

it('lets a worker return to the input from a menu exit without saving or losing the edited values', async () => {
  const guard = createRecordMenuGuard();
  render(<RecordMenuGuardContext.Provider value={guard}>
    <RecordMenuLink href="/app/history">自分の履歴</RecordMenuLink>
    <RecordPage />
  </RecordMenuGuardContext.Provider>);
  const note = await screen.findByLabelText('支援メモ') as HTMLInputElement;
  fireEvent.change(note, { target: { value: '合成入力を保持' } });
  const status = screen.getByText('最新の入力内容はまだ保存されていません。').closest('[role="status"]');
  expect(status).toBeTruthy();
  const link = screen.getByRole('link', { name: '自分の履歴' });
  expect(fireEvent.click(link)).toBe(false);
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '入力に戻る' }));
  await waitFor(() => expect(document.activeElement).toBe(status));
  expect(note.value).toBe('合成入力を保持');
  expect(state.save).not.toHaveBeenCalled();
  expect(state.router.push).not.toHaveBeenCalled();
  expect(state.router.back).not.toHaveBeenCalled();
});
