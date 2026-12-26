// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  search: 'shiftId=shift&draftKey=unassigned',
  existingB: false,
  writeDraft: vi.fn(),
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  confirm: vi.fn(),
  showToast: vi.fn(),
  save: vi.fn(),
  loadDraft: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-fixture' }),
  useRouter: () => state.router,
  useSearchParams: () => new URLSearchParams(state.search),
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
  saveReportAutosave: state.writeDraft,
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
        shifts: {
          client_id: 'client-fixture', start_at: '2026-10-22T10:00:00Z', end_at: '2026-10-22T12:00:00Z',
          shift_segments: [
            { id: 'a', start_at: '2026-10-22T10:00:00Z', end_at: '2026-10-22T11:00:00Z' },
            { id: 'b', start_at: '2026-10-22T11:00:00Z', end_at: '2026-10-22T12:00:00Z' },
          ],
        },
        clients: { id: 'client-fixture', name: '合成利用者' },
        form_templates: { schema: [{ id: 'note', label: '支援メモ', type: 'text' }] },
        staffs: [{ id: 'staff-fixture', name: '合成職員', user_id: 'user-fixture' }],
        assignments: [{ staff_id: 'staff-fixture', default_travel_cost_yen: 0 }],
        service_types: [],
        staff_roles: [],
      };
      const filters: Record<string, string> = {};
      if (state.existingB && table === 'report_values') data.report_values = { data: { note: '既存Bの本文' } };
      const response = Promise.resolve({ data: data[table] ?? null, error: null });
      const query = {
        select: () => query, eq: (key: string, value: string) => { filters[key] = value; return query; }, is: () => query, order: () => query,
        single: () => response,
        maybeSingle: async () => {
          if (state.existingB && table === 'reports') {
            if (filters.segment_id === 'b') return { data: { id: 'report-b' }, error: null };
            if (filters.id === 'report-b') return { data: {
              id: 'report-b', client_id: 'client-fixture', segment_id: 'b', shift_id: 'shift', status: 'draft',
              start_at: '2026-10-22T11:00:00Z', end_at: '2026-10-22T12:00:00Z', current_version: 1,
            }, error: null };
          }
          return response;
        },
        then: response.then.bind(response),
      };
      return query;
    },
  },
}));

import RecordPage from './page';

afterEach(() => {
  cleanup();
  state.existingB = false;
  vi.useRealTimers();
  vi.clearAllMocks();
});

function installSyntheticDraftStore() {
  const drafts = new Map<string, unknown>();
  state.loadDraft.mockImplementation(async (_org, key) => ({ ok: true, data: drafts.get(key) ?? null }));
  state.writeDraft.mockImplementation(async input => {
    drafts.set(input.draftKey, {
      client_id: input.clientId, report_id: input.reportId,
      autosave_revision: input.autosaveRevision, payload: structuredClone(input.payload),
    });
    return { ok: true, data: { saved: true, stale: false, savedAt: null } };
  });
}

it('keeps unassigned inputs disabled and protects edits when switching segments', async () => {
  state.search = 'shiftId=shift&draftKey=unassigned';
  installSyntheticDraftStore();
  const { rerender } = render(<RecordPage />);
  const segment = (n: number) => screen.getByRole('button', { name: new RegExp(`^区間 ${n} `) });
  const note = () => screen.getByLabelText('支援メモ') as HTMLInputElement;
  const follow = async (index: number) => {
    const navigate = index === 0 ? state.router.replace : state.router.push;
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(index || 1));
    const url = new URL(navigate.mock.calls.at(-1)![0], 'https://synthetic.invalid');
    state.search = url.search;
    rerender(<RecordPage />);
    await waitFor(() => expect(note().disabled).toBe(false));
    return url.searchParams.get('draftKey');
  };

  await screen.findByLabelText('支援メモ');
  expect(note().disabled).toBe(true);
  expect((screen.getByLabelText('開始日時') as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '送信' }) as HTMLButtonElement).disabled).toBe(true);
  expect(state.loadDraft).not.toHaveBeenCalled();
  fireEvent.click(segment(1));
  const a = await follow(0);
  expect(a).toBeTruthy();
  expect(a).not.toBe('unassigned');
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.loadDraft).toHaveBeenCalledExactlyOnceWith('org-fixture', a);
  fireEvent.change(note(), { target: { value: '区間1の入力' } });
  fireEvent.click(segment(1));
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.router.replace).toHaveBeenCalledTimes(1);

  expect(state.writeDraft).not.toHaveBeenCalled();
  fireEvent.click(segment(2));
  const b = await follow(1);
  expect(b).not.toBe(a);
  expect(note().value).toBe('');
  expect(state.loadDraft).toHaveBeenLastCalledWith('org-fixture', b);
  expect(state.writeDraft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    draftKey: a, payload: expect.objectContaining({ answers: { note: '区間1の入力' }, shiftTarget: 'shift:segment:a' }),
  }));

  vi.useFakeTimers();
  fireEvent.change(note(), { target: { value: '区間2の入力' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
  vi.useRealTimers();
  expect(state.writeDraft).toHaveBeenCalledTimes(2);
  expect(state.writeDraft).toHaveBeenLastCalledWith(expect.objectContaining({
    draftKey: b, payload: expect.objectContaining({ answers: { note: '区間2の入力' }, shiftTarget: 'shift:segment:b' }),
  }));
  fireEvent.click(segment(1));
  expect(await follow(2)).toBe(a);
  await waitFor(() => expect(note().value).toBe('区間1の入力'));
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.writeDraft).toHaveBeenCalledTimes(2);
  expect(state.save).not.toHaveBeenCalled();
});

