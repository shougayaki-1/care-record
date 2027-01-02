// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
import { ActionResultError } from '@/utils/actionResult';
import { FULL_PERMISSIONS } from '@/utils/permissions';
import type { Report } from '@/utils/reportExportData';
import { clearReportListRecordReturn, completeReportListReturn, rememberReportListReturn } from '@/utils/reportListRecordReturn';
import type { RecordListRow } from '@/components/record/RecordListTable';
import { completeReportExportSettingsReturn } from '@/utils/reportExportSettingsReturn';

const state = vi.hoisted(() => ({
  loadPage: vi.fn(),
  loadCount: vi.fn(),
  readTransition: vi.fn(),
  loadAll: vi.fn(), revalidate: vi.fn(),
  renderActions: false,
  listeners: new Set<() => Promise<unknown>>(),
  scope: 'all',
  orgId: 'org', actor: 'user', ready: true,
  isExportView: false, push: vi.fn(), returnToken: null as string | null, shiftId: null as string | null,
  confirm: vi.fn(),
  toast: vi.fn(),
  transition: vi.fn(),
  realWorkspace: false,
  authEvent: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
}));
vi.mock('@/context/WorkspaceContext', async (original) => {
  const actual=await original<typeof import('@/context/WorkspaceContext')>();
  return {...actual,useWorkspace:()=>state.realWorkspace ? actual.useWorkspace() : {
    currentOrg: { id: state.orgId, effectivePermissions: FULL_PERMISSIONS }, userId: state.actor, loading:false,
  }};
});
vi.mock('@/app/actions/user',()=>({setLastOrganization:vi.fn()}));
vi.mock('@/components/auth/RecoveryLogoutButton',()=>({RecoveryLogoutButton:()=>null}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }),usePathname:()=>'/app/reports' }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/reports', () => ({ auditReportExport: vi.fn(), softDeleteReports: vi.fn(), transitionReports: state.transition }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: vi.fn() }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const empty = { select: () => empty, eq: () => empty, is: async () => ({ data: [], error: null }) };
  return { supabase: { from: (table:string) => table==='organization_members'?{select:()=>({eq:async()=>({data:[{role:'owner',organizations:{id:'org',name:'Synthetic org'},organization_member_roles:[]}],error:null})})}:table==='profiles'?{select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})})}:empty,
    auth:{onAuthStateChange:(callback:typeof state.authEvent)=>{state.authEvent=callback;return {data:{subscription:{unsubscribe:vi.fn()}}};}}
  } };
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
  filterShiftId: state.shiftId, order: 'asc', orderBy: 'start_at', isCurrentMonth: false, ready: state.ready, isExportView: state.isExportView, reportReturnToken: state.returnToken,
  setFilterClientId: vi.fn(), setFilterStatus: vi.fn(), setStartDate: vi.fn(), setEndDate: vi.fn(),
  setOnlyPending: vi.fn(), setOrder: vi.fn(), setOrderBy: vi.fn(), resetFilters: vi.fn(), cancelCanonicalReplace: vi.fn(),
}) }));
vi.mock('@/components/record/RecordListFilterBar', () => ({ RecordListFilterBar: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/components/record/RecordListTable', () => ({ RecordListTable: ({ rows, selectedIds, onToggle, onSelectAll, onPreview }: {
  rows: RecordListRow[]; selectedIds: string[]; onToggle: (id: string) => void; onSelectAll: (checked: boolean) => void; onPreview?: (id: string) => void;
}) => (<>
  {state.renderActions && rows.map(row => <div key={row.id} data-testid={row.id}>{row.actions ?? <button data-record-preview={row.id} onClick={() => onPreview?.(row.id)}>詳細</button>}</div>)}
  <button onClick={() => onSelectAll(true)}>select all</button>
  {rows.map(({ id, dateWarning, actions }) => <div key={id}>
    <button aria-pressed={selectedIds.includes(id)} onClick={() => onToggle(id)}>{id}</button>
    {dateWarning && <span>{dateWarning}</span>}
    {dateWarning && (actions ?? <button {...{ 'aria-description': dateWarning }} onClick={() => onPreview?.(id)}>確認・修正</button>)}
  </div>)}
</>) }));

