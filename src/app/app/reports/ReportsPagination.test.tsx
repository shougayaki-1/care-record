// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { ActionResultError } from '@/utils/actionResult';
import { FULL_PERMISSIONS } from '@/utils/permissions';
import type { Report } from '@/utils/reportExportData';
import type { RecordListRow } from '@/components/record/RecordListTable';

const state = vi.hoisted(() => ({
  loadPage: vi.fn(),
  loadCount: vi.fn(),
  readTransition: vi.fn(),
  loadAll: vi.fn(), revalidate: vi.fn(),
  listeners: new Set<() => Promise<unknown>>(),
  scope: 'all',
  orgId: 'org', actor: 'user', ready: true,
  isExportView: false,
  confirm: vi.fn(),
  toast: vi.fn(),
  transition: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: state.orgId, effectivePermissions: FULL_PERMISSIONS }, userId: state.actor, loading: false,
}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/reports', () => ({ auditReportExport: vi.fn(), softDeleteReports: vi.fn(), transitionReports: state.transition }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: vi.fn() }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const empty = { select: () => empty, eq: () => empty, is: async () => ({ data: [], error: null }) };
  return { supabase: { from: () => empty } };
});
vi.mock('@/utils/recordFeedUpdates', () => ({
  subscribeRecordFeed: (_org: string, refresh: () => Promise<unknown>) => {
    state.listeners.add(refresh);
    return () => state.listeners.delete(refresh);
  },
  commitRecordChange: async (_org: string, action: () => unknown) => action(),
}));
vi.mock('@/utils/reportListData', async (original) => ({
  ...await original<typeof import('@/utils/reportListData')>(),
  loadReportPage: state.loadPage, loadReportAiCount: state.loadCount, loadReportManifest: state.loadAll, revalidateSelectedReports: state.revalidate, readTransitionStates: state.readTransition,
}));
vi.mock('@/hooks/useReportFilters', () => ({ useReportFilters: () => ({
  filterClientId: 'all', filterStatus: state.scope, startDate: '', endDate: '', onlyPending: false,
  filterShiftId: null, order: 'asc', orderBy: 'start_at', ready: state.ready, isExportView: state.isExportView,
  setFilterClientId: vi.fn(), setFilterStatus: vi.fn(), setStartDate: vi.fn(), setEndDate: vi.fn(),
  setOnlyPending: vi.fn(), setOrder: vi.fn(), setOrderBy: vi.fn(), resetFilters: vi.fn(),
}) }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/record/RecordListTable', () => ({ RecordListTable: ({ rows, selectedIds, onToggle, onSelectAll }: {
  rows: RecordListRow[]; selectedIds: string[]; onToggle: (id: string) => void; onSelectAll: (checked: boolean) => void;
}) => (<>
  <button onClick={() => onSelectAll(true)}>select all</button>
  {rows.map(({ id }) => <button aria-pressed={selectedIds.includes(id)} key={id} onClick={() => onToggle(id)}>{id}</button>)}
</>) }));

import ReportsClientPage from './ReportsClientPage';

const reports = Array.from({ length: 501 }, (_, index) => ({
  id: `report-${index + 1}`,
  start_at: '2026-10-01T00:00:00Z', end_at: '2026-10-01T01:00:00Z',
  created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z',
  status: 'pending', approved_at: null,
  clients: { id: 'client', name: '同名', organization_id: 'org' },
  helper: { name: 'Helper' }, report_values: { helpers: [] },
  segment_id: null, segment: null,
})) as Report[];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const start = async () => {
  const view = render(<ReportsClientPage />);
  await screen.findByRole('button', { name: 'report-1' });
  return view;
};

