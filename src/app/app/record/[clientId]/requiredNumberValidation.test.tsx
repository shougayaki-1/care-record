// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import RecordPage from './page';

const fixture = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  search: new URLSearchParams('draftKey=report-draft&reportId=record-fixture'),
  confirm: vi.fn(),
  toast: vi.fn(),
  save: vi.fn(),
  count: 0 as number | undefined,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-fixture' }),
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.search,
}));
vi.mock('@/context/WorkspaceContext', async () => {
  const { FULL_PERMISSIONS } = await import('@/utils/permissions');
  const workspace = { id: 'org-fixture', effectivePermissions: FULL_PERMISSIONS };
  return { useWorkspace: () => ({ currentOrg: workspace, loading: false, userId: 'user-fixture' }) };
});
vi.mock('@/context/FeatureFlagsContext', () => ({ useFeatureFlags: () => ({ aiImportEnabled: false, reportImageRecoveryEnabled: false }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => fixture.confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: fixture.toast }) }));
vi.mock('@/components/record/McpRemandReason', () => ({ McpRemandReason: () => null }));
vi.mock('@/app/actions/reports', () => ({
  auditReportView: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  getReportImages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  loadReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: null }),
  saveReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: { revision: 1 } }),
  discardReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  saveReport: fixture.save,
}));
vi.mock('@/app/actions/reportShifts', () => ({
  getLinkedShifts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getShiftSuggestions: vi.fn().mockResolvedValue({ ok: true, data: [] }),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const responseByTable: Record<string, unknown> = {
        clients: { id: 'client-fixture', name: '合成利用者' },
        form_templates: { schema: [
          { id: 'urine_disposal', label: '排尿：尿破棄 (ml)', type: 'number', required: true },
          { id: 'note', label: '支援メモ', type: 'text', required: true },
        ] },
        staffs: [{ id: 'staff-fixture', name: '合成担当者', user_id: 'user-fixture' }],
        service_types: [], staff_roles: [], assignments: [],
        reports: { id: 'record-fixture', status: 'draft', current_version: 2, start_at: '2026-12-20T01:00:00.000Z', end_at: '2026-12-20T02:00:00.000Z' },
        report_values: { data: {
          ...(fixture.count === undefined ? {} : { urine_disposal: fixture.count }),
          note: '当初記録', service_time: '1', travel_time: '0',
          travel_expenses: [{ staff_id: 'staff-fixture', method: 'none', amount_yen: 0 }],
        } },
        report_actual_staffs: [{ staff_id: 'staff-fixture', staff_role_id: null, staff: { name: '合成担当者' } }],
      };
      const response = Promise.resolve({ data: responseByTable[table] ?? null, error: null });
      const query = {
        select: () => query, eq: () => query, is: () => query, order: () => query,
        single: () => response, maybeSingle: () => response, then: response.then.bind(response),
      };
      return query;
    },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  fixture.count = 0;
  fixture.confirm.mockResolvedValue(true);
  fixture.save.mockResolvedValue({ ok: true, data: { reportId: 'record-fixture', revisionId: 'revision', version: 3, replayed: false } });
});
afterEach(cleanup);

async function editNote() {
  render(<RecordPage />);
  const note = await screen.findByLabelText(/支援メモ/);
  fireEvent.change(note, { target: { value: '手入力した追記' } });
  return await screen.findByRole('spinbutton', { name: /尿破棄/ }) as HTMLInputElement;
}

it('submits a previously saved numeric zero without re-entering it', async () => {
  const numberInput = await editNote();
  expect(numberInput.value).toBe('0');
  fireEvent.click(screen.getByRole('button', { name: '送信' }));
  expect(numberInput.getAttribute('aria-invalid')).toBe('false');
  await waitFor(() => expect(fixture.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    reportId: 'record-fixture', expectedVersion: 2, status: 'pending',
    values: expect.objectContaining({ urine_disposal: 0, note: '手入力した追記' }),
  })));
  expect(fixture.confirm).toHaveBeenCalledOnce();
});

it('keeps an empty required numeric field blocked before confirmation and focuses it', async () => {
  fixture.count = undefined;
  const numberInput = await editNote();
  expect(numberInput.value).toBe('');
  fireEvent.click(screen.getByRole('button', { name: '送信' }));

  expect(await screen.findByText('必須項目です')).toBeTruthy();
  expect(numberInput.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(numberInput);
  expect(fixture.confirm).not.toHaveBeenCalled();
  expect(fixture.save).not.toHaveBeenCalled();
});

it('still blocks a different required field when the saved numeric zero is valid', async () => {
  const numberInput = await editNote();
  const note = screen.getByLabelText(/支援メモ/);
  fireEvent.change(note, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '送信' }));

  const error = await screen.findByText('必須項目です');
  expect(note.getAttribute('aria-describedby')).toBe(error.id);
  expect(numberInput.getAttribute('aria-invalid')).toBe('false');
  expect(fixture.confirm).not.toHaveBeenCalled();
  expect(fixture.save).not.toHaveBeenCalled();
});