import ReportsClientPage from './ReportsClientPage';
import {WorkspaceProvider} from '@/context/WorkspaceContext';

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
  state.renderActions = false;
  state.realWorkspace=false;state.authEvent=null;
  state.scope = 'all';
  state.orgId = 'org'; state.actor = 'user'; state.ready = true;
  state.isExportView = false; state.returnToken = null; state.shiftId=null; clearReportListRecordReturn();
  state.listeners.clear(); state.revalidate.mockResolvedValue(undefined);
  state.loadCount.mockResolvedValue(0);
  state.loadPage.mockImplementation(async (_filters, page: number) => ({ reports: reports.slice(page * 50, page * 50 + 50), total: reports.length }));
  state.loadAll.mockResolvedValue(reports);
  state.confirm.mockResolvedValue(true);
  state.transition.mockImplementation(async (_org: string, ids: string[]) =>
    ({ ok: true, data: { success: true, updated: ids.length } }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('report pagination integration', () => {
  it('explains reversed and over-24h periods separately while accepting zero and exactly 24h', async () => {
    const ends = ['2026-09-30T23:59:59Z', '2026-10-02T00:00:01Z', '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'];
    state.loadPage.mockResolvedValueOnce({
      reports: ends.map((end_at, i) => ({ ...reports[i], end_at })), total: ends.length,
    });
    await start();
    const buttons = screen.getAllByRole('button', { name: '確認・修正' });
    expect(buttons.map(button => button.getAttribute('aria-description'))).toEqual([
      '終了日時が開始日時より前です', '期間が24時間を超えています',
    ]);
  });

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

  it('opens only the fixed Drive settings route with an opaque scope-bound receipt, preserving the shift and no selection', async () => {
    state.isExportView = true;
    state.shiftId='00000000-0000-4000-8000-000000000002';
    await start();
    click('report-1');
    click('出力先の設定');
    expect(state.push).toHaveBeenCalledOnce();
    const settings=new URL(state.push.mock.lastCall![0],'https://example.test');
    expect(settings.pathname).toBe('/app/settings');
    expect([...settings.searchParams.keys()].sort()).toEqual(['exportReturn','from','tab']);
    expect(settings.searchParams.get('tab')).toBe('google');
    expect(settings.searchParams.get('from')).toBe('report-export');
    const href=completeReportExportSettingsReturn({userId:state.actor,organizationId:state.orgId},settings.searchParams.get('exportReturn')!)!;
    const dest=new URL(href,'https://example.test');
    expect(dest.pathname).toBe('/app/reports');
    expect(Object.fromEntries(dest.searchParams)).toMatchObject({shiftId:state.shiftId,recordStatus:'all',view:'export',exportScope:'restored'});
    expect(href).not.toContain('report-1');
    expect(state.loadAll).not.toHaveBeenCalled();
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
    expect(screen.getByRole('button', { name: '一覧を更新' })).toBeTruthy();
    for (const name of ['CSV', '交通費精算CSV', 'PDF', '検索結果の帳票を作成（Google Drive）']) {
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
    expect(screen.queryByRole('button', { name: '一覧を更新' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'CSV' })).toBeNull();
  });

  it.each(['next', 'empty', 'elsewhere'])('restores focus after confirmed approval and refreshed rows: %s', async mode => {
    state.renderActions = true;
    state.loadPage.mockResolvedValueOnce({ reports: reports.slice(0, 3), total: 3 });
    await start();
    click('report-2');
    const next = mode === 'empty' ? [] : [reports[0], reports[2]];
    state.loadPage.mockResolvedValueOnce({ reports: next, total: next.length });
    const search = screen.getByRole('button', { name: '一覧を更新' });
    state.transition.mockImplementationOnce(async () => {
      await Promise.all([...state.listeners].map(refresh => refresh()));
      if (mode === 'elsewhere') search.focus();
      return { ok: true, data: { success: true, updated: 1 } };
    });
    click('一括承認');
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith('一括承認しました'));
    const target = mode === 'empty' ? screen.getByText('検索結果: 0 件') : mode === 'elsewhere'
      ? search : screen.getByTestId('report-3').querySelector('button');
    await waitFor(() => expect(document.activeElement === target).toBe(true));
    expect(state.transition).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('report-2')).toBeNull();
  });

  it.each(['present', 'removed', 'clamped'] as const)('resumes the detail-origin page and fresh row focus: %s', async mode => {
    state.renderActions = true;
    const reportId = '00000000-0000-4000-8000-000000000101';
    const clientId = '00000000-0000-4000-8000-000000000001';
    const target = { ...reports[100], id: reportId, clients: { ...reports[100].clients, id: clientId } } as Report;
    const initial = [...reports.slice(0,100), target, ...reports.slice(101)];
    state.loadPage.mockImplementation(async (_filters, page: number) => ({ reports: initial.slice(page * 50, page * 50 + 50), total: initial.length }));
    const list = await start();
    click('次へ'); await screen.findByRole('button', { name: 'report-51' });
    click('次へ'); await screen.findByRole('button', { name: reportId });
    fireEvent.click(within(screen.getByTestId(reportId)).getByRole('button', { name: '詳細' }));
    const route = new URL(state.push.mock.calls.at(-1)![0], 'https://example.test');
    const href = completeReportListReturn({ userId: state.actor, organizationId: state.orgId, clientId, reportId, draftKey: route.searchParams.get('draftKey')! });
    expect(href).toBeTruthy();
    list.unmount();
    const next = mode === 'removed' ? initial.filter(r => r.id !== reportId) : mode === 'clamped' ? initial.slice(0,100) : initial;
    state.loadPage.mockClear();
    state.loadPage.mockImplementation(async (_filters, page: number) => ({ reports: next.slice(page * 50, page * 50 + 50), total: next.length }));
    state.returnToken = new URL(href!, 'https://example.test').searchParams.get('reportReturn');
    render(<ReportsClientPage />);
    const expectedPage = mode === 'clamped' ? 1 : 2;
    await screen.findByText(`${expectedPage + 1} / ${Math.ceil(next.length/50)} ページ`);
    expect(state.loadPage.mock.calls[0]?.[1]).toBe(2);
    expect(state.loadPage.mock.calls.every(call => call[1] !== 0)).toBe(true);
    const focusId = mode === 'present' ? reportId : mode === 'removed' ? 'report-102' : 'report-51';
    const button = within(screen.getByTestId(focusId)).getByRole('button', { name: '詳細' });
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(screen.getByRole('button', { name: focusId }).getAttribute('aria-pressed')).toBe('false');
    expect(state.transition).not.toHaveBeenCalled();
  });

  it.each(['actor', 'organization', 'filters', 'direct', 'forbidden'] as const)('does not restore an unverified position or unauthorized row: %s', async mode => {
    const scope = { userId: state.actor, organizationId: state.orgId, clientId: '00000000-0000-4000-8000-000000000001', reportId: '00000000-0000-4000-8000-000000000002', draftKey: '00000000-0000-4000-8000-000000000003' };
    rememberReportListReturn(scope, { organizationId: scope.organizationId, filterClientId: 'all', filterStatus: 'all', startDate: '', endDate: '', onlyPending: false, filterShiftId: null, order: 'asc', orderBy: 'start_at' }, false, false, { page: 2, index: 3 });
    state.returnToken = new URL(completeReportListReturn(scope)!, 'https://example.test').searchParams.get('reportReturn');
    if (mode === 'actor') state.actor = 'other';
    if (mode === 'organization') state.orgId = 'other';
    if (mode === 'filters') state.scope = 'approved';
    if (mode === 'direct') state.returnToken = 'unknown';
    if (mode === 'forbidden') state.loadPage.mockRejectedValueOnce(new ActionResultError('FORBIDDEN', 'アクセスできません'));
    render(<ReportsClientPage />);
    if (mode === 'forbidden') {
      await screen.findByRole('alert');
      expect(state.loadPage.mock.calls[0]?.[1]).toBe(2);
      expect(screen.queryByRole('button', { name: 'report-101' })).toBeNull();
    } else {
      await screen.findByRole('button', { name: 'report-1' });
      expect(state.loadPage.mock.calls[0]?.[1]).toBe(0);
    }
    expect(state.transition).not.toHaveBeenCalled();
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
    fireEvent.click(screen.getByText('別ページを含む選択対象を確認'));
    const chosen = within(screen.getByRole('list', { name: '一括操作の対象' })).getAllByRole('listitem');
    expect(chosen.map(item => item.textContent?.slice(-8))).toEqual(['report-1', 'report-501'.slice(-8)]);
    expect(state.loadAll).not.toHaveBeenCalled();
    click('一括承認');
    await waitFor(() => expect(state.transition).toHaveBeenCalledWith('org', ['report-1', 'report-501'], 'approve'));
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith('一括承認しました'));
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

  it.each(['一括承認', '一括差戻し'])('holds a partial %s receipt and checks both records without replay', async button => {
    await start();
    state.transition.mockResolvedValueOnce({ ok: true, data: { success: true, updated: 1 } });
    state.readTransition.mockResolvedValueOnce({ pending: 1, approved: 1, remanded: 0 });
    click('report-1'); click('report-2'); click(button);
    await screen.findByText(/同じ操作を再送せず/);
    expect(screen.queryByRole('button', { name: button })).toBeNull();
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
    expect(state.readTransition).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org' }),
      ['report-1', 'report-2'], expect.anything());
    expect(state.transition).toHaveBeenCalledOnce();
  });

  it.each(['write','readback'] as const)('isolates actual bulk %s across same-user session replacement', async stage => {
    state.realWorkspace=true;
    const session=(id:string,version:number)=>({user:{id:'user'},access_token:'synthetic.'+Buffer.from(JSON.stringify({sub:'user',session_id:id,iat:version})).toString('base64url')+'.synthetic'} as Session);
    const old='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',next='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    render(<WorkspaceProvider><ReportsClientPage/></WorkspaceProvider>);
    await act(async()=>{state.authEvent!('INITIAL_SESSION',session(old,1));});
    await screen.findByRole('button',{name:'report-1'});
    let release!:()=>void;
    if(stage==='write') state.transition.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({ok:true,data:{success:true,updated:1}});}));
    else state.transition.mockRejectedValueOnce(new Error('response lost'));
    click('report-1');click('一括承認');
    await waitFor(()=>expect(state.transition).toHaveBeenCalledOnce());
    if(stage==='readback'){
      await screen.findByText(/同じ操作を再送せず/);
      state.readTransition.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({pending:0,approved:1,remanded:0});}));
      click('現在の状態を確認');
      await waitFor(()=>expect(state.readTransition).toHaveBeenCalledOnce());
    }
    await act(async()=>{state.authEvent!('TOKEN_REFRESHED',session(old,2));});
    expect(state.transition).toHaveBeenCalledOnce();
    // Same turn as auth event; React cleanup may not yet have run.
    await act(async()=>{state.authEvent!('SIGNED_IN',session(next,3));release();});
    await screen.findByRole('button',{name:'report-1'});
    expect(screen.getByRole('button',{name:'report-1'}).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText(/同じ操作を再送せず|承認済み 1 件/)).toBeNull();
    expect(state.transition).toHaveBeenCalledOnce();
    expect(state.push).not.toHaveBeenCalled();
    expect(state.toast).not.toHaveBeenCalledWith('一括承認しました');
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

