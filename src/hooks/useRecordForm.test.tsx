// @vitest-environment jsdom

import type { ReactNode } from 'react';
import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
import { RecordMenuGuardContext, createRecordMenuGuard } from '@/context/RecordMenuGuard';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

const testState = vi.hoisted(() => ({
  base: null as Deferred<{ data: { id: string; name: string }; error: null }> | null,
  valuesError: null as { message: string } | null,
  tableResults: new Map<string, Promise<{ data: unknown; error: { message: string } | null }>>(),
  existingShiftReportId: null as string | null,
  lookupExistingShiftReport: vi.fn(),
  clientId: 'client-1',
  search: 'reportId=report-a&draftKey=test-draft',
  reports: new Map<string, Deferred<{ data: Record<string, unknown> | null; error: null }>>(),
  requestedReports: [] as string[],
  requestedShifts: [] as string[],
  requestedClients: [] as string[],
  router: { replace: vi.fn(), push: vi.fn(), back: vi.fn() },
  calendarFeed: vi.fn(),
  reviewList: vi.fn(),
  prefillPermission: false,
  calendarApproval: false,
  reviewDeletePermission: false,
  realWorkspace: false,
  authEvent: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
  workspace: { currentOrg: { id: 'organization-1', role: 'owner', effectivePermissions: {} }, loading: false, userId: 'user-1' },
  showToast: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/app/record/client-1',
  useParams: () => ({ clientId: testState.clientId }),
  useRouter: () => testState.router,
  useSearchParams: () => new URLSearchParams(testState.search),
}));

vi.mock('@/context/WorkspaceContext', async (original) => {
  const actual = await original<typeof import('@/context/WorkspaceContext')>();
  return {...actual, useWorkspace: () => testState.realWorkspace ? actual.useWorkspace() : testState.workspace};
});
vi.mock('@/app/actions/recordFeed', () => ({ getMyRecordFeed: testState.calendarFeed }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: vi.fn() }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/utils/reportListData', async (original) => ({
  ...await original<typeof import('@/utils/reportListData')>(),
  loadReportPage: testState.reviewList, loadReportAiCount: async () => 0,
}));
vi.mock('@/app/actions/user', () => ({setLastOrganization:vi.fn()}));

vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: testState.showToast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => testState.confirm }));
vi.mock('@/utils/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/permissions')>()),
  checkRecordPermission: (_: unknown, operation: string) => (testState.prefillPermission && ['create','edit'].includes(operation)) || (testState.calendarApproval && operation === 'approve') || (testState.reviewDeletePermission && operation === 'delete'),
}));
vi.mock('@/app/actions/reports', () => ({
  auditReportExport: vi.fn(),
  auditReportView: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
  discardReportAutosave: vi.fn(),
  getReportImages: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getReportImageUploadReviewCount: vi.fn(),
  reconcileReportImageUpload: vi.fn(),
  loadReportAutosave: vi.fn().mockResolvedValue({ ok: true, data: null }),
  saveReportAutosave: vi.fn(),
  saveReport: vi.fn(),
  softDeleteReports: vi.fn(),
  transitionReports: vi.fn(),
  uploadReportImage: vi.fn(),
}));
vi.mock('@/app/actions/mcpReportTransition', () => ({ getMcpReportRemandReason: vi.fn() }));
vi.mock('@/app/actions/reportShifts', () => ({
  addShiftLink: vi.fn(),
  removeShiftLink: vi.fn(),
  getLinkedShifts: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  getShiftSuggestions: vi.fn().mockResolvedValue({ ok: true, data: [] }),
}));

vi.mock('@/lib/supabase', () => {
  const responseFor = (table: string, filters: Record<string, unknown>) => {
    if (table === 'shifts') testState.requestedShifts.push(String(filters.id));
    if (table === 'clients') testState.requestedClients.push(String(filters.id));
    const override = testState.tableResults.get(table);
    if (override) return override;
    if (table === 'organization_members') return Promise.resolve({data:[{role:'owner',organizations:{id:'organization-1',name:'Synthetic org'},organization_member_roles:[]}],error:null});
    if (table === 'profiles') return Promise.resolve({data:null,error:null});
    if (table === 'reports') {
      if (!filters.id) return testState.lookupExistingShiftReport();
      const reportId = String(filters.id);
      testState.requestedReports.push(reportId);
      return testState.reports.get(reportId)?.promise;
    }
    if (table === 'report_values') return Promise.resolve({ data: { data: { note: String(filters.report_id) } }, error: testState.valuesError });
    if (table === 'report_actual_staffs') return Promise.resolve({ data: [], error: null });
    if (table === 'clients' && testState.base) return testState.base.promise;
    if (table === 'clients') return Promise.resolve({ data: filters.id ? { id: 'client-1', name: 'Client' } : [{ id: 'client-1', name: 'Client' }], error: null });
    if (table === 'form_templates') return Promise.resolve({ data: null, error: null });
    if (table === 'staffs') return Promise.resolve({ data: [], error: null });
    if (table === 'assignments') return Promise.resolve({ data: [], error: null });
    if (table === 'organizations') return Promise.resolve({ data: { travel_cost_rate_yen_per_km: 20 }, error: null });
    if (table === 'service_types' || table === 'staff_roles') return Promise.resolve({ data: [], error: null });
    return Promise.resolve({ data: null, error: null });
  };

  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (key: string, value: unknown) => {
        filters[key] = value;
        return query;
      },
      is: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: () => responseFor(table, filters),
      single: () => responseFor(table, filters),
    };
    query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => responseFor(table, filters)?.then(resolve, reject);
    return query;
  };

  return { supabase: { from, auth: {
    onAuthStateChange: (callback: typeof testState.authEvent) => {testState.authEvent=callback;return {data:{subscription:{unsubscribe:vi.fn()}}};},
  } } };
});

import { rememberPersonalShift, clearPersonalShift } from '@/features/shifts/personalShiftReturn';
import { workSourceHref } from '@/features/attendance/work/sourceLocation';
import { useRecordForm } from './useRecordForm';
import { makeRecordPrefill } from '../../supabase/functions/_shared/record-prefill-candidate';
import { WorkspaceProvider } from '@/context/WorkspaceContext';
import { rememberStatisticsRecordReturn, takeStatisticsRecordReturn } from '@/utils/statisticsRecordReturn';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import ReportsClientPage from '@/app/app/reports/ReportsClientPage';
import HistoryPage from '@/app/app/history/page';
import RecordDetailPage from '@/app/app/record/[clientId]/page';
import { addShiftLink, getLinkedShifts, getShiftSuggestions, removeShiftLink } from '@/app/actions/reportShifts';
import { auditReportView, getReportImages, getReportImageUploadReviewCount, reconcileReportImageUpload, uploadReportImage, saveReport, discardReportAutosave, loadReportAutosave, saveReportAutosave, transitionReports } from '@/app/actions/reports';
afterEach(cleanup);

function syntheticUploadEvent() {
  const input = document.createElement('input');
  Object.defineProperty(input, 'files', { value: [new File(['image'], 'test.png', { type: 'image/png' })] });
  return { target: input } as React.ChangeEvent<HTMLInputElement>;
}

const report = (id: string, startAt: string) => ({
  data: {
    id,
    start_at: startAt,
    end_at: new Date(Date.parse(startAt) + 3_600_000).toISOString(),
    status: 'draft',
    current_version: 1,
    segment_id: null,
    actual_service_type_id: null,
    shift_id: null,
  },
  error: null,
});

