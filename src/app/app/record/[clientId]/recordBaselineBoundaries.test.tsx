// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  confirm: vi.fn(),
  toast: vi.fn(),
  save: vi.fn(),
  suggestShifts: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ clientId: 'client-fixture' }),
  useRouter: () => fixture.router,
  useSearchParams: () => new URLSearchParams('draftKey=baseline-draft&reportId=record-fixture'),
}));
vi.mock('@/context/WorkspaceContext', async () => {
  const { FULL_PERMISSIONS } = await import('@/utils/permissions');
  const workspace = { id: 'org-fixture', role: 'owner', effectivePermissions: FULL_PERMISSIONS };
  return { useWorkspace: () => ({ currentOrg: workspace, loading: false, userId: 'user-fixture' }) };
});
vi.mock('@/context/FeatureFlagsContext', () => ({
  useFeatureFlags: () => ({ aiImportEnabled: false, reportImageRecoveryEnabled: false }),
}));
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
  getShiftSuggestions: fixture.suggestShifts,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      const rows: Record<string, unknown> = {
        clients: { id: 'client-fixture', name: '合成利用者' },
        form_templates: { schema: [{ id: 'note', label: '支援メモ', type: 'text', required: true }] },
        staffs: [{ id: 'staff-fixture', name: '合成担当者', user_id: 'user-fixture' }],
        service_types: [], staff_roles: [], assignments: [],
        reports: {
          id: 'record-fixture', status: 'draft', current_version: 2,
          start_at: '2026-12-14T00:00:00.000Z', end_at: '2026-12-14T01:00:00.000Z',
        },
        report_values: { data: {
          note: '訪問メモ', service_time: '1', travel_time: '0.5',
          travel_expenses: [{ staff_id: 'staff-fixture', method: 'none', amount_yen: 0 }],
        } },
        report_actual_staffs: [{ staff_id: 'staff-fixture', staff_role_id: null, staff: { name: '合成担当者' } }],
        ai_import_provenance: null,
      };
      if (!(table in rows)) throw new Error(`Unexpected data source in the unit fixture: ${table}`);
      const response = Promise.resolve({ data: rows[table], error: null });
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
  fixture.confirm.mockResolvedValue(true);
  fixture.save.mockResolvedValue({
    ok: true, data: { reportId: 'record-fixture', revisionId: 'fixture-revision', version: 3, replayed: false },
  });
  // The actual optional suggestion request is invoked but never completes.
  fixture.suggestShifts.mockImplementation(() => new Promise<never>(() => {}));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('No network allowed in this fixture'); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openExistingForm() {
  render(<RecordPage />);
  const start = await screen.findByLabelText('開始日時', { exact: true }) as HTMLInputElement;
  const end = screen.getByLabelText('終了日時', { exact: true }) as HTMLInputElement;
  const service = screen.getByLabelText('サービス提供') as HTMLInputElement;
  await waitFor(() => expect(fixture.suggestShifts).toHaveBeenCalledExactlyOnceWith('org-fixture', 'record-fixture'));
  expect(start.value).toBe('2026-12-14T09:00');
  expect(end.value).toBe('2026-12-14T10:00');
  expect(service.value).toBe('1');
  expect(screen.getByLabelText('移動')).toHaveProperty('value', '0.5');
  expect(screen.queryByLabelText(/直行|直帰|支給枠|請求/)).toBeNull();
  return { end, service };
}

describe.each([
  { name: 'route-neutral, zero reimbursement', endTime: '2026-12-14T10:00', endUtc: '2026-12-14T01:00:00.000Z', hours: '1' },
  { name: 'X01 provision duration only (no quota input)', endTime: '2026-12-14T10:30', endUtc: '2026-12-14T01:30:00.000Z', hours: '1.5' },
])('$name', ({ endTime, endUtc, hours }) => {
  it.each([
    { button: '下書き', status: 'draft', feedback: '下書きを保存しました', confirms: 0 },
    { button: '送信', status: 'pending', feedback: '記録を送信しました', confirms: 1 },
  ])('passes the original form data to $status while optional shift suggestions are pending', async ({ button, status, feedback, confirms }) => {
    const { end, service } = await openExistingForm();
    fireEvent.change(end, { target: { value: endTime } });
    fireEvent.change(service, { target: { value: hours } });
    fireEvent.click(screen.getByRole('button', { name: button }));

    await waitFor(() => expect(fixture.toast).toHaveBeenCalledWith(feedback, 'success'));
    expect(fixture.confirm).toHaveBeenCalledTimes(confirms);
    expect(fixture.save).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'org-fixture', reportId: 'record-fixture', clientId: 'client-fixture',
      startAt: '2026-12-14T00:00:00.000Z', endAt: endUtc, status,
      shiftId: null, segmentId: null, actualServiceTypeId: null,
      actualStaffs: [{ staff_id: 'staff-fixture', staff_role_id: null }],
      values: {
        note: '訪問メモ', _helpers: ['合成担当者'], service_time: hours, travel_time: '0.5',
        travel_expenses: [{ staff_id: 'staff-fixture', staff_name: '合成担当者', method: 'none', amount_yen: 0 }], travel_cost_yen: 0,
      },
      expectedVersion: 2, idempotencyKey: expect.any(String),
    });
    if (status === 'pending') expect(fixture.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
    else expect(fixture.router.push).not.toHaveBeenCalled();
  });
});