describe('bulk recovery handoff', () => {
  async function recoverMixedSelection() {
    state.transition.mockRejectedValueOnce(new Error('lost response'));
    state.readTransition.mockResolvedValueOnce({ pending: 1, approved: 1, remanded: 0 });
    await start();
    click('report-1'); click('report-2'); click('一括承認');
    const read = await screen.findByRole('button', { name: '現在の状態を確認' });
    read.focus();
    fireEvent.click(read);
    const summary = await screen.findByText(/承認待ち 1 件、承認済み 1 件/);
    expect(state.readTransition).toHaveBeenCalledWith(expect.anything(), ['report-1', 'report-2'], expect.anything());
    expect(state.transition).toHaveBeenCalledOnce();
    return summary;
  }
  it.each(['report-3', 'select all'])('clears the previous counts on a new selection via %s', async target => {
    await recoverMixedSelection();
    click(target);
    await waitFor(() => expect(screen.queryByText(/承認待ち 1 件、承認済み 1 件/)).toBeNull());
  });
  it('preserves keyboard focus moved elsewhere during a remand readback', async () => {
    let finish!: () => void;
    state.transition.mockRejectedValueOnce(new Error('lost response'));
    state.readTransition.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ pending: 0, approved: 0, remanded: 1 });
    }));
    await start();
    click('report-1'); click('一括差戻し');
    const read = await screen.findByRole('button', { name: '現在の状態を確認' });
    await waitFor(() => expect(document.activeElement === read.closest('[role="alert"]')).toBe(true));
    fireEvent.click(read);
    const search = screen.getByRole('button', { name: '一覧を更新' });
    search.focus();
    await act(async () => finish());
    await screen.findByText(/差戻し 1 件/);
    expect(document.activeElement).toBe(search);
    expect(state.transition).toHaveBeenCalledOnce();
  });
  it('hands focus to the readback summary when its trigger is removed', async () => {
    const summary = await recoverMixedSelection();
    await waitFor(() => expect(document.activeElement === summary.closest('[role="alert"]')).toBe(true));
  });
});