describe('useRecordForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auditReportView).mockReset().mockResolvedValue({ ok: true, data: undefined });
    vi.mocked(getReportImages).mockReset().mockResolvedValue({ ok: true, data: [] });
    vi.mocked(getLinkedShifts).mockReset().mockResolvedValue({ ok: true, data: [] });
    vi.mocked(getShiftSuggestions).mockReset().mockResolvedValue({ ok: true, data: [] });
    vi.mocked(getReportImageUploadReviewCount).mockReset().mockResolvedValue({ ok: true, data: { count: 0 } });
    vi.mocked(uploadReportImage).mockReset();
    vi.mocked(reconcileReportImageUpload).mockReset();
    window.sessionStorage.clear();
    vi.mocked(loadReportAutosave).mockReset().mockResolvedValue({ ok: true, data: null });
    testState.prefillPermission = false;
    testState.realWorkspace = false;
    testState.authEvent = null;
    testState.base = null;
    testState.valuesError = null;
    testState.tableResults = new Map();
    testState.existingShiftReportId = null;
    testState.lookupExistingShiftReport.mockReset().mockImplementation(() => Promise.resolve({
      data: testState.existingShiftReportId ? { id: testState.existingShiftReportId } : null,
      error: null,
    }));
    testState.clientId = 'client-1';
    testState.workspace = { currentOrg: { id: 'organization-1', role: 'owner', effectivePermissions: {} }, loading: false, userId: 'user-1' };
    vi.mocked(discardReportAutosave).mockResolvedValue({ ok: true, data: { success: true } });
    testState.search = 'reportId=report-a&draftKey=test-draft';
    testState.reports = new Map([
      ['report-a', deferred()],
      ['report-b', deferred()],
    ]);
    testState.requestedReports = [];
    testState.requestedShifts = [];
    testState.requestedClients = [];
  });

  it.each(['confirmed', 'lost-verified', 'lost-list-failed'] as const)('reviews an actual original in the list and uses the same transition/readback (%s)', async (scenario) => {
    const lostResponse = scenario !== 'confirmed';
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 88rem'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    localStorage.clear();
    testState.calendarApproval = true;
    testState.reviewDeletePermission = true;
    testState.search = 'status=unapproved';
    testState.tableResults.set('form_templates', Promise.resolve({ data: { schema: [{ id: 'note', label: '合成原本メモ', type: 'text', required: false }] }, error: null }));
    const first = report('report-a', '2026-07-20T01:00:00Z');
    const second = report('report-b', '2026-07-20T02:00:00Z');
    first.data.status = second.data.status = 'pending';
    const listRow = (row: typeof first, name: string) => ({
      ...row.data, created_at: row.data.start_at, updated_at: row.data.start_at, approved_at: null,
      clients: { id: 'client-1', name, organization_id: 'organization-1' },
      helper: { name: '合成担当' }, report_values: null,
    });
    let committed = false;
    testState.reviewList.mockImplementation(async () => ({
      reports: committed ? [listRow(second, '次の原本')] : [listRow(first, '最初の原本'), listRow(second, '次の原本')],
      total: committed ? 1 : 2,
    }));
    testState.reports.get('report-a')!.resolve(first);
    testState.reports.get('report-b')!.resolve(second);
    const bulkConfirmation = deferred<boolean>();
    const approvalConfirmation = deferred<boolean>();
    testState.confirm.mockImplementationOnce(() => bulkConfirmation.promise).mockImplementationOnce(() => approvalConfirmation.promise);
    vi.mocked(transitionReports).mockImplementationOnce(async () => {
      if (lostResponse) throw new Error('lost acknowledgement');
      committed = true;
      return { ok: true, data: { success: true, updated: 1 } };
    });
    try {
      render(<ReportsClientPage />);
      const row = await screen.findByRole('button', { name: /最初の原本.*の原本を確認/ });
      // The existing one-at-a-time formal operation lock covers both entry points:
      // start bulk deletion, then attempt to open an original while confirming.
      fireEvent.click(screen.getByRole('checkbox', { name: '次の原本の記録を選択' }));
      fireEvent.click(screen.getByRole('button', { name: '削除' }));
      await waitFor(() => expect(testState.confirm).toHaveBeenCalledTimes(1));
      expect(row).toHaveProperty('disabled', true);
      fireEvent.click(row);
      expect(screen.queryByRole('region', { name: '提供記録の原本' })).toBeNull();
      await act(async () => bulkConfirmation.resolve(false));
      await waitFor(() => expect(row).toHaveProperty('disabled', false));
      fireEvent.click(row);
      expect(await screen.findByDisplayValue('report-a')).toBeTruthy();
      expect(screen.getByRole('region', { name: '提供記録の原本' })).toBeTruthy();
      expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a');
      expect(testState.requestedReports).not.toContain('report-b');
      fireEvent.click(screen.getByRole('button', { name: '承認' }));
      await waitFor(() => expect(testState.confirm).toHaveBeenCalledTimes(2));
      const deleteButton = screen.getByRole('button', { name: '削除' });
      const nextRow = screen.getByRole('button', { name: /次の原本.*の原本を確認/ });
      expect(deleteButton).toHaveProperty('disabled', true);
      expect(nextRow).toHaveProperty('disabled', true);
      fireEvent.click(deleteButton);
      fireEvent.click(nextRow);
      expect(testState.confirm).toHaveBeenCalledTimes(2);
      expect(transitionReports).not.toHaveBeenCalled();
      await act(async () => approvalConfirmation.resolve(true));
      await waitFor(() => expect(transitionReports).toHaveBeenCalledExactlyOnceWith('organization-1', ['report-a'], 'approve'));
      if (lostResponse) {
        expect(await screen.findByRole('button', { name: '現在の記録を確認' })).toBeTruthy();
        expect(screen.queryByDisplayValue('report-b')).toBeNull();
        expect(testState.requestedReports).not.toContain('report-b');
        fireEvent.click(screen.getByRole('button', { name: '現在の記録を確認' }));
        const readCount = testState.reviewList.mock.calls.length;
        if (scenario === 'lost-list-failed') testState.reviewList.mockRejectedValueOnce(new Error('list read failed'));
        fireEvent.click(await screen.findByRole('button', { name: '元の一覧へ戻る' }));
        await waitFor(() => expect(screen.queryByRole('region', { name: '提供記録の原本' })).toBeNull());
        expect(testState.reviewList.mock.calls.length).toBeGreaterThan(readCount);
        expect(transitionReports).toHaveBeenCalledTimes(1);
        if (scenario === 'lost-list-failed') {
          const retry = await screen.findByRole('button', { name: '現在の状態を確認' });
          expect(retry).toHaveProperty('disabled', false);
          expect(screen.getByText('操作結果の確認待ち')).toBeTruthy();
          expect(screen.getByRole('button', { name: '一覧を更新' })).toHaveProperty('disabled', true);
          expect(testState.requestedReports).not.toContain('report-b');
        }
      } else {
        expect(await screen.findByDisplayValue('report-b')).toBeTruthy();
        expect(screen.queryByDisplayValue('report-a')).toBeNull();
        expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-b');
      }
      expect(testState.router.push).not.toHaveBeenCalled();
    } finally {
      cleanup();
      testState.calendarApproval = false;
      testState.reviewDeletePermission = false;
      vi.unstubAllGlobals();
    }
  });

  const linkedFixture = (name: string) => [{
    shift_id: `synthetic-linked-${name}`, is_primary: false,
    shifts: { id: `synthetic-linked-${name}`, title: '合成シフト',
      start_at: '2026-07-19T09:00:00Z', end_at: '2026-07-19T10:00:00Z',
      shift_staffs: [{ staffs: { name } }],
    },
  }];
  const openExistingRecordPage = () => {
    testState.tableResults.set('form_templates', Promise.resolve({
      data: { schema: [{ id: 'note', label: '合成メモ', type: 'textarea' }] }, error: null,
    }));
    testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-19T09:00:00Z'));
    return render(<RecordDetailPage />);
  };

  it('shows the linked shift read-only before optional proposals and keeps normal draft save available', async () => {
    const suggestions = deferred<Awaited<ReturnType<typeof getShiftSuggestions>>>();
    const audit = deferred<Awaited<ReturnType<typeof auditReportView>>>();
    vi.mocked(auditReportView).mockReturnValueOnce(audit.promise);
    vi.mocked(getShiftSuggestions).mockReturnValueOnce(suggestions.promise);
    vi.mocked(getLinkedShifts).mockResolvedValueOnce({ ok: true, data: linkedFixture('確認済み担当') });
    openExistingRecordPage();
    await waitFor(() => expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a'));
    expect(getLinkedShifts).not.toHaveBeenCalled();
    expect(getShiftSuggestions).not.toHaveBeenCalled();
    expect(screen.queryByText(/確認済み担当/)).toBeNull();
    await act(async () => audit.resolve({ ok: true, data: undefined }));
    expect(await screen.findByText(/確認済み担当/)).toBeTruthy();
    expect(screen.queryByTestId('CancelIcon')).toBeNull();
    expect(screen.queryByRole('button', { name: '紐付ける' })).toBeNull();
    expect(addShiftLink).not.toHaveBeenCalled();
    expect(removeShiftLink).not.toHaveBeenCalled();

    const note = screen.getByRole('textbox', { name: '合成メモ' });
    fireEvent.change(note, { target: { value: '提案を待たずに編集' } });
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
      success: true, reportId: 'report-a', revisionId: 'revision', version: 2, replayed: false,
    } });
    fireEvent.click(screen.getByRole('button', { name: '下書き' }));
    await waitFor(() => expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      reportId: 'report-a', expectedVersion: 1, status: 'draft', values: expect.objectContaining({ note: '提案を待たずに編集' }),
    })));
    await act(async () => { suggestions.resolve({ ok: true, data: [{
      id: 'candidate', title: '合成候補', start_at: '2026-07-19T09:00:00Z', end_at: '2026-07-19T10:00:00Z', staffName: '候補担当',
    }] }); });
    expect(await screen.findByRole('button', { name: '紐付ける' })).toBeTruthy();
    expect(screen.getByTestId('CancelIcon')).toBeTruthy();
    expect((note as HTMLInputElement).value).toBe('提案を待たずに編集');
  });

  it.each(['FORBIDDEN', 'UNAUTHENTICATED', 'SESSION_EXPIRED', 'UNEXPECTED_ERROR'] as const)(
    'clears read-only labels on %s and preserves the existing error-specific recovery', async code => {
      const suggestions = deferred<Awaited<ReturnType<typeof getShiftSuggestions>>>();
      vi.mocked(getShiftSuggestions).mockReturnValueOnce(suggestions.promise);
      vi.mocked(getLinkedShifts).mockResolvedValueOnce({ ok: true, data: linkedFixture('確認済み担当') });
      openExistingRecordPage();
      expect(await screen.findByText(/確認済み担当/)).toBeTruthy();
      await act(async () => suggestions.resolve({ ok: false, error: { code, message: '合成の候補読み込みエラー' } }));
      expect(await screen.findByText('合成の候補読み込みエラー')).toBeTruthy();
      expect(screen.queryByText(/確認済み担当/)).toBeNull();
      const sessionError = code === 'UNAUTHENTICATED' || code === 'SESSION_EXPIRED';
      expect(Boolean(screen.queryByRole('button', { name: 'ログアウトしてやり直す' }))).toBe(sessionError);
      expect(Boolean(screen.queryByRole('button', { name: '再試行' }))).toBe(!sessionError);
      expect((screen.getByRole('button', { name: '下書き' }) as HTMLButtonElement).disabled).toBe(false);
    },
  );

  it('does not show proposals or link controls when the linked-shift read is denied', async () => {
    const linked = deferred<Awaited<ReturnType<typeof getLinkedShifts>>>();
    vi.mocked(getLinkedShifts).mockReturnValueOnce(linked.promise);
    vi.mocked(getShiftSuggestions).mockResolvedValueOnce({ ok: true, data: [{
      id: 'candidate', title: '合成候補', start_at: '2026-07-19T09:00:00Z', end_at: '2026-07-19T10:00:00Z', staffName: '候補担当',
    }] });
    openExistingRecordPage();
    await waitFor(() => expect(getShiftSuggestions).toHaveBeenCalledOnce());
    expect(screen.queryByText(/候補担当/)).toBeNull();
    await act(async () => linked.resolve({ ok: false, error: { code: 'FORBIDDEN', message: '合成のリンク読み込み拒否' } }));
    expect(await screen.findByText('合成のリンク読み込み拒否')).toBeTruthy();
    expect(screen.queryByText(/候補担当|担当シフト/)).toBeNull();
    expect(screen.queryByRole('button', { name: '紐付ける' })).toBeNull();
  });

  it('does not publish a first linked-shift response after retry begins', async () => {
    const oldLinked = deferred<Awaited<ReturnType<typeof getLinkedShifts>>>();
    const newLinked = deferred<Awaited<ReturnType<typeof getLinkedShifts>>>();
    const newSuggestions = deferred<Awaited<ReturnType<typeof getShiftSuggestions>>>();
    vi.mocked(getLinkedShifts).mockReturnValueOnce(oldLinked.promise).mockReturnValueOnce(newLinked.promise);
    vi.mocked(getShiftSuggestions)
      .mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '候補取得失敗' } })
      .mockReturnValueOnce(newSuggestions.promise);
    openExistingRecordPage();
    await screen.findByText('候補取得失敗');
    fireEvent.click(screen.getByRole('button', { name: '再試行' }));
    await waitFor(() => expect(getLinkedShifts).toHaveBeenCalledTimes(2));
    await act(async () => oldLinked.resolve({ ok: true, data: linkedFixture('過去の担当') }));
    expect(screen.queryByText(/過去の担当/)).toBeNull();
    await act(async () => newLinked.resolve({ ok: true, data: linkedFixture('新しい担当') }));
    expect(await screen.findByText(/新しい担当/)).toBeTruthy();
    expect(screen.queryByTestId('CancelIcon')).toBeNull();
  });

  it('never carries a partial linked label or a delayed proposal to a different workspace and record', async () => {
    const oldSuggestions = deferred<Awaited<ReturnType<typeof getShiftSuggestions>>>();
    vi.mocked(getShiftSuggestions).mockReturnValueOnce(oldSuggestions.promise);
    vi.mocked(getLinkedShifts).mockResolvedValueOnce({ ok: true, data: linkedFixture('事業所A担当') });
    const view = openExistingRecordPage();
    expect(await screen.findByText(/事業所A担当/)).toBeTruthy();
    testState.workspace = { ...testState.workspace, currentOrg: { ...testState.workspace.currentOrg, id: 'organization-2' } };
    testState.search = 'reportId=report-b&draftKey=other-draft';
    testState.reports.get('report-b')!.resolve(report('report-b', '2026-07-19T09:00:00Z'));
    view.rerender(<RecordDetailPage />);
    expect(screen.queryByText(/事業所A担当/)).toBeNull();
    await waitFor(() => expect(getShiftSuggestions).toHaveBeenLastCalledWith('organization-2', 'report-b'));
    await act(async () => oldSuggestions.resolve({ ok: true, data: [{
      id: 'old-proposal', title: '古い候補', start_at: '2026-07-19T09:00:00Z', end_at: '2026-07-19T10:00:00Z', staffName: '事業所A候補',
    }] }));
    expect(screen.queryByText(/事業所A候補|事業所A担当/)).toBeNull();
  });

  it.each(['draft','pending','remanded'] as const)('applies only dynamic candidate answers to the same %s record without formal save', async status => {
    const org='00000000-0000-4000-8000-000000000001';
    const client='00000000-0000-4000-8000-000000000002';
    const id='00000000-0000-4000-8000-000000000003';
    const form=[{id:'note',label:'Note',type:'text' as const,required:false},{id:'count',label:'Count',type:'number' as const,required:false}];
    testState.prefillPermission=true;
    testState.workspace.currentOrg.id=org;
    testState.clientId=client;
    testState.search='reportId='+id+'&draftKey=test-draft&mcpPrefill=1';
    testState.reports.set(id,deferred());
    testState.tableResults.set('clients',Promise.resolve({data:{id:client,name:'Client'},error:null}));
    testState.tableResults.set('form_templates',Promise.resolve({data:{schema:form},error:null}));
    testState.tableResults.set('staffs',Promise.resolve({data:[{id:'staff',name:'Staff',user_id:null}],error:null}));
    testState.tableResults.set('report_values',Promise.resolve({data:{data:{note:'old',unknown:'keep'}},error:null}));
    const r=report(id,'2026-07-20T12:00:00Z');
    r.data.status=status;
    testState.reports.get(id)!.resolve(r);
    const {result}=renderHook(()=>useRecordForm());
    const candidate=makeRecordPrefill({organization_id:org,client_id:client,record_id:id,expected_version:1,status},form,{note:'candidate',count:0});
    await waitFor(()=>expect(()=>result.current.reviewMcpPrefill(candidate)).not.toThrow());
    const start=result.current.startDateTime;
    act(()=>result.current.applyMcpPrefill(candidate));
    expect(result.current.answers).toMatchObject({note:'candidate',count:0,unknown:'keep'});
    expect(result.current.startDateTime).toBe(start);
    expect(result.current.currentStatus).toBe(status);
    expect(result.current.isDirty).toBe(true);
    expect(saveReport).not.toHaveBeenCalled();
    expect(()=>result.current.applyMcpPrefill(candidate)).toThrow();
    // The candidate is not a substitute for normal required-field validation.
    await act(async()=>{await result.current.handleSubmit();});
    expect(saveReport).not.toHaveBeenCalled();
    act(()=>{
      result.current.handleStaffChange(['staff']);
      result.current.setServiceTime('1');
      result.current.setTravelExpenses({staff:{method:'none',amountYen:'0'}});
    });
    if(status!=='pending') testState.confirm.mockResolvedValueOnce(true);
    testState.confirm.mockResolvedValueOnce(true); // informational actual save receipt
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:id,revisionId:'revision',version:2,replayed:false}});
    await act(async()=>{if(status==='pending') await result.current.handlePendingSave(); else await result.current.handleSubmit();});
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({reportId:id,expectedVersion:1,status:'pending',
      values:expect.objectContaining({note:'candidate',count:0,unknown:'keep'})}));
    expect(testState.confirm).toHaveBeenLastCalledWith(expect.objectContaining({title:'記録の保存結果',message:expect.objectContaining({props:{receipt:expect.objectContaining({record_id:id})}})}));
  });

  it('opens a new ordinary candidate and saves a draft through the existing normal action', async () => {
    const org='00000000-0000-4000-8000-000000000001',client='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003';
    const form=[{id:'note',label:'Note',type:'text' as const,required:true}];
    testState.prefillPermission=true;
    testState.workspace.currentOrg.id=org;
    testState.clientId=client;
    testState.search='draftKey=test-draft&mcpPrefill=1';
    testState.tableResults.set('clients',Promise.resolve({data:{id:client,name:'Client'},error:null}));
    testState.tableResults.set('form_templates',Promise.resolve({data:{schema:form},error:null}));
    const {result}=renderHook(()=>useRecordForm());
    const candidate=makeRecordPrefill({organization_id:org,client_id:client,record_id:null,expected_version:0,status:'new'},form,{note:'candidate'});
    await waitFor(()=>expect(()=>result.current.reviewMcpPrefill(candidate)).not.toThrow());
    act(()=>result.current.applyMcpPrefill(candidate));
    expect(saveReport).not.toHaveBeenCalled();
    act(()=>{result.current.setStartDateTime('2026-07-20T10:00');result.current.setEndDateTime('2026-07-20T11:00');});
    testState.confirm.mockResolvedValueOnce(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:id,revisionId:'revision',version:1,replayed:false}});
    await act(async()=>{await result.current.handleDraftSave();});
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({reportId:null,expectedVersion:0,status:'draft',values:expect.objectContaining({note:'candidate'})}));
    expect(testState.confirm).toHaveBeenLastCalledWith(expect.objectContaining({title:'記録の保存結果',message:expect.objectContaining({props:{receipt:expect.objectContaining({record_id:id})}})}));
  });

  it('uses the exact new shift segment and selected IDs in the ordinary submit, and real receipt rather than another record',async()=>{
    const uid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
    const org=uid(1),client=uid(2),shift=uid(3),segment=uid(4),staff=uid(5),role=uid(6),service=uid(7),saved=uid(8),other=uid(9),otherReport=uid(11);
    const form=[{id:'note',label:'Note',type:'text' as const,required:true}];
    const times={start_at:'2026-07-20T01:00:00Z',end_at:'2026-07-20T02:00:00Z'};
    testState.prefillPermission=true;
    testState.workspace.currentOrg.id=org;
    testState.workspace.currentOrg.effectivePermissions={shifts:{view:'all'}};
    testState.clientId=client;
    testState.reports.set(otherReport,deferred());
    testState.reports.get(otherReport)!.resolve(report(otherReport,times.start_at));
    testState.search='shiftId='+shift+'&segmentId='+segment+'&draftKey=test-draft&mcpPrefill=1';
    testState.tableResults.set('clients',Promise.resolve({data:{id:client,name:'Client'},error:null}));
    testState.tableResults.set('form_templates',Promise.resolve({data:{schema:form},error:null}));
    testState.tableResults.set('staffs',Promise.resolve({data:[{id:staff,name:'Staff',user_id:null},{id:other,name:'Staff',user_id:null}],error:null}));
    testState.tableResults.set('staff_roles',Promise.resolve({data:[{id:role,name:'Role'}],error:null}));
    testState.tableResults.set('service_types',Promise.resolve({data:[{id:service,name:'Service'}],error:null}));
    testState.tableResults.set('shifts',Promise.resolve({data:{client_id:client,...times,shift_staffs:[],shift_segments:[{id:segment,...times,service_type_id:service,shift_segment_staffs:[]}]},error:null}));
    const {result}=renderHook(()=>useRecordForm());
    const scope={organization_id:org,client_id:client,record_id:null,expected_version:0,status:'new',target_shift_id:shift,target_segment_id:segment};
    const meta={...times,service_time_hours:1,travel_time_hours:0,actual_service_type_id:service,actual_staffs:[{staff_id:staff,staff_role_id:role}],travel_expenses:[{staff_id:staff,method:'none',amount_yen:0}]};
    const candidate=makeRecordPrefill(scope,form,{note:'candidate'},Date.now(),meta);
    await waitFor(()=>expect(()=>result.current.reviewMcpPrefill(candidate)).not.toThrow());
    expect(()=>result.current.reviewMcpPrefill({...candidate,target_segment_id:other})).toThrow();
    expect(()=>result.current.reviewMcpPrefill({...candidate,meta:{...meta,actual_staffs:[{staff_id:uid(99),staff_role_id:role}]}})).toThrow();
    act(()=>result.current.applyMcpPrefill(candidate));
    expect(saveReport).not.toHaveBeenCalled();
    expect(result.current.actualStaffs).toEqual([{staff_id:staff,staff_role_id:role}]);
    testState.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:saved,revisionId:uid(10),version:1,replayed:false}});
    await act(async()=>result.current.handleSubmit());
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({reportId:null,clientId:client,shiftId:shift,segmentId:segment,actualServiceTypeId:service,
      actualStaffs:[{staff_id:staff,staff_role_id:role}],status:'pending',startAt:'2026-07-20T01:00:00.000Z',endAt:'2026-07-20T02:00:00.000Z',
      values:expect.objectContaining({service_time:'1',travel_time:'0',travel_expenses:[expect.objectContaining({staff_id:staff,amount_yen:0})]})}));
    const receipt=testState.confirm.mock.calls.at(-1)?.[0];
    expect(receipt?.title).toBe('記録の保存結果');
    expect(receipt.message.props.receipt).toMatchObject({record_id:saved,revision_id:uid(10),current_version:1,requested_status:'pending'});
    expect(JSON.stringify(receipt.message.props.receipt)).not.toContain(otherReport);
    expect(testState.requestedReports).not.toContain(otherReport);
  });

  it('keeps the same ordinary record through candidate draft, submit, remand and corrected resubmission',async()=>{
    const uid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
    const org=uid(21),client=uid(22),staff=uid(23),target=uid(24),other=uid(25);
    const form=[{id:'note',label:'Note',type:'text' as const,required:true}];
    testState.prefillPermission=true;testState.workspace.currentOrg.id=org;testState.clientId=client;
    testState.search='draftKey=test-draft&mcpPrefill=1';
    testState.tableResults.set('clients',Promise.resolve({data:{id:client,name:'Client'},error:null}));
    testState.tableResults.set('form_templates',Promise.resolve({data:{schema:form},error:null}));
    testState.tableResults.set('staffs',Promise.resolve({data:[{id:staff,name:'Staff',user_id:null}],error:null}));
    const times={start_at:'2026-07-20T01:00:00Z',end_at:'2026-07-20T02:00:00Z'};
    const candidate=makeRecordPrefill({organization_id:org,client_id:client,record_id:null,expected_version:0,status:'new'},form,{note:'initial'},Date.now(),{
      ...times,service_time_hours:1,travel_time_hours:0,actual_staffs:[{staff_id:staff,staff_role_id:null}],travel_expenses:[{staff_id:staff,method:'none',amount_yen:0}],
    });
    const first=renderHook(()=>useRecordForm());
    await waitFor(()=>expect(()=>first.result.current.reviewMcpPrefill(candidate)).not.toThrow());
    act(()=>first.result.current.applyMcpPrefill(candidate));
    testState.confirm.mockResolvedValueOnce(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:target,revisionId:uid(26),version:1,replayed:false}});
    await act(async()=>{await first.result.current.handleDraftSave();});
    expect(saveReport).toHaveBeenLastCalledWith(expect.objectContaining({reportId:null,status:'draft',expectedVersion:0}));
    expect(testState.confirm).toHaveBeenLastCalledWith(expect.objectContaining({message:expect.objectContaining({props:{receipt:expect.objectContaining({record_id:target})}})}));
    const originalPayload=vi.mocked(saveReport).mock.calls.at(-1)![0].values;
    first.unmount();
    const savedRecord=report(target,times.start_at);
    testState.reports.set(target,deferred());testState.reports.get(target)!.resolve(savedRecord);
    testState.reports.set(other,deferred());testState.reports.get(other)!.resolve(report(other,times.start_at));
    testState.tableResults.set('report_values',Promise.resolve({data:{data:originalPayload},error:null}));
    testState.tableResults.set('report_actual_staffs',Promise.resolve({data:[{staff_id:staff,staff_role_id:null,staff:{name:'Staff'}}],error:null}));
    testState.search='reportId='+target+'&draftKey=test-draft';
    const second=renderHook(()=>useRecordForm());
    await waitFor(()=>expect(second.result.current.loading).toBe(false));
    testState.confirm.mockResolvedValueOnce(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:target,revisionId:uid(27),version:2,replayed:false}});
    await act(async()=>{await second.result.current.handleSubmit();});
    expect(saveReport).toHaveBeenLastCalledWith(expect.objectContaining({reportId:target,status:'pending',expectedVersion:1}));
    const pendingPayload=vi.mocked(saveReport).mock.calls.at(-1)![0].values;
    second.unmount();
    // Remand is the existing approval-side operation; use its actual
    // resulting state as the next normal Web read, rather than inventing a
    // separate AI status or another record ID.
    const remanded=report(target,times.start_at);remanded.data.status='remanded';remanded.data.current_version=2;
    testState.reports.set(target,deferred());testState.reports.get(target)!.resolve(remanded);
    testState.tableResults.set('report_values',Promise.resolve({data:{data:pendingPayload},error:null}));
    testState.search='reportId='+target+'&draftKey=correction-draft&mcpPrefill=1';
    const third=renderHook(()=>useRecordForm());
    const correction=makeRecordPrefill({organization_id:org,client_id:client,record_id:target,expected_version:2,status:'remanded'},form,{note:'corrected'});
    await waitFor(()=>expect(()=>third.result.current.reviewMcpPrefill(correction)).not.toThrow());
    act(()=>third.result.current.applyMcpPrefill(correction));
    testState.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ok:true,data:{success:true,reportId:target,revisionId:uid(28),version:3,replayed:false}});
    await act(async()=>{await third.result.current.handleSubmit();});
    expect(saveReport).toHaveBeenLastCalledWith(expect.objectContaining({reportId:target,status:'pending',expectedVersion:2,values:expect.objectContaining({...pendingPayload,note:'corrected'})}));
    expect(saveReport).toHaveBeenCalledTimes(3);
    expect(testState.requestedReports).not.toContain(other);
    const receipt=testState.confirm.mock.calls.at(-1)?.[0];
    expect(receipt?.title).toBe('記録の保存結果');
    expect(receipt.message.props.receipt).toMatchObject({record_id:target,revision_id:uid(28),current_version:3,requested_status:'pending'});
  });

  it('does not generate an MCP receipt or automatically retry an unknown ordinary save',async()=>{
    const uid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
    const org=uid(31),client=uid(32);
    const form=[{id:'note',label:'Note',type:'text' as const,required:true}];
    testState.prefillPermission=true;testState.workspace.currentOrg.id=org;testState.clientId=client;
    testState.search='draftKey=test-draft&mcpPrefill=1';
    testState.tableResults.set('clients',Promise.resolve({data:{id:client,name:'Client'},error:null}));
    testState.tableResults.set('form_templates',Promise.resolve({data:{schema:form},error:null}));
    const {result}=renderHook(()=>useRecordForm());
    const raw=makeRecordPrefill({organization_id:org,client_id:client,record_id:null,expected_version:0,status:'new'},form,{note:'candidate'},Date.now(),
      {start_at:'2026-07-20T01:00:00Z',end_at:'2026-07-20T02:00:00Z'});
    await waitFor(()=>expect(()=>result.current.reviewMcpPrefill(raw)).not.toThrow());
    act(()=>result.current.applyMcpPrefill(raw));
    vi.mocked(saveReport).mockRejectedValueOnce(new Error('synthetic lost acknowledgement'));
    await act(async()=>{await result.current.handleDraftSave();});
    expect(saveReport).toHaveBeenCalledTimes(1);
    expect(testState.confirm.mock.calls.some(call=>call[0]?.title==='記録の保存結果')).toBe(false);
    expect(result.current.answers.note).toBe('candidate');
    expect(result.current.isDirty).toBe(true);
    expect(testState.router.push).not.toHaveBeenCalled();
  });

  it('starts report loading while base data is still pending', async () => {
    testState.base = deferred();
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a'));
    expect(result.current.loading).toBe(true);
    await act(async () => { testState.base!.resolve({ data: { id: 'client-1', name: 'Client' }, error: null }); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.answers.note).toBe('report-a');
  });

  it.each(['clients', 'form_templates', 'staffs', 'assignments', 'service_types', 'staff_roles'])('keeps the form closed on a %s read failure and allows retry', async table => {
    testState.tableResults.set(table, Promise.resolve({ data: null, error: { message: 'private query failure' } }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.loading).toBe(true);
    expect(getReportImages).not.toHaveBeenCalled();
    testState.tableResults.delete(table);
    await act(async () => { result.current.retryLoad(); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadError).toBeNull();
    expect(result.current.answers.note).toBe('report-a');
  });

  it('starts an unlinked new record with the current staff and configured travel cost', async () => {
    testState.search = 'draftKey=test-draft';
    testState.tableResults.set('staffs', Promise.resolve({ data: [{ id: 'staff', name: 'Staff', user_id: 'user-1' }], error: null }));
    testState.tableResults.set('assignments', Promise.resolve({ data: [{ staff_id: 'staff', default_travel_cost_yen: 250 }], error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.currentReportId).toBeNull();
    expect(result.current.currentStatus).toBe('draft');
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff', staff_role_id: null }]);
    expect(result.current.travelExpenses).toEqual({ staff: { method: 'car', amountYen: '250' } });
    expect(new Date(result.current.endDateTime).getTime() - new Date(result.current.startDateTime).getTime()).toBe(3600000);
    expect(auditReportView).not.toHaveBeenCalled();
    expect(getReportImages).not.toHaveBeenCalled();
  });

  it('saves only the chosen same-name staff ID and that staff member’s travel default', async () => {
    testState.search = 'draftKey=test-draft';
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: '同名スタッフ', user_id: null },
      { id: 'staff-b', name: '同名スタッフ', user_id: null },
    ], error: null }));
    testState.tableResults.set('assignments', Promise.resolve({ data: [
      { staff_id: 'staff-a', default_travel_cost_yen: 125 },
      { staff_id: 'staff-b', default_travel_cost_yen: 275 },
    ], error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.actualStaffs).toEqual([]);

    act(() => result.current.handleStaffChange(['staff-b']));
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff-b', staff_role_id: null }]);
    expect(result.current.travelExpenses).toEqual({ 'staff-b': { method: 'car', amountYen: '275' } });

    vi.mocked(saveReport).mockResolvedValue({ ok: true, data: { success: true, reportId: 'report-saved', revisionId: 'revision-1', version: 1, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualStaffs: [{ staff_id: 'staff-b', staff_role_id: null }],
      values: expect.objectContaining({
        _helpers: ['同名スタッフ'],
        travel_expenses: [{ staff_id: 'staff-b', staff_name: '同名スタッフ', method: 'car', amount_yen: 275 }],
      }),
    }));
  });

  it('keeps OCR staff names unconfirmed even if a roster name or an AI-proposed ID matches', async () => {
    testState.search = 'draftKey=test-draft';
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: '同名スタッフ', user_id: null },
      { id: 'staff-b', name: '同名スタッフ', user_id: null },
    ], error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const ocrResult = {
      meta: {
        date: '2026-10-22', start_at: '10:00', end_at: '11:00',
        client_name: '', client_id_candidate: null,
        helper_names: ['同名スタッフ'], helper_id_candidates: ['staff-a'],
      },
      values: {}, confidence: 'high' as const, warnings: [],
    };
    act(() => result.current.handleAiExtracted(ocrResult));
    expect(result.current.actualStaffs).toEqual([]);
    expect(result.current.unresolvedHelperNames).toEqual(['同名スタッフ']);
    act(() => result.current.handleConfirmStaff());
    expect(result.current.unresolvedHelperNames).toEqual(['同名スタッフ']);

    act(() => result.current.handleStaffChange(['staff-b']));
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff-b', staff_role_id: null }]);
    expect(result.current.unresolvedHelperNames).toEqual(['同名スタッフ']);
    act(() => result.current.handleAiExtracted({
      ...ocrResult, meta: { ...ocrResult.meta, helper_names: ['別のOCR候補', '同名スタッフ'] },
    }));
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff-b', staff_role_id: null }]);
    expect(result.current.unresolvedHelperNames).toEqual(['同名スタッフ', '別のOCR候補']);
    act(() => result.current.handleConfirmStaff());
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff-b', staff_role_id: null }]);
    expect(result.current.unresolvedHelperNames).toEqual([]);
  });

  it.each(['', '&shiftTab=fullCalendar&month=2026-10'])('selects the sole shift segment and keeps its staff, service and draft identity %s', async suffix => {
    testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
    testState.search = 'shiftId=shift-1&draftKey=test-draft' + suffix;
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T02:00:00Z', shift_staffs: [],
      shift_segments: [{ id: 'segment-1', start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T02:00:00Z', service_type_id: 'service', shift_segment_staffs: [{ staff_id: 'staff', staff_role_id: 'role', staff: { name: 'Staff' } }] }],
    }, error: null }));
    const { result, rerender } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.router.replace).toHaveBeenCalledOnce());
    // In production replace updates useSearchParams, which changes the record scope.
    testState.search = new URL(testState.router.replace.mock.calls[0][0], 'http://localhost').search.slice(1);
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.requestedShifts).toEqual(['shift-1']);
    expect(testState.lookupExistingShiftReport).toHaveBeenCalledOnce();
    expect(testState.requestedClients).toEqual(['client-1']);
    expect(result.current.selectedSegmentId).toBe('segment-1');
    expect(result.current.actualServiceTypeId).toBe('service');
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff', staff_role_id: 'role' }]);
    expect(result.current.selectedHelpers).toEqual(['Staff']);
    expect(result.current.serviceTime).toBe('1');
    expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record/client-1?shiftId=shift-1&segmentId=segment-1&draftKey=test-draft' + suffix);
    expect(loadReportAutosave).toHaveBeenCalledExactlyOnceWith('organization-1', 'test-draft');
    expect(auditReportView).not.toHaveBeenCalled();
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: { success: true, reportId: 'report-new', revisionId: 'revision-1', version: 1, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reportId: null, expectedVersion: 0, shiftId: 'shift-1', segmentId: 'segment-1' }));
  });

  describe('shift management after saving a new draft in place', () => {
    async function saveAndReopen(change = '') {
      const start = '2026-10-22T01:00:00Z';
      const times = { start_at: start, end_at: '2026-10-22T02:00:00Z' };
      testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
      testState.search = 'shiftId=shift-1&segmentId=seg&draftKey=test-draft&shiftTab=byClient&calendarMonth=2026-10';
      testState.tableResults.set('shifts', Promise.resolve({ data: {
        ...times, client_id: 'client-1', shift_staffs: [], shift_segments: [{ ...times, id: 'seg', shift_segment_staffs: [] }],
      }, error: null }));
      const hook = renderHook(() => useRecordForm());
      await waitFor(() => expect(hook.result.current.loading).toBe(false));
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        success: true, reportId: 'report-a', revisionId: 'revision', version: 1, replayed: false,
      } });
      await act(async () => { await hook.result.current.handleDraftSave(); });
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record/client-1?reportId=report-a&draftKey=test-draft');
      testState.search = 'reportId=report-a&draftKey=test-draft';
      if (change === 'draft key') testState.search = 'reportId=report-a&draftKey=other';
      if (change === 'user') testState.workspace.userId = 'user-2';
      if (change === 'organization') testState.workspace.currentOrg.id = 'organization-2';
      const row = report('report-a', start);
      testState.tableResults.set('report_actual_staffs', Promise.resolve({
        data: [{ staff_id: 'staff', staff_role_id: null, staff: { name: 'Staff' } }], error: null,
      }));
      testState.reports.get('report-a')!.resolve({ ...row, data: {
        ...row.data, shift_id: change === 'shift' ? 'other' : 'shift-1', segment_id: change === 'segment' ? 'other' : 'seg',
        status: change === 'pending' || change === 'approved' ? change : 'draft',
      } });
      testState.router.replace.mockClear();
      hook.rerender();
      await waitFor(() => expect(hook.result.current.loading).toBe(false));
      expect(auditReportView).toHaveBeenCalledOnce();
      return hook;
    }

    it.each(['close', 'submit'])('returns only after audited draft readback and %s', async action => {
      const { result } = await saveAndReopen();
      if (action === 'submit') {
        act(() => {
          result.current.setServiceTime('1');
          result.current.setTravelExpenses({ staff: { method: 'car', amountYen: '0' } });
        });
        testState.confirm.mockResolvedValueOnce(true);
        vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
          success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false,
        } });
        await act(async () => result.current.handleSubmit());
        expect(saveReport).toHaveBeenLastCalledWith(expect.objectContaining({
          reportId: 'report-a', segmentId: 'seg', expectedVersion: 1, status: 'pending',
        }));
      } else act(() => result.current.handleClose());
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/shifts/manage?shiftTab=byClient&calendarMonth=2026-10');
      expect(testState.router.back).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
    });

    it('does not navigate to management after access is lost during submit', async () => {
      const { result, rerender } = await saveAndReopen();
      act(() => {
        result.current.setServiceTime('1');
        result.current.setTravelExpenses({ staff: { method: 'car', amountYen: '0' } });
      });
      const saved = deferred<Awaited<ReturnType<typeof saveReport>>>();
      testState.confirm.mockResolvedValueOnce(true);
      vi.mocked(saveReport).mockReturnValueOnce(saved.promise);
      let submission!: Promise<void>;
      await act(async () => { submission = result.current.handleSubmit(); });
      expect(saveReport).toHaveBeenCalledTimes(2);
      testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'assigned' } };
      rerender();
      await act(async () => {
        saved.resolve({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false } });
        await submission;
      });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
    });

    it.each([['pending', 'handleApprove'], ['approved', 'handleRemand']] as const)(
      'returns to personal history without reports access when the reopened record changed to %s', async (status, handler) => {
        const { result } = await saveAndReopen(status);
        testState.confirm.mockResolvedValueOnce(true);
        vi.mocked(transitionReports).mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
        await act(async () => { await result.current[handler](); });
        expect(testState.router.replace).not.toHaveBeenCalled();
        expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/history');
      },
    );

    it.each(['shift', 'segment', 'draft key', 'user', 'organization', 'pending', 'revocation', 'remount'])(
      'does not carry a saved return across %s', async change => {
        let hook = await saveAndReopen(change);
        if (change === 'remount') {
          hook.unmount();
          hook = renderHook(() => useRecordForm());
          await waitFor(() => expect(hook.result.current.loading).toBe(false));
        }
        if (change === 'revocation') {
          testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'assigned' } };
          hook.rerender();
          testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
          hook.rerender();
        }
        act(() => hook.result.current.handleClose());
        expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/history');
        expect(testState.router.back).not.toHaveBeenCalled();
      },
    );
  });

  it.each(['organization changed', 'lookup failed'] as const)('rechecks the canonical route when the %s', async reason => {
    testState.search = 'shiftId=shift-1&draftKey=test-draft';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      shift_segments: [{ id: 'segment-1', start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T02:00:00Z' }],
    }, error: null }));
    if (reason === 'lookup failed') testState.lookupExistingShiftReport.mockResolvedValueOnce({ data: null, error: { message: 'fixture denied' } });
    const { result, rerender } = renderHook(() => useRecordForm());
    if (reason === 'organization changed') {
      await waitFor(() => expect(testState.router.replace).toHaveBeenCalledOnce());
      testState.workspace = { ...testState.workspace, currentOrg: { ...testState.workspace.currentOrg, id: 'organization-2' } };
    } else {
      await waitFor(() => expect(result.current.loadError).toBeTruthy());
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(loadReportAutosave).not.toHaveBeenCalled();
      expect(result.current.currentReportId).toBeNull();
    }
    testState.existingShiftReportId = 'report-a';
    const response = report('report-a', '2026-07-19T09:00:00Z');
    testState.reports.get('report-a')!.resolve({ ...response, data: { ...response.data, shift_id: 'shift-1', segment_id: 'segment-1' } });
    if (reason === 'organization changed') {
      testState.search = 'shiftId=shift-1&segmentId=segment-1&draftKey=test-draft';
      rerender();
    } else {
      act(() => result.current.retryLoad());
    }
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.requestedShifts).toEqual(['shift-1', 'shift-1']);
    expect(testState.lookupExistingShiftReport).toHaveBeenCalledTimes(2);
    expect(result.current.currentReportId).toBe('report-a');
    expect(auditReportView).toHaveBeenCalledWith(testState.workspace.currentOrg.id, 'report-a');
  });

  it('opens an existing single-segment report without navigating to an intermediate form', async () => {
    // The record entry list passes only shiftId + draftKey before the segment is resolved.
    testState.search = 'shiftId=shift-1&draftKey=test-draft';
    const lookup = deferred<{ data: { id: string }; error: null }>();
    testState.lookupExistingShiftReport.mockReturnValueOnce(lookup.promise);
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      shift_segments: [{ id: 'segment-1', start_at: '2026-07-19T09:00:00Z', end_at: '2026-07-19T10:00:00Z' }],
    }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.lookupExistingShiftReport).toHaveBeenCalledTimes(1));
    expect(testState.router.replace).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(true);

    const response = report('report-a', '2026-07-19T09:00:00Z');
    const existing = { ...response, data: { ...response.data, shift_id: 'shift-1', segment_id: 'segment-1', current_version: 7 } };
    await act(async () => {
      lookup.resolve({ data: { id: 'report-a' }, error: null });
      testState.reports.get('report-a')!.resolve(existing);
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record/client-1?reportId=report-a&shiftId=shift-1&segmentId=segment-1&draftKey=test-draft');
    expect(result.current.selectedSegmentId).toBe('segment-1');
    expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a');
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-8', version: 8, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reportId: 'report-a', expectedVersion: 7, segmentId: 'segment-1' }));
  });

  it('loads the existing report for a shift segment and preserves its content version on save', async () => {
    testState.search = 'shiftId=shift-1&segmentId=segment-1&draftKey=test-draft';
    testState.existingShiftReportId = 'report-a';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1', start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T02:00:00Z', shift_staffs: [],
      shift_segments: [{ id: 'segment-1', start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T02:00:00Z' }],
    }, error: null }));
    const response = report('report-a', '2026-07-20T12:00:00Z');
    response.data.current_version = 7;
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve({
      data: { ...response.data, shift_id: 'shift-1', segment_id: 'segment-1' }, error: null,
    }); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.currentReportId).toBe('report-a');
    expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a');
    expect(testState.router.replace).toHaveBeenCalledWith('/app/record/client-1?reportId=report-a&shiftId=shift-1&segmentId=segment-1&draftKey=test-draft');
    vi.mocked(saveReport).mockResolvedValue({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-8', version: 8, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 7 }));
  });

  it.runIf(process.env.SHIFT_MONTH_PROBE === '1')('measures the personal shift month in the new record form', async () => {
    testState.search = 'shiftId=early&draftKey=test-draft';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1', start_at: '2026-12-31T15:10:00Z', end_at: '2026-12-31T16:10:00Z',
      shift_staffs: [], shift_segments: [],
    }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadError).toBeFalsy();
    expect(result.current.startDateTime).toBeTruthy();
    console.info(JSON.stringify({ startDateTime: result.current.startDateTime, endDateTime: result.current.endDateTime }));
    expect(saveReport).not.toHaveBeenCalled();
  });
  it.each(['test-draft', 'other'])('uses the personal shift return only for the same draft (%s)', async key => {
    rememberPersonalShift({ userId: 'user-1', organizationId: 'organization-1', shiftId: 'shift-1',
      clientId: 'client-1', draftKey: key, month: '2026-10', mode: 'list', dateLabel: '10月22日', calendarView: 'dayGridMonth' });
    try {
      testState.search = 'shiftId=shift-1&draftKey=test-draft';
      testState.tableResults.set('shifts', Promise.resolve({ data: {
        client_id: 'client-1', start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T03:00:00Z',
        shift_staffs: [], shift_segments: [],
      }, error: null }));
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.handleClose());
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith(key === 'test-draft' ? '/app/shifts/my' : '/app/record');
    } finally {
      clearPersonalShift();
    }
  });

  it.each(['segment', 'month'])('keeps the personal shift return across a %s choice', async choice => {
    rememberPersonalShift({ userId: 'user-1', organizationId: 'organization-1', shiftId: 'shift-1',
      clientId: 'client-1', draftKey: 'test-draft', month: '2026-10', mode: 'list', dateLabel: '10月22日', calendarView: 'dayGridMonth' });
    try {
      testState.search = 'shiftId=shift-1&draftKey=test-draft';
      testState.lookupExistingShiftReport.mockResolvedValue({ data: choice === 'month' ? [] : null, error: null });
      testState.tableResults.set('shifts', Promise.resolve({ data: {
        client_id: 'client-1', start_at: new Date(2026, 9, 31, 23).toISOString(), end_at: new Date(2026, 10, 1, 1).toISOString(),
        shift_staffs: [], shift_segments: [],
      }, error: null }));
      if (choice === 'segment') {
        testState.tableResults.set('shifts', Promise.resolve({ data: {
          client_id: 'client-1',
          start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T03:00:00Z', shift_staffs: [],
          shift_segments: ['segment-2', 'segment-1'].map((id, index) => ({ id, start_at: `2026-10-22T0${2-index}:00:00Z`, end_at: '2026-10-22T03:00:00Z' })),
        }, error: null }));
      }
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => choice === 'month' ? result.current.handlePartChange('part2') : result.current.handleSegmentChange('segment-1'));
      testState.search = testState.router.replace.mock.calls.at(-1)![0].split('?')[1];
      expect(new URLSearchParams(testState.search).get('draftKey')).not.toBe('test-draft');
      testState.router.replace.mockClear();
      rerender();
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.handleClose());
      expect(testState.router.replace).toHaveBeenCalledWith('/app/shifts/my');
    } finally {
      clearPersonalShift();
    }
  });

  it('requires choosing a segment when a new shift has several segments', async () => {
    testState.search = 'shiftId=shift-1&draftKey=test-draft';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      start_at: '2026-10-22T01:00:00Z', end_at: '2026-10-22T03:00:00Z', shift_staffs: [],
      shift_segments: ['segment-2', 'segment-1'].map((id, index) => ({ id, start_at: `2026-10-22T0${2-index}:00:00Z`, end_at: '2026-10-22T03:00:00Z' })),
    }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.requiresSegmentSelection).toBe(true);
    expect(result.current.shiftSegments.map(segment => segment.id)).toEqual(['segment-1', 'segment-2']);
    expect(result.current.currentStatus).toBe('draft');
    expect(testState.router.replace).not.toHaveBeenCalled();
  });

  describe('month portion lookup', () => {
    const start = new Date(2026, 9, 31, 23).toISOString();
    const boundary = new Date(2026, 10, 1).toISOString();
    const second = { id: 'report-b', start_at: boundary, segment_id: null };
    beforeEach(() => {
      vi.mocked(saveReportAutosave).mockResolvedValue({ ok: true, data: { saved: true, stale: false, savedAt: null } });
      testState.lookupExistingShiftReport.mockResolvedValue({ data: [], error: null });
      testState.search = 'shiftId=shift-1&draftKey=test-draft';
      testState.tableResults.set('shifts', Promise.resolve({ data: {
        client_id: 'client-1', start_at: start, end_at: new Date(2026, 10, 1, 1).toISOString(),
        shift_staffs: [{ staff_id: 'staff', staffs: { name: 'Staff' } }], shift_segments: [],
      }, error: null }));
    });

    function handOff(rerender: () => void, method: 'replace' | 'push' = 'replace') {
      const url = new URL(testState.router[method].mock.calls.at(-1)![0], 'https://example.invalid');
      testState.search = url.search.slice(1);
      rerender();
      return url.searchParams;
    }

    function renderWithMenu() {
      const menu = createRecordMenuGuard();
      const hook = renderHook(() => useRecordForm(), {
        wrapper: ({ children }: { children: ReactNode }) =>
          <RecordMenuGuardContext.Provider value={menu}>{children}</RecordMenuGuardContext.Provider>,
      });
      return { ...hook, menu };
    }

    it.each(['discard', 'save', 'cancel'] as const)('protects a new edit before debounce on menu navigation: %s', async choice => {
      const { result, menu, unmount } = renderWithMenu();
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      expect(menu.shouldBlock('/app/history')).toBe(false);
      act(() => result.current.handleAnswerChange('note', '未保存の合成入力'));
      expect(menu.hasPendingRecord()).toBe(true);
      expect(result.current.openCloseDialog).toBe(false);
      act(() => { expect(menu.shouldBlock('/app/history')).toBe(true); });
      expect(result.current.openCloseDialog).toBe(true);
      expect(saveReportAutosave).not.toHaveBeenCalled();
      expect(saveReport).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
      if (choice === 'cancel') {
        act(() => result.current.setOpenCloseDialog(false));
        expect(result.current.answers.note).toBe('未保存の合成入力');
        act(() => result.current.handleClose());
        act(() => result.current.handleDialogDiscard());
        expect(testState.router.back).not.toHaveBeenCalled();
        expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record');
        expect(testState.router.push).not.toHaveBeenCalled();
      } else {
        if (choice === 'save') {
          vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
            reportId: 'report-a', version: 1, success: true, revisionId: 'revision', replayed: false,
          } });
          await act(async () => { await result.current.handleDialogSaveDraft(); });
        } else act(() => result.current.handleDialogDiscard());
        expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/history');
        expect(testState.router.back).not.toHaveBeenCalled();
        expect(saveReport).toHaveBeenCalledTimes(choice === 'save' ? 1 : 0);
      }
      unmount();
      expect(menu.shouldBlock('/app/history')).toBe(false);
    });

    it.each(['cancel', 'discard', 'save'] as const)('respects %s before switching workspace', async choice => {
      const { result, menu } = renderWithMenu();
      const resume = vi.fn();
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      act(() => result.current.handleAnswerChange('note', '事業所Aで入力'));
      act(() => { expect(menu.shouldBlock(resume)).toBe(true); });
      expect(result.current.openCloseDialog).toBe(true);
      expect(resume).not.toHaveBeenCalled();
      if (choice === 'cancel') {
        act(() => result.current.setOpenCloseDialog(false));
        expect(result.current.answers.note).toBe('事業所Aで入力');
        act(() => result.current.handleClose());
        act(() => result.current.handleDialogDiscard());
        expect(resume).not.toHaveBeenCalled();
      } else {
        if (choice === 'save') {
          vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
            reportId: 'report-a', version: 1, success: true, revisionId: 'revision', replayed: false,
          } });
          await act(async () => { await result.current.handleDialogSaveDraft(); });
          expect(saveReport).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'organization-1' }));
        } else act(() => result.current.handleDialogDiscard());
        expect(resume).toHaveBeenCalledOnce();
        expect(testState.router.replace).not.toHaveBeenCalled();
      }
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.router.back).not.toHaveBeenCalled();
      expect(saveReport).toHaveBeenCalledTimes(choice === 'save' ? 1 : 0);
    });

    it('blocks a second menu navigation while a permission refresh reloads a saving form', async () => {
      testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
      const { result, menu, rerender } = renderWithMenu();
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      act(() => result.current.handleAnswerChange('note', '未保存の合成入力'));
      act(() => { expect(menu.shouldBlock('/app/reports?status=unapproved')).toBe(true); });
      const saved = deferred<Awaited<ReturnType<typeof saveReport>>>();
      vi.mocked(saveReport).mockReturnValueOnce(saved.promise);
      let completion!: Promise<void>;
      await act(async () => { completion = result.current.handleDialogSaveDraft(); });
      expect(saveReport).toHaveBeenCalledOnce();
      expect(menu.shouldBlock('/app/history')).toBe(true);
      testState.workspace.currentOrg = { ...testState.workspace.currentOrg, effectivePermissions: { management: { reports: false } } };
      rerender();
      expect(result.current.loading).toBe(true);
      expect(menu.shouldBlock('/app/history')).toBe(true);
      expect(menu.hasPendingRecord()).toBe(true);
      await act(async () => {
        saved.resolve({ ok: true, data: { reportId: 'report-new', version: 1, success: true, revisionId: 'revision', replayed: false } });
        await completion;
      });
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record');
      expect(menu.hasPendingRecord()).toBe(false);
    });

    it('navigates once to the selected list after saving an unlinked new record', async () => {
      testState.search = 'draftKey=test-draft';
      const { result, menu } = renderWithMenu();
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.isSpanningMonth).toBe(false);
      expect(result.current.currentReportId).toBeNull();
      act(() => result.current.handleAnswerChange('note', '単月の新規入力'));
      act(() => { menu.shouldBlock('/app/reports?status=unapproved'); });
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        reportId: 'report-new', version: 1, success: true, revisionId: 'revision', replayed: false,
      } });
      await act(async () => { await result.current.handleDialogSaveDraft(); });
      expect(saveReport).toHaveBeenCalledOnce();
      expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/reports?status=unapproved');
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.back).not.toHaveBeenCalled();
    });

    it('allows an acknowledged private snapshot but protects the next edit before its debounce', async () => {
      const { result, menu } = renderWithMenu();
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      vi.useFakeTimers();
      try {
        act(() => result.current.handleAnswerChange('note', '保存対象'));
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        expect(result.current.autosaveState).toBe('saved');
        expect(menu.hasPendingRecord()).toBe(false);
        expect(menu.shouldBlock('/app/history')).toBe(false);
        act(() => result.current.handleAnswerChange('note', '次の入力'));
        act(() => { expect(menu.shouldBlock('/app/history')).toBe(true); });
        expect(result.current.openCloseDialog).toBe(true);
        expect(saveReportAutosave).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps menu navigation pending on a failed draft save without redirecting or retrying', async () => {
      const { result, menu } = renderWithMenu();
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      act(() => result.current.handleAnswerChange('note', '合成入力'));
      act(() => { menu.shouldBlock('/app/history'); });
      vi.mocked(saveReport).mockRejectedValueOnce(new Error('synthetic failure'));
      await act(async () => { await result.current.handleDialogSaveDraft(); });
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(result.current.openCloseDialog).toBe(true);
      expect(result.current.answers.note).toBe('合成入力');
      expect(saveReport).toHaveBeenCalledOnce();
      act(() => { menu.shouldBlock('/app/settings'); });
      act(() => result.current.handleDialogDiscard());
      expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/history');
    });

    async function editing() {
      const hook = renderHook(() => useRecordForm());
      await waitFor(() => expect(hook.result.current.isSpanningMonth).toBe(true));
      testState.lookupExistingShiftReport.mockClear();
      act(() => {
        hook.result.current.handleAnswerChange('note', '前半');
        hook.result.current.handleTravelExpenseChange('staff', { method: 'car', amountYen: '300' });
      });
      return hook;
    }

    it.each(['returned', 'thrown'])('retains unsaved input on %s error and allows a fresh lookup', async failure => {
      const { result, rerender } = await editing();
      testState.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
      if (failure === 'returned') testState.lookupExistingShiftReport.mockResolvedValueOnce({ data: null, error: { message: 'private' } });
      else testState.lookupExistingShiftReport.mockRejectedValueOnce(new Error('private'));
      await act(async () => result.current.handlePartChange('part2'));
      expect(result.current).toMatchObject({
        answers: { note: '前半' }, travelExpenses: { staff: { amountYen: '300' } },
        selectedPart: 'part1', isDirty: true, startDateTime: '2026-10-31T23:00', submitting: false,
      });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.showToast).toHaveBeenCalledWith('切り替え先の記録を確認できませんでした。もう一度お試しください。', 'error');
      expect(discardReportAutosave).not.toHaveBeenCalled();
      expect(saveReportAutosave).not.toHaveBeenCalled();
      await act(async () => result.current.handlePartChange('part2'));
      expect(testState.lookupExistingShiftReport).toHaveBeenCalledTimes(2);
      expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        reportId: null, draftKey: 'test-draft', autosaveRevision: 1,
        payload: expect.objectContaining({ shiftTarget: 'shift-1:part1', answers: { note: '前半' } }),
      }));
      expect(result.current.answers).toEqual({ note: '前半' });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).toHaveBeenCalledOnce();
      const params = handOff(rerender, 'push');
      expect(params.get('draftKey')).not.toBe('test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current).toMatchObject({ selectedPart: 'part2', isDirty: false, answers: {}, startDateTime: '2026-11-01T00:00' });
    });

    it('keeps the source in history only after the current edit is acknowledged', async () => {
      const { result } = await editing();
      const pending = deferred<Awaited<ReturnType<typeof saveReportAutosave>>>();
      vi.mocked(saveReportAutosave).mockReturnValueOnce(pending.promise);
      testState.confirm.mockResolvedValueOnce(true);
      let change!: Promise<void>;
      await act(async () => { change = result.current.handlePartChange('part2'); });
      expect(saveReportAutosave).toHaveBeenCalledOnce();
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.router.replace).not.toHaveBeenCalled();
      await act(async () => {
        pending.resolve({ ok: true, data: { saved: true, stale: false, savedAt: null } });
        await change;
      });
      expect(testState.router.push).toHaveBeenCalledOnce();
      expect(testState.router.push.mock.calls[0][0]).not.toContain('test-draft');
      expect(testState.router.replace).not.toHaveBeenCalled();
    });

    it('preserves input on a failed autosave even after confirmation and lookup', async () => {
      const { result } = await editing();
      testState.confirm.mockResolvedValueOnce(true);
      vi.mocked(saveReportAutosave).mockRejectedValueOnce(new Error('lost response'));
      await act(async () => result.current.handlePartChange('part2'));
      expect(result.current).toMatchObject({ selectedPart: 'part1', answers: { note: '前半' }, isDirty: true });
      expect(result.current.actionError).toContain('月を切り替えませんでした');
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(saveReportAutosave).toHaveBeenCalledOnce();
      expect(discardReportAutosave).not.toHaveBeenCalled();
    });

    it('locks before confirmation and preserves edits made while the lookup is pending', async () => {
      const { result } = await editing();
      const lookup = deferred<{ data: null; error: null }>();
      testState.lookupExistingShiftReport.mockReturnValueOnce(lookup.promise);
      testState.confirm.mockResolvedValueOnce(true);
      let request!: Promise<void>;
      await act(async () => {
        request = result.current.handlePartChange('part2');
        await result.current.handlePartChange('part2');
      });
      expect(testState.confirm).toHaveBeenCalledTimes(1);
      expect(testState.lookupExistingShiftReport).toHaveBeenCalledTimes(1);
      expect(result.current).toMatchObject({ isDirty: true, selectedPart: 'part1' });
      act(() => result.current.handleAnswerChange('note', '追記'));
      await act(async () => { lookup.resolve({ data: null, error: null }); await request; });
      expect(result.current).toMatchObject({ answers: { note: '追記' }, isDirty: true, selectedPart: 'part1' });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
    });

    it('skips lookup on cancellation and opens a saved second portion only after confirmation', async () => {
      const { result, rerender } = await editing();
      testState.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      await act(async () => result.current.handlePartChange('part2'));
      expect(testState.lookupExistingShiftReport).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({ selectedPart: 'part1', isDirty: true });
      testState.lookupExistingShiftReport.mockResolvedValueOnce({ data: [second], error: null });
      await act(async () => result.current.handlePartChange('part2'));
      expect(testState.lookupExistingShiftReport).toHaveBeenCalledTimes(1);
      const { data } = report('report-b', boundary);
      testState.reports.get('report-b')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).toHaveBeenCalledOnce();
      const params = handOff(rerender, 'push');
      expect(Object.fromEntries(params)).toEqual({ reportId: 'report-b', shiftId: 'shift-1', part: 'part2', draftKey: expect.any(String) });
      expect(params.get('draftKey')).not.toBe('test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.answers).toEqual({ note: 'report-b' });
      expect(auditReportView).toHaveBeenCalledExactlyOnceWith('organization-1', 'report-b');
      expect(result.current).toMatchObject({ selectedPart: 'part2', currentReportId: 'report-b', isDirty: false });
    });

    it('traverses to the preserved first portion instead of duplicating it on clean return', async () => {
      const source = { id: 'first', key: 'first-key', index: 0, sameDocument: true,
        url: location.origin + '/app/record/client-1?' + testState.search };
      const traverseTo = vi.fn(() => ({ finished: Promise.resolve() }));
      const navigation = { currentEntry: source, entries: () => [source], traverseTo };
      vi.stubGlobal('navigation', navigation);
      try {
        const { result, rerender } = await editing();
        testState.confirm.mockResolvedValueOnce(true);
        await act(async () => result.current.handlePartChange('part2'));
        handOff(rerender, 'push');
        navigation.currentEntry = { ...source, id: 'second', key: 'second-key', index: 1,
          url: location.origin + '/app/record/client-1?' + testState.search };
        await waitFor(() => expect(result.current.loading).toBe(false));
        await act(async () => result.current.handlePartChange('part1'));
        expect(traverseTo).toHaveBeenCalledExactlyOnceWith('first-key');
        expect(testState.router.replace).not.toHaveBeenCalled();
        expect(saveReportAutosave).toHaveBeenCalledTimes(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('uses different keys per portion and restores the first key when returning from a new second portion', async () => {
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => result.current.handlePartChange('part2'));
      expect(testState.router.push).not.toHaveBeenCalled();
      const secondKey = handOff(rerender).get('draftKey');
      expect(secondKey).toBeTruthy();
      expect(secondKey).not.toBe('test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.selectedPart).toBe('part2');
      expect(result.current.startDateTime).toBe('2026-11-01T00:00');
      expect(result.current.endDateTime).toBe('2026-11-01T01:00');
      await act(async () => result.current.handlePartChange('part1'));
      expect(handOff(rerender).get('draftKey')).toBe('test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.selectedPart).toBe('part1');
      await act(async () => result.current.handlePartChange('part2'));
      expect(handOff(rerender).get('draftKey')).toBe(secondKey);
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(vi.mocked(loadReportAutosave).mock.calls.map(([,key]) => key)).toEqual(['test-draft',secondKey,'test-draft',secondKey]);
      expect(testState.confirm).not.toHaveBeenCalled();
      expect(saveReport).not.toHaveBeenCalled();
      expect(discardReportAutosave).not.toHaveBeenCalled();
    });

    it('does not reuse the previous key after an independent URL replaces the second draft', async () => {
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => result.current.handlePartChange('part2'));
      const next = handOff(rerender);
      await waitFor(() => expect(result.current.loading).toBe(false));
      const secondKey = next.get('draftKey');
      next.set('draftKey', 'independent');
      testState.search = next.toString();
      rerender();
      await waitFor(() => expect(result.current.loading).toBe(false));
      await act(async () => result.current.handlePartChange('part1'));
      const fresh = handOff(rerender);
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(fresh.get('part')).toBe('part1');
      expect(fresh.get('draftKey')).toBeTruthy();
      expect(['test-draft', secondKey, 'independent']).not.toContain(fresh.get('draftKey'));
    });

    it.each([
      ['new', 'close'], ['new', 'submit'],
      ['moved', 'close'], ['moved', 'submit'],
    ] as const)('navigates only once after a %s month portion save and %s', async (source, destination) => {
      if (source === 'moved') {
        testState.tableResults.set('report_actual_staffs', Promise.resolve({
          data: [{ staff_id: 'staff', staff_role_id: null, staff: { name: 'Staff' } }], error: null,
        }));
        testState.search += '&reportId=report-a&part=part1';
        const { data } = report('report-a', start);
        testState.reports.get('report-a')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      }
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => {
        if (source === 'moved') {
          result.current.handleChange(result.current.setStartDateTime, '2026-11-01T00:00');
          result.current.handleChange(result.current.setEndDateTime, '2026-11-01T01:00');
          result.current.setServiceTime('1');
        }
        result.current.setTravelExpenses({ staff: { method: 'car', amountYen: '0' } });
        result.current.handleAnswerChange('note', '月末の入力');
      });
      if (destination === 'close') act(() => result.current.handleClose());
      else testState.confirm.mockResolvedValueOnce(true);
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        reportId: 'report-a', version: source === 'new' ? 1 : 2, success: true, revisionId: 'revision', replayed: false,
      } });
      await act(async () => {
        if (destination === 'close') await result.current.handleDialogSaveDraft();
        else await result.current.handleSubmit();
      });
      expect(result.current.errors).toEqual({});
      expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        reportId: source === 'new' ? null : 'report-a', shiftId: 'shift-1',
        startAt: source === 'new' ? start : boundary, status: destination === 'close' ? 'draft' : 'pending',
      }));
      if (destination === 'close') expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith(source === 'new' ? '/app/record' : '/app/history');
      else expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.back).not.toHaveBeenCalled();
      expect(testState.confirm).toHaveBeenCalledTimes(destination === 'close' ? 0 : 1);
      if (destination === 'submit') expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
      else expect(testState.router.push).not.toHaveBeenCalled();
    });

    it('keeps the original calendar month after a saved month portion is reopened', async () => {
      testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
      testState.search += '&shiftTab=byStaff&month=2026-12&calendarMonth=2026-10';
      const { result, rerender } = await editing();
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        success: true, reportId: 'report-a', revisionId: 'revision', version: 1, replayed: false,
      } });
      await act(async () => { await result.current.handleDraftSave(); });
      const saved = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ ...saved, data: { ...saved.data, shift_id: 'shift-1' } });
      expect(handOff(rerender).toString()).toBe('reportId=report-a&shiftId=shift-1&draftKey=test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.isSpanningMonth).toBe(true);
      act(() => result.current.handleClose());
      expect(testState.router.replace).toHaveBeenLastCalledWith('/app/shifts/manage?shiftTab=byStaff&month=2026-12&calendarMonth=2026-10');
    });

    it('keeps only the authorized display context when switching to a new month portion', async () => {
      testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
      testState.search += '&shiftTab=byClient&calendarMonth=2026-10&staffId=ignored';
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      await act(async () => result.current.handlePartChange('part2'));
      const query = new URL(testState.router.replace.mock.calls.at(-1)![0], 'https://example.invalid').searchParams;
      expect(query.get('shiftTab')).toBe('byClient');
      expect(query.get('calendarMonth')).toBe('2026-10');
      expect(query.has('staffId')).toBe(false);
    });

    it.each(['submit', 'draft', 'discard'])('returns new shift entries to the authorized month once after %s', async exit => {
      testState.workspace.currentOrg.effectivePermissions = { shifts: { view: 'all' } };
      testState.search += '&shiftTab=byStaff&month=2026-12&calendarMonth=2026-10&returnTo=https://example.invalid';
      const { result } = await editing();
      if (exit === 'submit') testState.confirm.mockResolvedValueOnce(true);
      if (exit !== 'discard') vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        reportId: 'report-a', version: 1, success: true, revisionId: 'revision', replayed: false,
      } });
      if (exit !== 'submit') act(() => result.current.handleClose());
      await act(async () => {
        if (exit === 'submit') await result.current.handleSubmit();
        else if (exit === 'draft') await result.current.handleDialogSaveDraft();
        else result.current.handleDialogDiscard();
      });
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/shifts/manage?shiftTab=byStaff&month=2026-12&calendarMonth=2026-10');
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.router.back).not.toHaveBeenCalled();
      expect(saveReport).toHaveBeenCalledTimes(exit === 'discard' ? 0 : 1);
    });

    it('ignores a management return when the worker lacks organization-wide access', async () => {
      testState.search += '&shiftTab=byStaff&month=2026-12';
      const { result } = await editing();
      act(() => result.current.handleClose());
      act(() => result.current.handleDialogDiscard());
      expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/record');
      expect(testState.router.back).not.toHaveBeenCalled();
    });

    it('retains month input on cancelled submit and failed save before closing', async () => {
      const { result } = await editing();
      testState.confirm.mockResolvedValueOnce(false);
      await act(async () => { await result.current.handleSubmit(); });
      expect(testState.confirm).toHaveBeenCalledOnce();
      expect(saveReport).not.toHaveBeenCalled();
      act(() => result.current.handleClose());
      vi.mocked(saveReport).mockRejectedValueOnce(new Error('synthetic failure'));
      await act(async () => { await result.current.handleDialogSaveDraft(); });
      expect(saveReport).toHaveBeenCalledOnce();
      expect(result.current).toMatchObject({
        answers: { note: '前半' }, isDirty: true, openCloseDialog: true, selectedPart: 'part1', currentReportId: null,
      });
      expect(discardReportAutosave).not.toHaveBeenCalled();
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(testState.router.back).not.toHaveBeenCalled();
    });

    it('uses the saved portion when an existing draft start moves across the month boundary', async () => {
      testState.search += '&reportId=report-a&part=part1';
      const { data } = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => {
        result.current.handleChange(result.current.setStartDateTime, '2026-11-01T00:00');
        result.current.handleChange(result.current.setEndDateTime, '2026-11-01T01:00');
      });
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        reportId: 'report-a', version: 2, success: true, revisionId: 'revision-2', replayed: false,
      } });
      await act(async () => { await result.current.handleDraftSave(); });
      expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        shiftId: 'shift-1', reportId: 'report-a', expectedVersion: 1, startAt: boundary,
      }));
      expect(testState.router.replace).toHaveBeenCalledOnce();
      const moved = { ...report('report-a', boundary).data, current_version: 2, shift_id: 'shift-1' };
      const updated = deferred<{ data: Record<string, unknown> | null; error: null }>();
      updated.resolve({ data: moved, error: null });
      testState.reports.set('report-a', updated);
      const params = handOff(rerender);
      expect(params.get('part')).toBe('part2');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.selectedPart).toBe('part2');
      expect(result.current.currentReportId).toBe('report-a');
    });

    it('rejects a canonical report URL pointing at a different shift', async () => {
      testState.search = 'reportId=report-a&shiftId=other-shift&part=part1&draftKey=test-draft';
      const { data } = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loadError).toBeTruthy());
      expect(result.current.answers).toEqual({});
      expect(loadReportAutosave).not.toHaveBeenCalled();
      expect(saveReport).not.toHaveBeenCalled();
    });

    it('retains the shift after the first draft save and reads the other portion as a new record', async () => {
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => { result.current.handleAnswerChange('note', '前半を保存'); });
      vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
        reportId: 'report-a', version: 1, success: true, revisionId: 'revision-1', replayed: false,
      } });
      await act(async () => { await result.current.handleDraftSave(); });
      expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        shiftId: 'shift-1', expectedVersion: 0, status: 'draft', startAt: start, endAt: boundary,
      }));
      const { data } = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      const first = handOff(rerender);
      expect(Object.fromEntries(first)).toEqual({ reportId: 'report-a', shiftId: 'shift-1', draftKey: 'test-draft' });
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.currentReportId).toBe('report-a');
      testState.lookupExistingShiftReport.mockResolvedValue({ data: [{ id: 'report-a', start_at: start, segment_id: null }], error: null });
      await act(async () => result.current.handlePartChange('part2'));
      const other = handOff(rerender);
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(other.has('reportId')).toBe(false);
      expect(other.get('draftKey')).not.toBe(first.get('draftKey'));
      expect(result.current).toMatchObject({
        selectedPart: 'part2', currentReportId: null, answers: {}, startDateTime: '2026-11-01T00:00', serviceTime: '1',
      });
      await act(async () => result.current.handlePartChange('part1'));
      expect(handOff(rerender).get('draftKey')).toBe('test-draft');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.currentReportId).toBe('report-a');
      expect(auditReportView).toHaveBeenCalledTimes(2);
      expect(testState.confirm).not.toHaveBeenCalled();
    });

    it('can switch from a legacy report URL without copying its note or its report ID', async () => {
      testState.search = 'reportId=report-a&draftKey=first';
      const { data } = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ data: { ...data, shift_id: 'shift-1' }, error: null });
      const { result, rerender } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.answers).toEqual({ note: 'report-a' });
      testState.lookupExistingShiftReport.mockResolvedValue({
        data: [{ id: 'report-a', start_at: start, segment_id: null }], error: null,
      });
      await act(async () => result.current.handlePartChange('part2'));
      const params = handOff(rerender);
      expect(params.get('shiftId')).toBe('shift-1');
      expect(params.has('reportId')).toBe(false);
      expect(params.get('draftKey')).not.toBe('first');
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current).toMatchObject({ selectedPart: 'part2', currentReportId: null, answers: {}, isDirty: false });
      expect(auditReportView).toHaveBeenCalledExactlyOnceWith('organization-1','report-a');
    });

    it('keeps the original input when the other portion has duplicate records', async () => {
      const { result } = await editing();
      testState.confirm.mockResolvedValueOnce(true);
      testState.lookupExistingShiftReport.mockResolvedValueOnce({ data: [second,{...second,id:'duplicate'}], error: null });
      await act(async () => result.current.handlePartChange('part2'));
      expect(result.current).toMatchObject({ isDirty: true, selectedPart: 'part1', answers: { note: '前半' } });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
    });

    it('ignores a late existing report after navigation', async () => {
      const { result, rerender } = await editing();
      const lookup = deferred<{ data: { id: string }; error: null }>();
      testState.lookupExistingShiftReport.mockReturnValueOnce(lookup.promise);
      testState.confirm.mockResolvedValueOnce(true);
      let request!: Promise<void>;
      await act(async () => { request = result.current.handlePartChange('part2'); });
      testState.search = 'reportId=report-b&draftKey=other';
      rerender();
      await act(async () => {
        testState.reports.get('report-b')!.resolve(report('report-b', start));
        lookup.resolve({ data: { id: 'old' }, error: null });
        await request;
      });
      await waitFor(() => expect(result.current.currentReportId).toBe('report-b'));
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
    });

    it.each(['draft', 'approved'])('retains the %s report on lookup failure', async status => {
      testState.search += '&reportId=report-a';
      const { data } = report('report-a', start);
      testState.reports.get('report-a')!.resolve({ data: { ...data, status, shift_id: 'shift-1' }, error: null });
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(result.current.isSpanningMonth).toBe(true));
      testState.lookupExistingShiftReport.mockResolvedValueOnce({ data: null, error: { message: 'private' } });
      await act(async () => result.current.handlePartChange('part2'));
      expect(result.current).toMatchObject({ currentReportId: 'report-a', currentStatus: status,
        isReadOnly: status === 'approved', selectedPart: 'part1', answers: { note: 'report-a' } });
      expect(testState.router.replace).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
    });
  });

  it('keeps the first month portion for a shift spanning a month boundary', async () => {
    testState.search = 'shiftId=shift-1&draftKey=test-draft';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1', start_at: new Date(2026, 9, 31, 23).toISOString(), end_at: new Date(2026, 10, 1, 1).toISOString(),
      shift_staffs: [{ staff_id: 'staff', staffs: { name: 'Staff' } }], shift_segments: [],
    }, error: null }));
    testState.lookupExistingShiftReport.mockResolvedValue({ data: [], error: null });
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isSpanningMonth).toBe(true);
    expect(result.current.selectedPart).toBe('part1');
    expect(result.current.endDateTime).toBe('2026-11-01T00:00');
    expect(result.current.serviceTime).toBe('1');
    expect(result.current.selectedHelpers).toEqual(['Staff']);
  });

  it('ignores a pending shift response after navigating to another report', async () => {
    testState.search = 'shiftId=shift-1&draftKey=test-draft';
    const shift = deferred<{ data: unknown; error: null }>();
    testState.tableResults.set('shifts', shift.promise);
    const { result, rerender } = renderHook(() => useRecordForm());
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();
    await act(async () => { testState.reports.get('report-b')!.resolve(report('report-b', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { shift.resolve({ data: { shift_segments: [{ id: 'old-segment' }] }, error: null }); });
    expect(result.current.currentReportId).toBe('report-b');
    expect(result.current.shiftSegments).toEqual([]);
    expect(testState.router.replace).not.toHaveBeenCalled();
  });

  it('requires the body audit but does not wait for slow images', async () => {
    const audit = deferred<{ ok: true; data: undefined }>();
    const images = deferred<{ ok: true; data: { id: string; url: string }[] }>();
    vi.mocked(auditReportView).mockReturnValue(audit.promise);
    vi.mocked(getReportImages).mockReturnValue(images.promise);
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(auditReportView).toHaveBeenCalled());
    expect(result.current.loading).toBe(true);
    expect(result.current.answers).toEqual({});
    expect(getReportImages).not.toHaveBeenCalled();
    await act(async () => { audit.resolve({ ok: true, data: undefined }); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.answers.note).toBe('report-a');
    expect(result.current.imagesLoading).toBe(true);
    await act(async () => { images.resolve({ ok: true, data: [{ id: 'image-a', url: 'https://example.invalid/a' }] }); });
    await waitFor(() => expect(result.current.imagesLoading).toBe(false));
    expect(result.current.images).toHaveLength(1);
  });

  it.each([{ staff: { name: 'Staff' } }, { staff: [{ name: 'Staff' }] }])('preserves legacy staff names and a single staff travel cost for relation $staff', async ({ staff }) => {
    testState.tableResults.set('report_actual_staffs', Promise.resolve({ data: [{ staff_id: 'staff', staff_role_id: 'role', staff }], error: null }));
    testState.tableResults.set('report_values', Promise.resolve({ data: { data: { note: 'legacy', service_time: '2', travel_time: '0.5', travel_cost_yen: 500 } }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.selectedHelpers).toEqual(['Staff']);
    expect(result.current.actualStaffs).toEqual([{ staff_id: 'staff', staff_role_id: 'role' }]);
    expect(result.current.travelExpenses).toEqual({ staff: { method: 'car', amountYen: '500' } });
    expect(result.current.serviceTime).toBe('2');
    expect(result.current.travelTime).toBe('0.5');
    expect(result.current.answers.note).toBe('legacy');
  });

  it('retains name-only legacy text without attributing it to a same-name roster ID', async () => {
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: 'Legacy Staff', user_id: null },
      { id: 'staff-b', name: 'Legacy Staff', user_id: null },
    ], error: null }));
    testState.tableResults.set('report_values', Promise.resolve({ data: { data: {
      _helpers: ['Legacy Staff'], travel_cost_yen: 999,
      travel_expenses: [{ staff_id: 'staff-a', method: 'public_transport', amount_yen: 0 }, { staff_id: 'staff-b', method: 'none', amount_yen: null }],
    } }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.selectedHelpers).toEqual(['Legacy Staff']);
    expect(result.current.unresolvedHelperNames).toEqual(['Legacy Staff']);
    expect(result.current.actualStaffs).toEqual([]);
    expect(result.current.travelExpenses).toEqual({
      'staff-a': { method: 'public_transport', amountYen: '0' }, 'staff-b': { method: 'none', amountYen: '' },
    });
  });

  it.each([
    { joined: { name: '現在の氏名' }, oldNames: ['旧記録の氏名'], unresolved: ['旧記録の氏名'] },
    { joined: null, oldNames: ['旧記録の氏名'], unresolved: ['旧記録の氏名'] },
    { joined: { name: '現在の氏名' }, oldNames: ['現在の氏名', '現在の氏名', '旧記録の氏名'], unresolved: ['現在の氏名', '旧記録の氏名'] },
  ])('keeps equal-count, unmatched or duplicate legacy names through draft save and reload: $oldNames ($joined)', async ({ joined, oldNames, unresolved }) => {
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: '現在の氏名', user_id: null },
      { id: 'staff-b', name: '旧記録の氏名', user_id: null },
    ], error: null }));
    testState.tableResults.set('report_actual_staffs', Promise.resolve({ data: [{ staff_id: 'staff-a', staff_role_id: 'role', staff: joined }], error: null }));
    testState.tableResults.set('report_values', Promise.resolve({ data: { data: { note: 'legacy', _helpers: oldNames, service_time: '2' } }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const actualStaffs = [{ staff_id: 'staff-a', staff_role_id: 'role' }];
    const preservedNames = ['現在の氏名', ...unresolved];
    expect(result.current.actualStaffs).toEqual(actualStaffs);
    expect(result.current.unresolvedHelperNames).toEqual(unresolved);
    expect(result.current.selectedHelpers).toEqual(preservedNames);

    act(() => result.current.handleAnswerChange('note', 'unrelated edit'));
    vi.mocked(saveReport).mockResolvedValue({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      actualStaffs, values: expect.objectContaining({ _helpers: preservedNames, note: 'unrelated edit' }),
    }));
    const savedValues = vi.mocked(saveReport).mock.calls[0][0].values;
    testState.tableResults.set('report_values', Promise.resolve({ data: { data: savedValues }, error: null }));
    act(() => result.current.retryLoad());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.answers.note).toBe('unrelated edit');
    expect(result.current.selectedHelpers).toEqual(preservedNames);
    expect(result.current.unresolvedHelperNames).toEqual(unresolved);
  });

  it('keeps a missing values row distinct from a query failure', async () => {
    testState.tableResults.set('report_values', Promise.resolve({ data: null, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.answers).toEqual({});
    expect(result.current.loadError).toBeNull();
    expect(auditReportView).toHaveBeenCalledWith('organization-1', 'report-a');
  });

  it('fails closed on audit failure and permits a complete retry', async () => {
    vi.mocked(auditReportView).mockRejectedValueOnce(new Error('audit unavailable'));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.loading).toBe(true);
    expect(result.current.answers).toEqual({});
    expect(getReportImages).not.toHaveBeenCalled();
    await act(async () => { result.current.retryLoad(); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadError).toBeNull();
    expect(auditReportView).toHaveBeenCalledTimes(2);
  });

  it('retries images independently without reloading or overwriting edited body data', async () => {
    vi.mocked(getReportImages).mockRejectedValueOnce(new Error('image unavailable'));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagesError).not.toBeNull());
    expect(result.current.loading).toBe(false);
    await act(async () => { result.current.handleAnswerChange('note', 'edited'); result.current.retryImages(); });
    await waitFor(() => expect(result.current.imagesError).toBeNull());
    expect(getReportImages).toHaveBeenCalledTimes(2);
    expect(auditReportView).toHaveBeenCalledTimes(1);
    expect(result.current.answers.note).toBe('edited');
    expect(testState.requestedReports).toEqual(['report-a']);
  });

  it('refreshes only images after upload and keeps unsaved answers', async () => {
    vi.mocked(uploadReportImage).mockResolvedValue({ ok: true, data: { success: true, imageId: 'new-image' } });
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(getReportImages).toHaveBeenCalledTimes(1));
    await act(async () => { result.current.handleAnswerChange('note', 'unsaved'); });
    await act(async () => { await result.current.handleImageUpload(syntheticUploadEvent()); });
    await waitFor(() => expect(getReportImages).toHaveBeenCalledTimes(2));
    expect(result.current.answers.note).toBe('unsaved');
    expect(result.current.isDirty).toBe(true);
    expect(testState.requestedReports).toEqual(['report-a']);
  });

  it.each(['typed response', 'response lost'])(
    'keeps editing state and only fetches the count automatically on an uncertain %s', async response => {
      if (response === 'typed response') {
        vi.mocked(uploadReportImage).mockResolvedValueOnce({
          ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN', message: 'fixture unconfirmed' },
        });
      } else {
        vi.mocked(uploadReportImage).mockRejectedValueOnce(new Error('fixture transport detail'));
      }
      vi.mocked(getReportImageUploadReviewCount).mockResolvedValueOnce({ ok: true, data: { count: 2 } });
      const { result } = renderHook(() => useRecordForm());
      await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
      await waitFor(() => expect(result.current.imagesLoading).toBe(false));
      await act(async () => {
        result.current.handleAnswerChange('note', 'unsaved');
        await result.current.handleImageUpload(syntheticUploadEvent());
      });
      expect(result.current.imageUploadReview).toMatchObject({ count: 2, galleryRequested: false });
      expect(result.current.imageUploadBlocked).toBe(true);
      expect(testState.showToast).toHaveBeenCalledExactlyOnceWith(
        '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。', 'warning',
      );
      expect(getReportImageUploadReviewCount).toHaveBeenCalledExactlyOnceWith('organization-1', 'report-a');
      expect(getReportImages).toHaveBeenCalledTimes(1);
      expect(auditReportView).toHaveBeenCalledTimes(1);
      expect(saveReport).not.toHaveBeenCalled();
      expect(testState.requestedReports).toEqual(['report-a']);
      expect(result.current.answers.note).toBe('unsaved');
      expect(result.current.isDirty).toBe(true);

      await act(async () => { await result.current.handleImageUpload(syntheticUploadEvent()); });
      expect(uploadReportImage).toHaveBeenCalledTimes(1);
      vi.mocked(getReportImages).mockResolvedValueOnce({ ok: true, data: [{ id: 'fixture-image', url: 'https://example.invalid/image' }] });
      await act(async () => { result.current.reviewUploadedImages(); });
      await waitFor(() => expect(result.current.imageUploadBlocked).toBe(false));
      expect(getReportImages).toHaveBeenCalledTimes(2);
      expect(result.current.images).toHaveLength(1);
      expect(uploadReportImage).toHaveBeenCalledTimes(1);
      expect(saveReport).not.toHaveBeenCalled();
      expect(result.current.answers.note).toBe('unsaved');
      expect(result.current.isDirty).toBe(true);
    },
  );

  it('retains the same opaque attempt across reloads and only unblocks on explicit confirmation of publication', async () => {
    vi.mocked(uploadReportImage).mockRejectedValueOnce(new Error('fixture lost response'));
    const original = renderHook(() => useRecordForm({ imageRecoveryEnabled: true }));
    const fixture = report('report-a', '2026-07-20T12:00:00Z');
    await act(async () => { testState.reports.get('report-a')!.resolve(fixture); });
    await waitFor(() => expect(original.result.current.imageUploadBlocked).toBe(false));
    await act(async () => { await original.result.current.handleImageUpload(syntheticUploadEvent()); });
    const attemptId = vi.mocked(uploadReportImage).mock.calls[0]?.[0].get('imageAttemptId');
    expect(attemptId).toMatch(/^[a-f0-9-]{36}$/);
    expect(original.result.current.imageUploadBlocked).toBe(true);
    expect(reconcileReportImageUpload).not.toHaveBeenCalled();
    expect(getReportImageUploadReviewCount).not.toHaveBeenCalled();
    original.unmount();

    const { result } = renderHook(() => useRecordForm({ imageRecoveryEnabled: true }));
    await waitFor(() => expect(result.current.imagePendingAttempt).toMatchObject({ id: attemptId, state: 'waiting' }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    vi.mocked(reconcileReportImageUpload).mockResolvedValueOnce({ ok: true, data: { status: 'waiting' } });
    await act(async () => {
      result.current.handleAnswerChange('note', 'unsaved');
      await result.current.confirmImageUpload();
      await result.current.handleImageUpload(syntheticUploadEvent());
    });
    expect(result.current.imageUploadBlocked).toBe(true);
    expect(uploadReportImage).toHaveBeenCalledTimes(1);
    vi.mocked(reconcileReportImageUpload).mockResolvedValueOnce({ ok: true, data: { status: 'published' } });
    await act(async () => { await result.current.confirmImageUpload(); });
    await waitFor(() => expect(result.current.imageUploadBlocked).toBe(false));
    expect(reconcileReportImageUpload).toHaveBeenNthCalledWith(1, 'organization-1', 'report-a', attemptId);
    expect(reconcileReportImageUpload).toHaveBeenNthCalledWith(2, 'organization-1', 'report-a', attemptId);
    expect(result.current.answers.note).toBe('unsaved');
    expect(result.current.isDirty).toBe(true);
  });

  it('keeps a retired warning without retaining the expired correlation or calling the server', async () => {
    const key = 'care-record:image-attempt:1:user-1:organization-1:report-a';
    window.sessionStorage.setItem(key, JSON.stringify({
      id: '00000000-0000-4000-8000-000000000123', startedAt: Date.now() - 11 * 60_000, state: 'waiting',
    }));
    const { result } = renderHook(() => useRecordForm({ imageRecoveryEnabled: true }));
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a','2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagePendingAttempt).toEqual({ state: 'expired' }));
    expect(window.sessionStorage.getItem(key)).toBe('{"state":"expired"}');
    await act(async () => { await result.current.confirmImageUpload(); });
    expect(reconcileReportImageUpload).not.toHaveBeenCalled();
    expect(result.current.imageUploadBlocked).toBe(true);
    testState.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await act(async () => { await result.current.dismissImageUploadAttempt(); });
    expect(result.current.imageUploadBlocked).toBe(true);
    await act(async () => { await result.current.dismissImageUploadAttempt(); });
    expect(result.current.imageUploadBlocked).toBe(false);
    expect(uploadReportImage).not.toHaveBeenCalled();
  });

  it('does not unblock image upload if neither the count nor the explicitly requested gallery loads', async () => {
    vi.mocked(uploadReportImage).mockResolvedValueOnce({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN', message: 'fixture unconfirmed' },
    });
    vi.mocked(getReportImageUploadReviewCount).mockRejectedValueOnce(new Error('fixture count unavailable'));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagesLoading).toBe(false));
    await act(async () => { await result.current.handleImageUpload(syntheticUploadEvent()); });
    expect(result.current.imageUploadReview).toMatchObject({ count: null, galleryRequested: false });
    expect(result.current.imageUploadBlocked).toBe(true);
    vi.mocked(getReportImages).mockRejectedValueOnce(new Error('fixture gallery unavailable'));
    await act(async () => { result.current.reviewUploadedImages(); });
    await waitFor(() => expect(result.current.imagesError).not.toBeNull());
    expect(result.current.imageUploadBlocked).toBe(true);
    expect(uploadReportImage).toHaveBeenCalledTimes(1);
    expect(saveReport).not.toHaveBeenCalled();
  });

  it('keeps an ordinary rejected image upload distinct without refreshing attachments', async () => {
    vi.mocked(uploadReportImage).mockResolvedValueOnce({
      ok: false, error: { code: 'VALIDATION_ERROR', message: '画像を確認してください' },
    });
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagesLoading).toBe(false));
    await act(async () => { await result.current.handleImageUpload(syntheticUploadEvent()); });
    expect(testState.showToast).toHaveBeenCalledExactlyOnceWith('画像を確認してください', 'error');
    expect(result.current.imageUploadReview).toBeNull();
    expect(result.current.imageUploadBlocked).toBe(false);
    expect(getReportImages).toHaveBeenCalledTimes(1);
    expect(getReportImageUploadReviewCount).not.toHaveBeenCalled();
  });

  it('ignores a late uncertain outcome count after navigating to another record', async () => {
    const pendingCount = deferred<{ ok: true; data: { count: number } }>();
    vi.mocked(uploadReportImage).mockResolvedValueOnce({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN', message: 'fixture unconfirmed' },
    });
    vi.mocked(getReportImageUploadReviewCount).mockReturnValueOnce(pendingCount.promise);
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagesLoading).toBe(false));
    let upload: Promise<void>;
    await act(async () => { upload = result.current.handleImageUpload(syntheticUploadEvent()); });
    await waitFor(() => expect(getReportImageUploadReviewCount).toHaveBeenCalledWith('organization-1', 'report-a'));
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();
    await act(async () => { testState.reports.get('report-b')!.resolve(report('report-b', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.answers.note).toBe('report-b'));
    await act(async () => {
      pendingCount.resolve({ ok: true, data: { count: 2 } });
      await upload!;
    });
    expect(result.current.imageUploadReview).toBeNull();
    expect(result.current.imageUploadBlocked).toBe(false);
    expect(testState.showToast).not.toHaveBeenCalled();
    expect(uploadReportImage).toHaveBeenCalledTimes(1);
  });

  describe('late private draft read', () => {
    const draft = {
      client_id: 'client-1', report_id: 'report-a', base_content_revision: 1,
      payload: { answers: { note: '未確認の下書き' } }, autosave_revision: 3,
    };
    async function openPending() {
      const read = deferred<Awaited<ReturnType<typeof loadReportAutosave>>>();
      vi.mocked(loadReportAutosave).mockReturnValueOnce(read.promise);
      const row = report('report-a', '2026-07-20T12:00:00Z');
      testState.tableResults.set('report_actual_staffs', Promise.resolve({ data: [
        { staff_id: 'staff', staff_role_id: null, staff: { name: '合成職員' } },
      ], error: null }));
      testState.tableResults.set('report_values', Promise.resolve({ data: { data: {
        note: 'report-a', service_time: '1', travel_cost_yen: 0,
      } }, error: null }));
      row.data.status = 'pending';
      testState.reports.get('report-a')!.resolve(row);
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(loadReportAutosave).toHaveBeenCalledOnce());
      return { result, read };
    }

    it.each([true, false])('holds a draft received during approval confirmation (accepted=%s)', async accepted => {
      const { result, read } = await openPending();
      const answer = deferred<boolean>();
      testState.confirm.mockReturnValueOnce(answer.promise);
      let approving!: Promise<void>;
      act(() => { approving = result.current.handleApprove(); });
      await act(async () => { read.resolve({ ok: true, data: draft }); });
      await act(async () => { answer.resolve(accepted); await approving; });
      expect(transitionReports).not.toHaveBeenCalled();
      expect(testState.router.push).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({
        answers: { note: 'report-a' }, isDirty: false, autosaveState: 'stopped', submitting: false,
      });
      expect(testState.showToast).toHaveBeenCalledWith(expect.stringContaining('下書き'), 'warning');
      expect(saveReportAutosave).not.toHaveBeenCalled();
      expect(discardReportAutosave).not.toHaveBeenCalled();
    });

    it('does not replace the visible report or discard a draft received during manual save', async () => {
      const { result, read } = await openPending();
      const saved = deferred<Awaited<ReturnType<typeof saveReport>>>();
      vi.mocked(saveReport).mockReturnValueOnce(saved.promise);
      let saving!: Promise<boolean>;
      act(() => { saving = result.current.handlePendingSave(); });
      expect(saveReport).toHaveBeenCalledOnce();
      await act(async () => { read.resolve({ ok: true, data: draft }); });
      await act(async () => {
        saved.resolve({ ok: true, data: { success: true, reportId: 'report-a', version: 2, revisionId: 'v2', replayed: false } });
        await saving;
      });
      expect(discardReportAutosave).not.toHaveBeenCalled();
      expect(saveReportAutosave).not.toHaveBeenCalled();
      expect(result.current).toMatchObject({
        answers: { note: 'report-a' }, isDirty: false, autosaveState: 'stopped', submitting: false,
      });
    });

    it('keeps the ordinary approval path for an empty read during confirmation', async () => {
      const { result, read } = await openPending();
      const answer = deferred<boolean>();
      testState.confirm.mockReturnValueOnce(answer.promise);
      vi.mocked(transitionReports).mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
      let approving!: Promise<void>;
      act(() => { approving = result.current.handleApprove(); });
      await act(async () => { read.resolve({ ok: true, data: null }); });
      await act(async () => { answer.resolve(true); await approving; });
      expect(testState.confirm).toHaveBeenCalledOnce();
      expect(transitionReports).toHaveBeenCalledExactlyOnceWith('organization-1', ['report-a'], 'approve');
      expect(testState.router.push).toHaveBeenCalledOnce();
      expect(loadReportAutosave).toHaveBeenCalledOnce();
    });
  });

  it('keeps the remand readback authoritative even when an unversioned private draft exists', async () => {
    const reportData = report('report-a', '2026-07-20T12:00:00Z').data;
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({ ok: true, data: {
      client_id: 'client-1', report_id: 'report-a', base_content_revision: null,
      payload: { answers: { note: '古い下書き' } }, autosave_revision: 9,
    } });
    testState.reports.get('report-a')!.resolve({ data: { ...reportData, status: 'approved' }, error: null });
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.currentStatus).toBe('approved'));
    expect(loadReportAutosave).not.toHaveBeenCalled();
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
    await act(async () => { await result.current.handleRemand(); });
    const reread = deferred<{ data: Record<string, unknown> | null; error: null }>();
    testState.reports.set('report-a', reread);
    reread.resolve({ data: { ...reportData, status: 'remanded', current_version: 2 }, error: null });
    act(() => result.current.readTransitionState());
    await waitFor(() => expect(result.current.transitionReadComplete).toBe(true));
    await waitFor(() => expect(result.current.autosaveState).toBe('stopped'));
    expect(result.current).toMatchObject({ currentStatus: 'remanded', answers: { note: 'report-a' }, isDirty: false });
    expect(loadReportAutosave).toHaveBeenCalledOnce();
    expect(transitionReports).toHaveBeenCalledOnce();
    expect(saveReportAutosave).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
  });

  it.each([true, false])('restores highlights independently of an outstanding AI source audit (%s)', async hasAiDraftSource => {
    vi.mocked(loadReportAutosave).mockResolvedValueOnce({ ok: true, data: {
      client_id: 'client-1', report_id: 'report-a', base_content_revision: 1, autosave_revision: 1,
      payload: { answers: { note: '合成' }, aiFilledFields: ['note'], ...(hasAiDraftSource ? { hasAiDraftSource } : {}) },
    } });
    testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z'));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(result.current.aiFilledFields.has('note')).toBe(true));
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: {
      success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false,
    } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledOnce();
    expect(vi.mocked(saveReport).mock.calls[0][0].auditSource).toBe(hasAiDraftSource ? 'ai_import' : undefined);
  });

  it('restores the complete autosaved form and clears its state only after a successful commit', async () => {
    const payload = {
      answers: { note: 'restored input' }, selectedHelpers: ['Staff'],
      actualStaffs: [{ staff_id: 'staff', staff_role_id: null }], actualServiceTypeId: 'service',
      startDateTime: '2026-10-22T10:00', endDateTime: '2026-10-22T11:00',
      serviceTime: '1', travelTime: '0.5', travelExpenses: { staff: { method: 'car' as const, amountYen: '100' } },
    };
    vi.mocked(loadReportAutosave).mockResolvedValue({ ok: true, data: { client_id: 'client-1', report_id: 'report-a', payload, autosave_revision: 3 } });
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.autosaveState).toBe('saved'));
    expect(result.current).toMatchObject({ ...payload, isDirty: true });
    vi.mocked(saveReport).mockResolvedValue({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(discardReportAutosave).toHaveBeenCalledWith('organization-1', 'test-draft');
    expect(result.current.autosaveState).toBe('idle');
    expect(result.current.isDirty).toBe(false);
    expect(result.current.answers.note).toBe('restored input');
  });

  it('preserves saved-record and old autosave hints through different staff selection and the next idle save', async () => {
    const actualStaffs = [{ staff_id: 'staff-a', staff_role_id: null }];
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: '現在の担当者A', user_id: null },
      { id: 'staff-b', name: '現在の担当者B', user_id: null },
    ], error: null }));
    testState.tableResults.set('report_actual_staffs', Promise.resolve({ data: [{ ...actualStaffs[0], staff: { name: '現在の担当者A' } }], error: null }));
    testState.tableResults.set('report_values', Promise.resolve({ data: { data: { _helpers: ['元の記録の氏名'] } }, error: null }));
    vi.mocked(loadReportAutosave).mockResolvedValue({ ok: true, data: {
      payload: { actualStaffs, selectedHelpers: ['旧自動保存の氏名'], answers: { note: 'restored input' } },
      client_id: 'client-1', report_id: 'report-a', autosave_revision: 3,
    } });
    vi.mocked(saveReportAutosave).mockResolvedValue({ ok: true, data: { saved: true, stale: false, savedAt: null } });
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.autosaveState).toBe('saved'));
    const hints = ['元の記録の氏名', '旧自動保存の氏名'];
    expect(result.current.unresolvedHelperNames).toEqual(hints);
    expect(result.current.actualStaffs).toEqual(actualStaffs);

    vi.useFakeTimers();
    try {
      act(() => {
        result.current.handleStaffChange(['staff-b']);
        result.current.handleAnswerChange('note', 'unrelated edit');
      });
      expect(result.current.unresolvedHelperNames).toEqual(hints);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(saveReportAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        autosaveRevision: 4,
        payload: expect.objectContaining({
          answers: { note: 'unrelated edit' },
          actualStaffs: [{ staff_id: 'staff-b', staff_role_id: null }],
          selectedHelpers: ['現在の担当者B', ...hints],
          unresolvedHelperNames: hints,
        }),
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores images from an earlier body load even when the record scope is unchanged', async () => {
    const oldImages = deferred<{ ok: true; data: { id: string; url: string }[] }>();
    vi.mocked(getReportImages).mockReturnValueOnce(oldImages.promise)
      .mockResolvedValueOnce({ ok: true, data: [{ id: 'new-image', url: 'https://example.invalid/new' }] });
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(getReportImages).toHaveBeenCalledTimes(1));
    await act(async () => { result.current.retryLoad(); });
    await waitFor(() => expect(result.current.images).toEqual([{ id: 'new-image', url: 'https://example.invalid/new' }]));
    await act(async () => { oldImages.resolve({ ok: true, data: [{ id: 'old-image', url: 'https://example.invalid/old' }] }); });
    expect(result.current.images).toEqual([{ id: 'new-image', url: 'https://example.invalid/new' }]);
    expect(auditReportView).toHaveBeenCalledTimes(2);
  });

  it('discards a pending image response across organization changes', async () => {
    const images = deferred<{ ok: true; data: { id: string; url: string }[] }>();
    vi.mocked(getReportImages).mockReturnValueOnce(images.promise);
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(getReportImages).toHaveBeenCalledTimes(1));
    testState.workspace = { ...testState.workspace, currentOrg: { ...testState.workspace.currentOrg, id: 'organization-2' } };
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();
    await act(async () => { testState.reports.get('report-b')!.resolve(report('report-b', '2026-07-21T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { images.resolve({ ok: true, data: [{ id: 'old', url: 'https://example.invalid/old' }] }); });
    expect(result.current.images).toEqual([]);
    expect(auditReportView).toHaveBeenLastCalledWith('organization-2', 'report-b');
    expect(getReportImages).toHaveBeenLastCalledWith('organization-2', 'report-b');
  });

  it('ignores old images after changing the client and report', async () => {
    const images = deferred<{ ok: true; data: { id: string; url: string }[] }>();
    vi.mocked(getReportImages).mockReturnValueOnce(images.promise);
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.imagesLoading).toBe(true));
    testState.clientId = 'client-2';
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();
    expect(result.current.loading).toBe(true);
    await act(async () => { testState.reports.get('report-b')!.resolve(report('report-b', '2026-07-21T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { images.resolve({ ok: true, data: [{ id: 'old-image', url: 'https://example.invalid/old' }] }); });
    expect(result.current.answers.note).toBe('report-b');
    expect(result.current.images).toEqual([]);
  });

  it.each(['pending', 'approved', 'remanded'] as const)('loads %s records without waiting for attachments', async status => {
    vi.mocked(getReportImages).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRecordForm());
    const response = report('report-a', '2026-07-20T12:00:00Z');
    response.data.status = status;
    await act(async () => { testState.reports.get('report-a')!.resolve(response); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.currentStatus).toBe(status);
    expect(result.current.isReadOnly).toBe(status === 'approved');
  });

  it('does not expose an editable partial record on values failure or a missing report', async () => {
    testState.valuesError = { message: 'failed' };
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.loading).toBe(true);
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();
    await act(async () => { testState.reports.get('report-b')!.resolve({ data: null, error: null }); });
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.answers).toEqual({});
    expect(result.current.loading).toBe(true);
  });

  it('does not let a stale report load overwrite the record selected later', async () => {
    const { result, rerender } = renderHook(() => useRecordForm());

    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    testState.search = 'reportId=report-b&draftKey=test-draft';
    rerender();

    await act(async () => {
      testState.reports.get('report-b')?.resolve(report('report-b', '2026-07-20T12:00:00.000Z'));
      await testState.reports.get('report-b')?.promise;
    });
    await waitFor(() => expect(result.current.currentReportId).toBe('report-b'));

    await act(async () => {
      testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T12:00:00.000Z'));
      await testState.reports.get('report-a')?.promise;
    });

    expect(result.current.currentReportId).toBe('report-b');
    expect(result.current.startDateTime.slice(0, 10)).toBe('2026-07-20');
  });

  // Fallback normalization for direct/deep-link loads with no draftKey in the
  // URL (in-app navigation always supplies one via buildRecordPath(), so this
  // path only exists for e.g. a typed URL or bookmark — see
  // src/utils/recordNavigation.ts).
  it.each([
    ['/app/history', true, false, 'back'],
    ['/app/reports', true, true, 'back'],
    ['/app/reports', true, false, '/app/history'],
    ['/app/history', false, false, '/app/history'],
    ['https://other.invalid/app/history', true, true, '/app/reports'],
    ['/app/record?returnTo=https://other.invalid', true, false, '/app/history'],
  ] as const)('closes from %s (same document %s, reports %s) to %s', async (path, sameDocument, reports, destination) => {
    const source = { id: 'detail', key: 'current', index: 1, sameDocument: true,
      url: location.origin + '/app/record/client-1?' + testState.search };
    vi.stubGlobal('navigation', { currentEntry: source, entries: () => [
      { index: 0, sameDocument, url: new URL(path, location.origin).href }, source,
    ] });
    try {
      testState.workspace.currentOrg.effectivePermissions = { management: { reports } };
      const { result } = renderHook(() => useRecordForm());
      await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
      await act(async () => { testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T09:00:00.000Z')); });
      await waitFor(() => expect(result.current.loading).toBe(false));
      act(() => result.current.handleClose());
      expect(testState.router.back).toHaveBeenCalledTimes(destination === 'back' ? 1 : 0);
      if (destination === 'back') expect(testState.router.replace).not.toHaveBeenCalled();
      else expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith(destination);
    } finally { vi.unstubAllGlobals(); }
  });

  it('normalizes the URL with a draftKey when one is missing', () => {
    testState.search = 'reportId=report-a';
    renderHook(() => useRecordForm());

    expect(testState.router.replace).toHaveBeenCalled();
    expect(testState.router.replace.mock.calls[0][0]).toContain('draftKey=');
  });
  it('retains normal record input and the close dialog on failure, then retries without duplicate writes', async () => {
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    await act(async () => { testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T09:00:00.000Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { result.current.handleAnswerChange('note', '保持する入力'); result.current.setServiceTime('1.5'); result.current.setIsDirty(true); });
    act(() => result.current.handleClose()); expect(result.current.openCloseDialog).toBe(true);
    vi.mocked(saveReport).mockRejectedValueOnce(new Error('network unavailable'));
    await act(async () => { await result.current.handleDialogSaveDraft(); });
    expect(result.current.openCloseDialog).toBe(true); expect(result.current.submitting).toBe(false);
    expect(result.current.answers.note).toBe('保持する入力'); expect(result.current.serviceTime).toBe('1.5'); expect(result.current.isDirty).toBe(true);
    expect(testState.router.back).not.toHaveBeenCalled(); expect(testState.showToast).toHaveBeenLastCalledWith(expect.stringContaining('入力内容は保持'), 'error');
    const key = vi.mocked(saveReport).mock.calls[0][0].idempotencyKey;
    const response = deferred<Awaited<ReturnType<typeof saveReport>>>(); vi.mocked(saveReport).mockReturnValueOnce(response.promise);
    let retry!: Promise<void>;
    await act(async () => { retry = result.current.handleDialogSaveDraft(); await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledTimes(2); expect(result.current.submitting).toBe(true);
    expect(vi.mocked(saveReport).mock.calls[1][0].idempotencyKey).toBe(key);
    await act(async () => { response.resolve({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false } }); await retry; });
    expect(result.current.openCloseDialog).toBe(false); expect(result.current.submitting).toBe(false); expect(result.current.isDirty).toBe(false);
    expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/history'); expect(testState.showToast).toHaveBeenLastCalledWith('下書きを保存しました', 'success');
  });
  it.each(['VERSION_CONFLICT', 'SESSION_EXPIRED'])('keeps normal record input and its retry key on %s', async code => {
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    await act(async () => { testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T09:00:00.000Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => { result.current.handleAnswerChange('note', '競合時に保持する入力'); result.current.setIsDirty(true); });
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: false, error: { code: code as 'VERSION_CONFLICT' | 'SESSION_EXPIRED', message: '安全な保存拒否' } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(result.current.answers.note).toBe('競合時に保持する入力');
    expect(result.current.isDirty).toBe(true);
    expect(result.current.actionError).toBe('安全な保存拒否');
    expect(result.current.actionErrorCause).toMatchObject({ code });
    expect(testState.router.back).not.toHaveBeenCalled();
    expect(discardReportAutosave).not.toHaveBeenCalled();
    const key = vi.mocked(saveReport).mock.calls[0][0].idempotencyKey;
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-3', version: 3, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(vi.mocked(saveReport).mock.calls[1][0].idempotencyKey).toBe(key);
    expect(result.current.actionError).toBeNull();
  });
  it('locks a normal submission while its confirmation is still open', async () => {
    testState.tableResults.set('staffs', Promise.resolve({ data: [{ id: 'staff', name: 'Staff', user_id: 'user-1' }], error: null }));
    testState.tableResults.set('form_templates', Promise.resolve({ data: { schema: [] }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    await act(async () => { testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T09:00:00.000Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => {
      result.current.handleStaffChange(['staff']);
      result.current.setServiceTime('1');
      result.current.setTravelExpenses({ staff: { method: 'car', amountYen: '0' } });
    });
    const confirmation = deferred<boolean>(); testState.confirm.mockReturnValueOnce(confirmation.promise);
    let first!: Promise<void>;
    await act(async () => { first = result.current.handleSubmit(); await result.current.handleSubmit(); });
    expect(testState.confirm).toHaveBeenCalledOnce(); expect(saveReport).not.toHaveBeenCalled(); expect(result.current.submitting).toBe(true);
    await act(async () => { confirmation.resolve(false); await first; });
    expect(result.current.submitting).toBe(false); expect(testState.router.push).not.toHaveBeenCalled();
  });

  it('blocks normal save and close immediately while its AI input is being processed', async () => {
    const { result } = renderHook(() => useRecordForm());
    await waitFor(() => expect(testState.requestedReports).toContain('report-a'));
    await act(async () => { testState.reports.get('report-a')?.resolve(report('report-a', '2026-07-19T09:00:00.000Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { result.current.handleAiProcessingChange(true); await result.current.handleDraftSave(); result.current.handleClose(); });
    expect(saveReport).not.toHaveBeenCalled(); expect(testState.router.back).not.toHaveBeenCalled(); expect(result.current.submitting).toBe(true);
    act(() => result.current.handleAiProcessingChange(false)); expect(result.current.submitting).toBe(false);
  });

  it('keeps validation failures local and never writes an invalid submission', async () => {
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.handleSubmit(); });
    expect(result.current.errors).toMatchObject({ serviceTime: '必須項目です', helpers: '担当スタッフを選択してください' });
    expect(result.current.invalidSubmission).toBe(1);
    expect(testState.confirm).not.toHaveBeenCalled();
    expect(saveReport).not.toHaveBeenCalled();
    expect(testState.router.push).not.toHaveBeenCalled();
    expect(result.current.submitting).toBe(false);

    await act(async () => { await result.current.handlePendingSave(); });
    expect(result.current.invalidSubmission).toBe(2);
    expect(testState.confirm).not.toHaveBeenCalled();
    expect(saveReport).not.toHaveBeenCalled();

    await act(async () => { await result.current.handleDraftSave(); });
    expect(saveReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: 'draft' }));
    expect(testState.confirm).not.toHaveBeenCalled();
  });

  it('clears only corrected time or expense field errors and keeps invalid corrections marked', async () => {
    testState.tableResults.set('staffs', Promise.resolve({ data: [
      { id: 'staff-a', name: 'Staff A', user_id: 'user-1' },
      { id: 'staff-b', name: 'Staff B', user_id: 'user-2' },
    ], error: null }));
    testState.tableResults.set('form_templates', Promise.resolve({ data: { schema: [{ id: 'required-note', label: '記録', type: 'text', required: true }] }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.handleStaffChange(['staff-a', 'staff-b']));
    await act(async () => { await result.current.handleSubmit(); });
    expect(Object.keys(result.current.errors).sort()).toEqual(['required-note', 'serviceTime', 'travel_staff-a', 'travel_staff-b']);

    act(() => {
      result.current.handleServiceTimeChange('');
      result.current.handleTravelExpenseChange('staff-a', { method: 'car', amountYen: '100001' });
    });
    expect(Object.keys(result.current.errors).sort()).toEqual(['required-note', 'serviceTime', 'travel_staff-a', 'travel_staff-b']);

    act(() => result.current.handleServiceTimeChange('1.5'));
    expect(Object.keys(result.current.errors).sort()).toEqual(['required-note', 'travel_staff-a', 'travel_staff-b']);
    act(() => result.current.handleTravelExpenseChange('staff-a', { method: 'none', amountYen: '0' }));
    expect(Object.keys(result.current.errors).sort()).toEqual(['required-note', 'travel_staff-b']);
    expect(result.current.invalidSubmission).toBe(1);
    expect(testState.confirm).not.toHaveBeenCalled();
    expect(saveReport).not.toHaveBeenCalled();
  });

  it('preserves a submitted payload and retry key on refusal, then navigates after success', async () => {
    testState.tableResults.set('staffs', Promise.resolve({ data: [{ id: 'staff', name: 'Staff', user_id: 'user-1' }], error: null }));
    testState.tableResults.set('form_templates', Promise.resolve({ data: { schema: [] }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => {
      result.current.handleStaffChange(['staff']);
      result.current.setServiceTime('1');
      result.current.setTravelExpenses({ staff: { method: 'car', amountYen: '0' } });
      result.current.handleAnswerChange('note', 'keep this submission');
    });
    testState.confirm.mockResolvedValue(true);
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '送信できません' } })
      .mockResolvedValueOnce({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'v2', version: 2, replayed: false } });
    await act(async () => { await result.current.handleSubmit(); });
    expect(result.current.answers.note).toBe('keep this submission');
    expect(result.current.isDirty).toBe(true);
    expect(testState.router.push).not.toHaveBeenCalled();
    const key = vi.mocked(saveReport).mock.calls[0][0].idempotencyKey;
    await act(async () => { await result.current.handleSubmit(); });
    expect(vi.mocked(saveReport).mock.calls[1][0]).toMatchObject({ status: 'pending', idempotencyKey: key, expectedVersion: 1 });
    expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/record');
  });

  it.each(['handleApprove', 'handleRemand'] as const)('avoids restricted destinations when reports access changes during %s', async handler => {
    testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const receipt = deferred<Awaited<ReturnType<typeof transitionReports>>>();
    vi.mocked(transitionReports).mockReturnValueOnce(receipt.promise);
    testState.confirm.mockResolvedValueOnce(true);
    let completion!: Promise<void>;
    await act(async () => { completion = result.current[handler](); });
    expect(transitionReports).toHaveBeenCalledOnce();
    testState.workspace.currentOrg = { ...testState.workspace.currentOrg, effectivePermissions: { management: { reports: false } } };
    rerender();
    await act(async () => {
      receipt.resolve({ ok: true, data: { success: true, updated: 1 } });
      await completion;
    });
    expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/history');
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it.each(['閉じる', '承認', '承認取消', '結果不明'])('restores the calendar origin via record detail %s', async action => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-05T03:00Z'));
    try {
      testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
      testState.calendarApproval = true;
      const row = report('report-a', '2026-07-20T03:00Z');
      row.data.status = action === '承認取消' ? 'approved' : 'pending';
      testState.calendarFeed.mockResolvedValue({ ok: true, data: [{
        id: row.data.id, kind: 'report', startAt: row.data.start_at, status: row.data.status,
        title: '合成履歴', href: '/app/record/client-1?reportId=report-a',
      }] });
      const initial = render(<HistoryPage />);
      fireEvent.click(await screen.findByRole('tab', { name: 'カレンダー' }));
      fireEvent.click(await screen.findByLabelText('前の月'));
      fireEvent.click(await screen.findByLabelText('2026-07-20 1件'));
      fireEvent.click(screen.getByText('合成履歴'));
      const url = new URL(testState.router.push.mock.calls[0][0], 'https://example.test');
      testState.search = url.search.slice(1);
      initial.unmount();
      testState.router.push.mockClear();

      testState.reports.get('report-a')!.resolve(row);
      if (action !== '閉じる') {
        testState.confirm.mockResolvedValueOnce(true);
        if (action === '結果不明') vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
        else vi.mocked(transitionReports).mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
      }
      const detail = render(<RecordDetailPage />);
      fireEvent.click(await screen.findByRole('button', { name: action === '結果不明' ? '承認' : action }));
      if (action === '結果不明') {
        fireEvent.click(await screen.findByRole('button', { name: '現在の記録を確認' }));
        const back = await screen.findByRole('button', { name: '元の一覧へ戻る' });
        expect(testState.router.push).not.toHaveBeenCalled();
        expect(transitionReports).toHaveBeenCalledTimes(1);
        fireEvent.click(back);
      }
      await waitFor(() => expect(action === '閉じる' ? testState.router.replace : testState.router.push)
        .toHaveBeenCalledExactlyOnceWith('/app/history'));
      detail.unmount();
      render(<HistoryPage />);
      const target = await screen.findByText('合成履歴');
      await waitFor(() => expect(document.activeElement).toBe(target.closest('button')));
    } finally {
      vi.useRealTimers();
      testState.calendarApproval = false;
      invalidateWorkspaceSession();
    }
  });

  it.each(['handleApprove', 'handleRemand'] as const)('only leaves the record after a successful %s', async handler => {
    testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: '操作できません' } })
      .mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
    await act(async () => { await result.current[handler](); });
    expect(testState.router.push).not.toHaveBeenCalled();
    expect(result.current.actionError).toBe('操作できません');
    await act(async () => { await result.current[handler](); });
    expect(transitionReports).toHaveBeenLastCalledWith('organization-1', ['report-a'], handler === 'handleApprove' ? 'approve' : 'remand');
    expect(testState.router.push).toHaveBeenCalledExactlyOnceWith('/app/reports');
  });

  it('rechecks report access when a save-and-close finishes after a permission refresh', async () => {
    testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
    const { result, rerender } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.handleAnswerChange('note', '保存中の入力'));
    act(() => result.current.handleClose());
    const saved = deferred<Awaited<ReturnType<typeof saveReport>>>();
    vi.mocked(saveReport).mockReturnValueOnce(saved.promise);
    let exit!: Promise<void>;
    await act(async () => { exit = result.current.handleDialogSaveDraft(); });
    expect(saveReport).toHaveBeenCalledOnce();
    testState.workspace.currentOrg = { ...testState.workspace.currentOrg, effectivePermissions: { management: { reports: false } } };
    rerender();
    await act(async () => {
      saved.resolve({ ok: true, data: { success: true, reportId: 'report-a', revisionId: 'revision-2', version: 2, replayed: false } });
      await exit;
    });
    expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith('/app/history');
  });

  it.each(['handleClose', 'handleApprove', 'handleRemand'] as const)(
    'returns to the same authorized workday after %s', async handler => {
      const reportId = '00000000-0000-4000-8000-000000000101';
      const clientId = '00000000-0000-4000-8000-000000000103';
      const self = handler === 'handleClose';
      if (!self) testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
      const start = self ? '/app/attendance-v2/me?view=list' : '/app/attendance-v2/work?staff=00000000-0000-4000-8000-000000000104';
      const path = workSourceHref({ kind: 'visit', clientId, recordId: reportId, origin: null }, '2027-01-07', start);
      const previous = window.location.href;
      try {
        window.history.replaceState(null, '', path!);
        testState.clientId = clientId;
        testState.search = window.location.search;
        testState.reports.set(reportId, deferred());
        testState.reports.get(reportId)!.resolve(report(reportId, '2027-01-07T02:00:00Z'));
        const { result } = renderHook(() => useRecordForm());
        await waitFor(() => expect(result.current.loading).toBe(false));
        if (!self) {
          testState.confirm.mockResolvedValueOnce(true);
          vi.mocked(transitionReports).mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
        }
        await act(async () => { await result.current[handler](); });
        const navigate = self ? testState.router.replace : testState.router.push;
        expect(navigate).toHaveBeenCalledOnce();
        const back = new URL(navigate.mock.calls[0][0], window.location.origin);
        expect(back.pathname).toBe(start.split('?')[0]);
        expect(back.searchParams.get('day')).toBe('2027-01-07');
        expect(back.searchParams.get(self ? 'view' : 'staff')).toBe(start.split('=')[1]);
        expect(transitionReports).toHaveBeenCalledTimes(self ? 0 : 1);
      } finally {
        window.history.replaceState(null, '', previous);
      }
    },
  );

  it('closes to the same scoped statistics month without relying on browser history', async () => {
    testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
    const reportId = '00000000-0000-4000-8000-000000000101';
    const draftKey = '00000000-0000-4000-8000-000000000102';
    const clientId = '00000000-0000-4000-8000-000000000103';
    testState.clientId = clientId;
    testState.search = `reportId=${reportId}&draftKey=${draftKey}`;
    testState.reports.set(reportId, deferred());
    const origin = { organizationId: 'organization-1', userId: 'user-1', clientId, reportId, draftKey };
    expect(rememberStatisticsRecordReturn(origin, '2026-07')).toBe(true);
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get(reportId)!.resolve(report(reportId, '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.handleClose());
    expect(testState.router.back).not.toHaveBeenCalled();
    expect(testState.router.replace).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/app\/statistics\?recordReturn=[\da-f-]+$/i));
    expect(transitionReports).not.toHaveBeenCalled();
  });

  it.each(['handleApprove', 'handleRemand'] as const)('returns to the originating statistics month only after successful %s', async handler => {
    testState.workspace.currentOrg.effectivePermissions = { management: { reports: true } };
    const reportId = '00000000-0000-4000-8000-000000000101';
    const draftKey = '00000000-0000-4000-8000-000000000102';
    const clientId = '00000000-0000-4000-8000-000000000103';
    testState.clientId = clientId;
    testState.search = `reportId=${reportId}&draftKey=${draftKey}`;
    testState.reports.set(reportId, deferred());
    const origin = { organizationId: 'organization-1', userId: 'user-1', clientId, reportId, draftKey };
    expect(rememberStatisticsRecordReturn(origin, '2026-07')).toBe(true);
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get(reportId)!.resolve(report(reportId, '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValueOnce(false).mockResolvedValue(true);
    vi.mocked(transitionReports).mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: '操作できません' } })
      .mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
    await act(async () => { await result.current[handler](); });
    expect(transitionReports).not.toHaveBeenCalled();
    await act(async () => { await result.current[handler](); });
    expect(testState.router.push).not.toHaveBeenCalled();
    await act(async () => { await result.current[handler](); });
    expect(transitionReports).toHaveBeenLastCalledWith('organization-1', [reportId], handler === 'handleApprove' ? 'approve' : 'remand');
    expect(testState.router.push).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/app\/statistics\?recordReturn=[\da-f-]+$/i));
    const href = testState.router.push.mock.calls[0][0] as string;
    const token = new URL(href, 'https://example.test').searchParams.get('recordReturn');
    expect(takeStatisticsRecordReturn(origin, token)).toBe('2026-07');
    expect(takeStatisticsRecordReturn(origin, token)).toBeNull();
  });
  it.each(['handleApprove', 'handleRemand'] as const)('blocks %s after an ambiguous response until the current record is read', async handler => {
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
    await act(async () => { await result.current[handler](); });
    expect(result.current.transitionBlocked).toBe(true);
    expect(result.current.actionError).toContain('再送せず');
    await act(async () => { await result.current[handler](); });
    expect(transitionReports).toHaveBeenCalledOnce();
    expect(testState.router.push).not.toHaveBeenCalled();
    await act(async () => { result.current.readTransitionState(); });
    await waitFor(() => expect(result.current.transitionReadComplete).toBe(true));
    expect(testState.requestedReports.filter(id => id === 'report-a').length).toBeGreaterThan(1);
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it.each(['handleApprove','handleRemand'] as const)('releases actual %s old-session recovery without replay or navigation', async handler => {
    testState.realWorkspace=true;
    const session = (id:string, version:number) => ({
      user:{id:'user-1'}, access_token:'synthetic.'+Buffer.from(JSON.stringify({sub:'user-1',session_id:id,iat:version})).toString('base64url')+'.synthetic'
    } as Session);
    const oldId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const newId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    let current!: ReturnType<typeof useRecordForm>;
    function Probe() { current=useRecordForm(); return <div>{current.loading?'loading':'ready'}</div>; }
    render(<WorkspaceProvider><Probe/></WorkspaceProvider>);
    await act(async()=>{testState.authEvent!('INITIAL_SESSION',session(oldId,1));});
    await act(async()=>{testState.reports.get('report-a')!.resolve(report('report-a','2026-07-20T12:00:00Z'));});
    await waitFor(()=>expect(current?.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    let settle!:()=>void;
    vi.mocked(transitionReports).mockImplementationOnce(()=>new Promise((resolve,reject)=>{
      settle=()=>{if(handler==='handleApprove')resolve({ok:true,data:{success:true,updated:1}});else reject(new Error('lost response'));};
    }));
    let pending!:Promise<void>;
    await act(async()=>{pending=current[handler]();});
    await waitFor(()=>expect(current.transitionBlocked).toBe(true));
    await act(async()=>{testState.authEvent!('TOKEN_REFRESHED',session(oldId,2));});
    expect(current.transitionBlocked).toBe(true);
    // Settle before React has a chance to clean up the old subtree.
    await act(async()=>{testState.authEvent!('SIGNED_IN',session(newId,3));settle();await pending;});
    await waitFor(()=>expect(current?.loading===false && current.transitionBlocked===false).toBe(true));
    expect(current.transitionBlocked).toBe(false);
    expect(current.transitionReadComplete).toBe(false);
    expect(transitionReports).toHaveBeenCalledTimes(1);
    expect(testState.router.push).not.toHaveBeenCalled();
    expect(testState.showToast).not.toHaveBeenCalledWith(expect.stringContaining('再送せず'),expect.anything());
    expect(testState.showToast).not.toHaveBeenCalledWith('承認しました',expect.anything());
  });

  it('does not restore an actual pending readback on A→B→A session replacement', async()=>{
    testState.realWorkspace=true;
    const session=(id:string)=>({user:{id:'user-1'},access_token:'synthetic.'+Buffer.from(JSON.stringify({sub:'user-1',session_id:id})).toString('base64url')+'.synthetic'} as Session);
    const a=session('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),b=session('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    let current!:ReturnType<typeof useRecordForm>;
    function Probe(){current=useRecordForm();return <div>{current.loading?'loading':'ready'}</div>;}
    render(<WorkspaceProvider><Probe/></WorkspaceProvider>);
    await act(async()=>{testState.authEvent!('INITIAL_SESSION',a);});
    await act(async()=>{testState.reports.get('report-a')!.resolve(report('report-a','2026-07-20T12:00:00Z'));});
    await waitFor(()=>expect(current?.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('response lost'));
    await act(async()=>{await current.handleApprove();});
    expect(current.transitionBlocked).toBe(true);
    const oldRead=deferred<{data:Record<string,unknown>|null;error:null}>();
    testState.reports.set('report-a',oldRead);
    await act(async()=>{current.readTransitionState();});
    await waitFor(()=>expect(current.loading).toBe(true));
    const fresh=deferred<{data:Record<string,unknown>|null;error:null}>();
    testState.reports.set('report-a',fresh);
    fresh.resolve(report('report-a','2026-07-20T15:00:00Z'));
    const beforeB=testState.requestedReports.length;
    await act(async()=>{testState.authEvent!('SIGNED_IN',b);});
    await waitFor(()=>{expect(testState.requestedReports.length).toBeGreaterThan(beforeB);expect(current?.loading).toBe(false);expect(current.startDateTime).not.toBe('');expect(current.transitionBlocked).toBe(false);});
    const beforeA=testState.requestedReports.length;
    await act(async()=>{testState.authEvent!('SIGNED_IN',a);});
    await waitFor(()=>{expect(testState.requestedReports.length).toBeGreaterThan(beforeA);expect(current?.loading).toBe(false);expect(current.startDateTime).not.toBe('');expect(current.transitionBlocked).toBe(false);});
    const displayed=current.startDateTime;
    await act(async()=>{oldRead.resolve(report('report-a','2026-07-20T01:00:00Z'));});
    expect(current.startDateTime).toBe(displayed);
    expect(current.transitionReadComplete).toBe(false);
    expect(transitionReports).toHaveBeenCalledOnce();
    expect(testState.router.push).not.toHaveBeenCalled();
  });

  it('keeps the statistics return token until readback edits are saved and processing finishes', async () => {
    const reportId = '00000000-0000-4000-8000-000000000201';
    const draftKey = '00000000-0000-4000-8000-000000000202';
    const clientId = '00000000-0000-4000-8000-000000000203';
    testState.clientId = clientId;
    testState.search = `reportId=${reportId}&draftKey=${draftKey}`;
    testState.reports.set(reportId, deferred());
    const origin = { organizationId: 'organization-1', userId: 'user-1', clientId, reportId, draftKey };
    expect(rememberStatisticsRecordReturn(origin, '2026-07')).toBe(true);
    const { result } = renderHook(() => useRecordForm());
    const row = report(reportId, '2026-07-20T12:00:00Z');
    row.data.status = 'approved';
    await act(async () => { testState.reports.get(reportId)!.resolve(row); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('response lost'));
    await act(async () => { await result.current.handleRemand(); });
    testState.tableResults.set('reports', Promise.resolve({ ...row, data: { ...row.data, status: 'remanded' } }));
    act(() => result.current.readTransitionState());
    await waitFor(() => expect(result.current.transitionReadComplete).toBe(true));
    act(() => {
      result.current.handleAiProcessingChange(true);
      result.current.returnFromReadback();
    });
    act(() => result.current.handleAiProcessingChange(false));
    act(() => result.current.handleAnswerChange('note', '変更'));
    act(() => result.current.returnFromReadback());
    expect(testState.router.push).not.toHaveBeenCalled();
    vi.mocked(saveReport).mockResolvedValueOnce({ ok: true, data: { success: true, reportId, revisionId: 'v2', version: 2, replayed: false } });
    await act(async () => { await result.current.handleDraftSave(); });
    expect(result.current.isDirty).toBe(false);
    const navigation = deferred<void>();
    testState.router.push.mockReturnValueOnce(navigation.promise);
    act(() => {
      result.current.returnFromReadback();
      result.current.returnFromReadback();
    });
    expect(testState.router.push).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/app\/statistics\?recordReturn=/));
    expect(result.current.submitting).toBe(true);
    act(() => result.current.returnFromReadback());
    expect(testState.router.push).toHaveBeenCalledOnce();
    // Simulate an interrupted transition: the same form is still mounted.
    await act(async () => { navigation.resolve(); });
    expect(result.current.submitting).toBe(false);
    act(() => result.current.returnFromReadback());
    expect(testState.router.push).toHaveBeenCalledTimes(2);
    expect(testState.router.push.mock.calls[1][0]).toBe(testState.router.push.mock.calls[0][0]);
    const token = new URL(testState.router.push.mock.calls[0][0], 'https://example.test').searchParams.get('recordReturn');
    expect(takeStatisticsRecordReturn(origin, token)).toBe('2026-07');
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it.each(['FORBIDDEN', 'SESSION_EXPIRED'] as const)('does not retry an explicit %s transition refusal', async code => {
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockResolvedValueOnce({ ok: false, error: { code, message: '操作できません' } });
    await act(async () => { await result.current.handleApprove(); });
    expect(result.current.transitionBlocked).toBe(true);
    await act(async () => { await result.current.handleApprove(); });
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it('pins the actual transition report even before the shift alias is replaced with the canonical URL', async () => {
    testState.search = 'shiftId=shift-1&segmentId=segment-1&draftKey=test-draft';
    testState.existingShiftReportId = 'report-a';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      shift_segments: [{ id: 'segment-1', start_at: '2026-07-20T01:00:00Z', end_at: '2026-07-20T02:00:00Z' }],
    }, error: null }));
    const { result } = renderHook(() => useRecordForm());
    const linked = report('report-a', '2026-07-20T12:00:00Z');
    await act(async () => { testState.reports.get('report-a')!.resolve({
      data: { ...linked.data, shift_id: 'shift-1', segment_id: 'segment-1' }, error: null,
    }); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.currentReportId).toBe('report-a');
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
    await act(async () => { await result.current.handleApprove(); });
    expect(result.current.transitionBlocked).toBe(true);
    testState.existingShiftReportId = 'report-b';
    await act(async () => { result.current.readTransitionState(); });
    await waitFor(() => expect(result.current.transitionReadComplete).toBe(true));
    expect(testState.lookupExistingShiftReport).toHaveBeenCalledOnce();
    expect(testState.requestedReports).toEqual(['report-a', 'report-a']);
    expect(result.current.currentReportId).toBe('report-a');
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it('retains the unknown-result guard if a canonical shift URL arrives during the mutation', async () => {
    testState.search = 'shiftId=shift-1&segmentId=segment-1&draftKey=test-draft';
    testState.existingShiftReportId = 'report-a';
    testState.tableResults.set('shifts', Promise.resolve({ data: {
      client_id: 'client-1',
      shift_segments: [{ id: 'segment-1', start_at: '2026-07-20T01:00:00Z', end_at: '2026-07-20T02:00:00Z' }],
    }, error: null }));
    const { result, rerender } = renderHook(() => useRecordForm());
    const linkedReport = report('report-a', '2026-07-20T12:00:00Z');
    await act(async () => { testState.reports.get('report-a')!.resolve({
      data: { ...linkedReport.data, shift_id: 'shift-1', segment_id: 'segment-1' }, error: null,
    }); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    let fail!: () => void;
    vi.mocked(transitionReports).mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => reject(new Error('lost response'));
    }));
    let pending!: Promise<void>;
    await act(async () => { pending = result.current.handleApprove(); });
    await waitFor(() => expect(result.current.transitionBlocked).toBe(true));
    testState.search = 'reportId=report-a&shiftId=shift-1&segmentId=segment-1&draftKey=test-draft';
    rerender();
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { fail(); await pending; });
    expect(result.current.transitionBlocked).toBe(true);
    expect(result.current.transitionError?.reportId).toBe('report-a');
    await act(async () => { result.current.readTransitionState(); });
    await waitFor(() => expect(result.current.transitionReadComplete).toBe(true));
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it('does not release the unknown-result lock on a mismatched readback ID', async () => {
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
    await act(async () => { await result.current.handleApprove(); });
    testState.tableResults.set('reports', Promise.resolve(report('report-b', '2026-07-21T12:00:00Z')));
    await act(async () => { result.current.readTransitionState(); });
    await waitFor(() => expect(result.current.loadError).not.toBeNull());
    expect(result.current.transitionReadComplete).toBe(false);
    expect(result.current.transitionBlocked).toBe(true);
    await act(async () => { await result.current.handleApprove(); });
    expect(transitionReports).toHaveBeenCalledOnce();
  });

  it.each([['PGRST301', 'SESSION_EXPIRED'], ['PGRST302', 'SESSION_EXPIRED'], ['42501', 'FORBIDDEN']] as const)
  ('classifies exact readback rejection %s as %s without releasing the transition', async (raw, expected) => {
    const { result } = renderHook(() => useRecordForm());
    await act(async () => { testState.reports.get('report-a')!.resolve(report('report-a', '2026-07-20T12:00:00Z')); });
    await waitFor(() => expect(result.current.loading).toBe(false));
    testState.confirm.mockResolvedValue(true);
    vi.mocked(transitionReports).mockRejectedValueOnce(new Error('lost response'));
    await act(async () => { await result.current.handleApprove(); });
    const error = { code: raw, message: 'private provider detail' };
    testState.tableResults.set('reports', Promise.resolve({ data: null, error }));
    await act(async () => { result.current.readTransitionState(); });
    await waitFor(() => expect(result.current.loadError).toMatchObject({ code: expected }));
    expect((result.current.loadError as Error).message).not.toContain('private provider detail');
    expect(result.current.transitionBlocked).toBe(true);
    expect(transitionReports).toHaveBeenCalledOnce();
  });

});