it('leaves the edited segment active after a lost acknowledgement without automatic resend', async () => {
  state.search = 'shiftId=shift&segmentId=a&draftKey=original';
  state.loadDraft.mockResolvedValue({ ok: true, data: null });
  state.writeDraft.mockRejectedValue(new Error('synthetic timeout'));
  render(<RecordPage />);
  const note = await screen.findByLabelText('支援メモ') as HTMLInputElement;
  const other = screen.getByRole('button', { name: /^区間 2 / });
  vi.useFakeTimers();
  fireEvent.change(note, { target: { value: '残す入力' } });
  await act(async () => { fireEvent.click(other); });
  expect(screen.getByText(/区間を切り替えられませんでした/).textContent).toContain('「下書き」で保存');
  expect(note.disabled).toBe(false);
  expect(note.value).toBe('残す入力');
  await act(async () => { await vi.advanceTimersByTimeAsync(6500); });
  expect(state.writeDraft).toHaveBeenCalledOnce();
  expect(state.router.replace).not.toHaveBeenCalled();
  expect(state.router.push).not.toHaveBeenCalled();
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();
});

it('keeps the edited A URL behind the canonical existing B and re-reads A on Back', async () => {
  state.search = 'shiftId=shift&segmentId=a&draftKey=original';
  state.existingB = true;
  installSyntheticDraftStore();
  const history = [state.search];
  const search = (url: string) => new URL(url, 'https://synthetic.invalid').search;
  state.router.push.mockImplementationOnce((url: string) => { history.push(search(url)); });
  state.router.replace.mockImplementationOnce((url: string) => { history[history.length - 1] = search(url); });
  const { rerender } = render(<RecordPage />);
  const note = () => screen.getByLabelText('支援メモ') as HTMLInputElement;
  await waitFor(() => expect(state.loadDraft).toHaveBeenCalledExactlyOnceWith('org-fixture', 'original'));
  fireEvent.change(note(), { target: { value: '戻って再開する入力' } });
  fireEvent.click(screen.getByRole('button', { name: /^区間 2 / }));
  await waitFor(() => expect(state.router.push).toHaveBeenCalledOnce());
  expect(state.writeDraft).toHaveBeenCalledOnce();
  expect(history).toHaveLength(2);
  expect(history[1]).not.toContain('original');
  state.search = history[1];
  rerender(<RecordPage />);
  await waitFor(() => expect(state.router.replace).toHaveBeenCalledOnce());
  expect(new URLSearchParams(history[1]).get('reportId')).toBe('report-b');
  expect(history[1]).not.toContain('original');
  state.search = history[1];
  rerender(<RecordPage />);
  await waitFor(() => expect(note().value).toBe('既存Bの本文'));
  expect(screen.queryByRole('button', { name: /^区間 1 / })).toBeNull();
  expect(state.confirm).not.toHaveBeenCalled();
  history.pop();
  state.search = history[0];
  rerender(<RecordPage />);
  await waitFor(() => expect(note().value).toBe('戻って再開する入力'));
  expect(state.router.push).toHaveBeenCalledOnce();
  expect(state.router.replace).toHaveBeenCalledOnce();
  expect(state.loadDraft).toHaveBeenLastCalledWith('org-fixture', 'original');
  expect(state.loadDraft.mock.calls.filter(([, key]) => key === 'original')).toHaveLength(2);
  expect(screen.getByRole('button', { name: /^区間 1 / }).getAttribute('aria-pressed')).toBe('true');
  expect(state.save).not.toHaveBeenCalled();
});