it.each(['42501', 'PGRST301', 'NETWORK'])('keeps counts hidden and the original action locked when list refresh fails (%s)', async code => {
  await start();
  state.transition.mockRejectedValueOnce(new Error('lost response'));
  state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
  click('report-1'); click('一括承認');
  await screen.findByRole('button', { name: '現在の状態を確認' });
  state.loadPage.mockRejectedValueOnce({ code, message: 'internal details' });
  click('現在の状態を確認');
  const message = code === '42501' ? /この操作を行う権限がありません/ :
    code === 'PGRST301' ? /ログインし直して現在の記録を確認/ : /対象の現在の状態を読み込めませんでした/;
  await screen.findByText(message);
  expect(screen.queryByText(/承認済み 1 件/)).toBeNull();
  expect(screen.queryByText(/internal details/)).toBeNull();
  expect(screen.queryByRole('button', { name: '一括承認' })).toBeNull();
  if (code === 'NETWORK') {
    state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
    click('現在の状態を確認');
    await screen.findByText(/承認済み 1 件/);
  } else {
    expect(screen.queryByRole('button', { name: '現在の状態を確認' })).toBeNull();
  }
  expect(state.transition).toHaveBeenCalledOnce();
});

it('prioritizes a newer forbidden refresh over a superseded readback', async () => {
  await start();
  state.transition.mockRejectedValueOnce(new Error('lost response'));
  state.readTransition.mockResolvedValueOnce({ pending: 0, approved: 1, remanded: 0 });
  click('report-1'); click('一括承認');
  await screen.findByRole('button', { name: '現在の状態を確認' });
  let finish!: () => void;
  state.loadPage.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ reports: [], total: 0 });
  })).mockRejectedValueOnce({ code: '42501' });
  click('現在の状態を確認');
  await waitFor(() => expect(finish).toBeDefined());
  await act(async () => { await Promise.all([...state.listeners].map(listener => listener())); });
  await act(async () => finish());
  expect(await screen.findByText(/この操作を行う権限がありません/)).toBeTruthy();
  expect(screen.queryByText(/一覧が更新されました|承認済み 1 件/)).toBeNull();
  expect(screen.queryByRole('button', { name: '現在の状態を確認' })).toBeNull();
  expect(state.transition).toHaveBeenCalledOnce();
});