beforeEach(() => {
  vi.clearAllMocks();
  state.scope = 'all';
  state.orgId = 'org'; state.actor = 'user'; state.ready = true;
  state.isExportView = false;
  state.listeners.clear(); state.revalidate.mockResolvedValue(undefined);
  state.loadCount.mockResolvedValue(0);
  state.loadPage.mockImplementation(async (_filters, page: number) => ({ reports: reports.slice(page * 50, page * 50 + 50), total: reports.length }));
  state.loadAll.mockResolvedValue(reports);
  state.confirm.mockResolvedValue(true);
  state.transition.mockResolvedValue({ ok: true, data: undefined });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('report pagination integration', () => {
  it.each(['success', 'error'] as const)('renders the first page while the AI request is pending, then handles %s independently', async (outcome) => {
    let finish!: () => void;
    state.loadCount.mockImplementationOnce(() => new Promise<number>((resolve, reject) => {
      finish = outcome === 'error' ? () => reject(new Error('synthetic')) : () => resolve(17);
    }));
    await start();
    expect(screen.getByText('検索結果: 501 件')).toBeTruthy();
    expect(screen.queryByText(/管理者の確認を待っています/)).toBeNull();
    expect(state.loadPage).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(screen.getByRole('button', { name: 'report-1' })).toBeTruthy();
    if (outcome === 'success') expect(screen.getByText(/管理者の確認を待っています/).textContent).toContain('17');
    else {
      expect(screen.queryByRole('alert')).toBeNull();
      expect(console.error).toHaveBeenCalled();
    }
  });

  it('keeps export filters available with a failed result, but never enables export before recovery', async () => {
    state.isExportView = true;
    state.loadPage.mockRejectedValueOnce(new Error('synthetic network details'));
    render(<ReportsClientPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('記録の読み込みに失敗しました');
    expect(screen.getByText('検索結果を表示できません')).toBeTruthy();
    expect(screen.queryByText('検索結果: 0 件')).toBeNull();
    expect(screen.queryByText('synthetic network details')).toBeNull();
    expect(screen.getByLabelText('開始日')).toBeTruthy();
    expect(screen.getByRole('button', { name: '検索' })).toBeTruthy();
    for (const name of ['CSV', '交通費精算CSV', 'PDF', '全件帳票作成']) {
      const button = screen.getByRole<HTMLButtonElement>('button', { name });
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(state.loadAll).not.toHaveBeenCalled();
    click('再試行');
    await screen.findByRole('button', { name: 'report-1' });
    expect(screen.getByText('検索結果: 501 件')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'CSV' }).disabled).toBe(false);
  });

  it('still replaces the list with session recovery when authentication is required', async () => {
    state.isExportView = true;
    state.loadPage.mockRejectedValueOnce(new ActionResultError('SESSION_EXPIRED', '再ログインが必要です'));
    render(<ReportsClientPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('再ログインが必要です');
    expect(screen.queryByRole('button', { name: '検索' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
  });

  it('reaches record 501 and sends earlier and later selections once in table order for the existing bulk action', async () => {
    await start();
    click('report-1');
    for (let page = 1; page <= 10; page++) {
      click('次へ');
      await screen.findByRole('button', { name: `report-${page * 50 + 1}` });
    }
    expect(screen.getByText('11 / 11 ページ')).toBeTruthy();
    click('report-501');
    expect(screen.getByText('2 件選択中')).toBeTruthy();
    click('一括承認');
    await waitFor(() => expect(state.transition).toHaveBeenCalledWith('org', ['report-1', 'report-501'], 'approve'));
    expect(state.transition).toHaveBeenCalledOnce();
    expect(state.loadAll).not.toHaveBeenCalled();
  });

  it('keeps the established atomic bulk limit and clears selection when filters change', async () => {
    const { rerender } = await start();
    click('select all');
    await screen.findByText('501 件選択中');
    click('一括承認');
    expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('100件まで'), 'warning');
    expect(state.transition).not.toHaveBeenCalled();
    state.scope = 'approved';
    rerender(<ReportsClientPage />);
    await screen.findByRole('button', { name: 'report-1' });
    expect(screen.queryByText('501 件選択中')).toBeNull();
    expect(state.loadPage).toHaveBeenLastCalledWith(expect.objectContaining({ filterStatus: 'approved' }), 0, expect.any(AbortSignal));
  });

  it('moves to the nearest valid page after the last page disappears', async () => {
    await start();
    for (let page = 1; page <= 10; page++) {
      click('次へ');
      await screen.findByRole('button', { name: `report-${page * 50 + 1}` });
    }
    state.loadPage.mockClear();
    state.loadPage.mockImplementation(async (_filters, page: number) => ({
      reports: reports.slice(page * 50, Math.min(page * 50 + 50, 500)), total: 500,
    }));
    await act(async () => { await Promise.all([...state.listeners].map((listener) => listener())); });
    await screen.findByRole('button', { name: 'report-500' });
    expect(screen.getByText('10 / 10 ページ')).toBeTruthy();
    expect(screen.getByText('検索結果: 500 件')).toBeTruthy();
    expect(state.loadPage.mock.calls.map(([, page]) => page)).toEqual([10, 9]);
  });

  it.each(['refresh', 'filter'] as const)('aborts a pending bulk confirmation when %s invalidates the selection', async (invalidation) => {
    let answer!: (value: boolean) => void;
    state.confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    const view = await start();
    click('report-1');
    click('一括承認');
    expect(state.confirm).toHaveBeenCalledOnce();
    if (invalidation === 'refresh') {
      await act(async () => { await Promise.all([...state.listeners].map((listener) => listener())); });
    } else {
      state.scope = 'approved';
      view.rerender(<ReportsClientPage />);
    }
    await act(async () => answer(true));
    await screen.findByRole('button', { name: 'report-1' });
    expect(screen.queryByText('1 件選択中')).toBeNull();
    expect(state.revalidate).not.toHaveBeenCalled();
    expect(state.transition).not.toHaveBeenCalled();
  });

  it('does not replay an ambiguous bulk transition, reads exact selected IDs and refreshes the same list', async () => {
    await start();
    state.transition.mockRejectedValueOnce(new Error('lost response'));
    state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
    click('report-1'); click('一括承認');
    await screen.findByText(/同じ操作を再送せず/);
    expect(screen.queryByRole('button', { name: '一括承認' })).toBeNull();
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
    expect(state.readTransition).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org' }), ['report-1'], expect.anything());
    expect(state.transition).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: 'report-1' });
  });

  it('preserves ambiguous outcome across a transient filter route and reads only the original pinned filter and selection', async () => {
    state.scope = 'pending';
    const view = await start();
    state.transition.mockRejectedValueOnce(new Error('response lost'));
    click('report-1'); click('一括承認');
    await screen.findByText(/同じ操作を再送せず/);
    state.scope = 'approved'; state.ready = false;
    view.rerender(<ReportsClientPage />);
    state.ready = true; view.rerender(<ReportsClientPage />);
    await screen.findByText(/同じ操作を再送せず/);
    expect(screen.queryByRole('button', { name: 'report-1' })).toBeNull();
    state.scope = 'pending'; view.rerender(<ReportsClientPage />);
    expect(screen.queryByRole('button', { name: 'report-1' })).toBeNull();
    state.scope = 'approved'; view.rerender(<ReportsClientPage />);
    state.readTransition.mockResolvedValueOnce(null);
    click('現在の状態を確認');
    await screen.findByText(/すべて確認できません/);
    expect(screen.queryByRole('button', { name: 'report-1' })).toBeNull();
    state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
    expect(state.readTransition).toHaveBeenCalledTimes(2);
    for (const [filters, ids] of state.readTransition.mock.calls) {
      expect(filters).toMatchObject({ organizationId: 'org', filterStatus: 'pending' });
      expect(ids).toEqual(['report-1']);
    }
    expect(state.transition).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: 'report-1' });
  });

  it('keeps the workspace locked if the child filter remounts while the transition is in flight', async () => {
    const view = await start();
    let loseResponse!: () => void;
    state.transition.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      loseResponse = () => reject(new Error('response lost after filter change'));
    }));
    click('report-1'); click('一括承認');
    await screen.findByText(/結果が確認できるまで別の記録操作/);
    state.scope = 'approved'; view.rerender(<ReportsClientPage />);
    expect(screen.queryByRole('button', { name: 'report-1' })).toBeNull();
    await act(async () => loseResponse());
    await screen.findByText(/同じ操作を再送せず/);
    state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
    expect(state.readTransition).toHaveBeenCalledWith(expect.objectContaining({ filterStatus: 'all' }), ['report-1'], expect.anything());
    expect(state.transition).toHaveBeenCalledOnce();
  });

  it.each(['actor', 'organization'] as const)('does not transfer unresolved old workspace context across a changed %s', async changed => {
    const view = await start();
    let loseResponse!: () => void;
    state.transition.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      loseResponse = () => reject(new Error('old request'));
    }));
    click('report-1'); click('一括承認');
    await screen.findByText(/結果が確認できるまで別の記録操作/);
    if (changed === 'actor') state.actor = 'new-actor';
    else state.orgId = 'new-org';
    view.rerender(<ReportsClientPage />);
    await screen.findByRole('button', { name: 'report-1' });
    await act(async () => loseResponse());
    expect(screen.queryByText(/同じ操作を再送せず/)).toBeNull();
    expect(screen.queryByRole('button', { name: '現在の状態を確認' })).toBeNull();
    expect(state.readTransition).not.toHaveBeenCalled();
  });

  it('discards a readback response across a second filter remount without unlocking the original transition', async () => {
    const view = await start();
    state.transition.mockRejectedValueOnce(new Error('response lost'));
    click('report-1'); click('一括承認');
    await screen.findByText(/同じ操作を再送せず/);
    let finish!: (value: { pending: number; approved: number; remanded: number }) => void;
    state.readTransition.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    click('現在の状態を確認');
    state.scope = 'approved'; view.rerender(<ReportsClientPage />);
    await act(async () => finish({ pending: 0, approved: 1, remanded: 0 }));
    expect(screen.queryByText(/承認済み 1 件/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'report-1' })).toBeNull();
    state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
    expect(state.transition).toHaveBeenCalledOnce();
  });

});