it('waits for the closing confirmation dialog before focusing the recovery notice', async () => {
  await start();
  state.transition.mockRejectedValueOnce(new Error('lost response'));
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.tabIndex = -1;
  document.body.append(dialog);
  try {
    click('report-1'); click('一括承認');
    dialog.focus();
    const read = await screen.findByRole('button', { name: '現在の状態を確認' });
    expect(document.activeElement).toBe(dialog);
    dialog.remove();
    await waitFor(() => expect(document.activeElement === read.closest('[role="alert"]')).toBe(true));
  } finally {
    dialog.remove();
  }
});

it('focuses the access notice when a background rejection removes the focused retry button', async () => {
  await start();
  state.transition.mockRejectedValueOnce(new Error('lost response'));
  click('report-1'); click('一括承認');
  const read = await screen.findByRole('button', { name: '現在の状態を確認' });
  read.focus();
  state.loadPage.mockRejectedValueOnce({ code: '42501' });
  await act(async () => { await Promise.all([...state.listeners].map(listener => listener())); });
  const message = await screen.findByText(/この操作を行う権限がありません/);
  expect(document.activeElement === message.closest('[role="alert"]')).toBe(true);
  expect(screen.queryByRole('button', { name: '現在の状態を確認' })).toBeNull();
  expect(state.transition).toHaveBeenCalledOnce();
});
