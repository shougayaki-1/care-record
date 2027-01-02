// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULL_PERMISSIONS } from '@/utils/permissions';
import type { Report } from '@/utils/reportExportData';

const mocks = vi.hoisted(() => ({
  loadPage: vi.fn(), push: vi.fn(), replace: vi.fn(), params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.params,
}));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: 'synthetic-org', effectivePermissions: FULL_PERMISSIONS },
  userId: 'synthetic-user', loading: false,
}) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/app/actions/reports', () => ({ auditReportExport: vi.fn(), softDeleteReports: vi.fn(), transitionReports: vi.fn() }));
vi.mock('@/app/actions/gas', () => ({ callGasApi: vi.fn() }));
vi.mock('@/app/actions/clients', () => ({ updateClientGoogleLink: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const clients = { select: () => clients, eq: () => clients, is: async () => ({ data: [], error: null }) };
  return { supabase: { from: () => clients } };
});
vi.mock('@/components/record/RecordEditor', () => ({ default: ({ review, onOpenFullRecord }: { review: { close: () => void }; onOpenFullRecord: () => void }) => <>
  <button onClick={review.close}>閉じる</button><button onClick={onOpenFullRecord}>全画面で開く</button>
</> }));
vi.mock('@/utils/recordFeedUpdates', () => ({ subscribeRecordFeed: () => () => {}, commitRecordChange: vi.fn() }));
vi.mock('@/utils/reportListData', async (original) => ({
  ...await original<typeof import('@/utils/reportListData')>(),
  loadReportPage: mocks.loadPage, loadReportAiCount: async () => 0,
}));

import ReportsClientPage from './ReportsClientPage';

const report = {
  id: 'synthetic-report', segment_id: null,
  start_at: '2026-12-31T14:55:00Z', end_at: '2026-12-31T15:05:00Z',
  created_at: '2026-12-31T15:10:00Z', updated_at: '2026-12-31T15:10:00Z',
  status: 'approved', approved_at: null,
  clients: { id: 'synthetic-client', name: '合成利用者', organization_id: 'synthetic-org' },
  helper: { name: '合成職員' }, report_values: null,
} satisfies Report;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mocks.loadPage.mockResolvedValue({ reports: [report], total: 1 });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('provided-record list date labels in JST', () => {
  it.each([
    ['削除申請を確認', '/app/reports/deletion-requests'],
    ['保存した訂正案', '/app/mcp-record-corrections'],
  ])('retains the low-frequency %s route in the other-actions menu', async (label, href) => {
    mocks.params = new URLSearchParams('recordStatus=approved');
    render(<ReportsClientPage />);
    const more = await screen.findByRole('button', { name: 'その他の記録操作' });
    await screen.findByRole('button', { name: /合成利用者.*の原本を確認/ });
    expect(screen.queryByRole('button', { name: label })).toBeNull();
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole('menuitem', { name: label }));
    expect(mocks.push).toHaveBeenCalledWith(href);
  });

  it('opens the original directly on narrow widths without clearing the independent bulk selection', async () => {
    mocks.params = new URLSearchParams('recordStatus=approved');
    render(<ReportsClientPage />);
    const row = await screen.findByRole('button', { name: /合成利用者.*の原本を確認/ });
    const selection = screen.getByRole('checkbox', { name: '合成利用者の記録を選択' }) as HTMLInputElement;
    fireEvent.click(selection);
    fireEvent.click(row);
    expect(screen.queryByRole('region', { name: '提供記録の原本' })).toBeNull();
    expect(selection.checked).toBe(true);
    expect(mocks.loadPage).toHaveBeenCalledTimes(1);
    expect(mocks.push.mock.calls[0][0]).toContain('reportId=synthetic-report');
  });

  it('returns from an original pane to its selected row, without changing the bulk selection', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 88rem'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    mocks.params = new URLSearchParams('recordStatus=approved');
    render(<ReportsClientPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: '合成利用者の記録を選択' }));
    fireEvent.click(await screen.findByRole('button', { name: /合成利用者.*の原本を確認/ }));
    const panel = screen.getByRole('region', { name: '提供記録の原本' });
    expect(document.activeElement).toBe(panel);
    fireEvent.click(await within(panel).findByRole('button', { name: '閉じる' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /合成利用者.*の原本を確認/ }));
    expect((screen.getByRole('checkbox', { name: '合成利用者の記録を選択' }) as HTMLInputElement).checked).toBe(true);
    expect(mocks.loadPage).toHaveBeenCalledTimes(1);
  });

  it('opens the explicitly labelled original based on actual work width and keeps it mounted while narrowing', async () => {
    let resize: ResizeObserverCallback | undefined;
    vi.stubGlobal('ResizeObserver',class {
      constructor(callback: ResizeObserverCallback) { resize=callback; }
      observe() {} disconnect() {}
    });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches:false, addEventListener:vi.fn(), removeEventListener:vi.fn(), media:query }));
    mocks.params = new URLSearchParams('recordStatus=approved');
    render(<ReportsClientPage />);
    const entry=await screen.findByRole('button',{name:/合成利用者.*の原本を確認/});
    expect(entry.textContent).toContain('原本を確認');
    expect(resize).toBeDefined();
    // Viewport can be below the old 88rem threshold while the work area fits.
    act(() => resize?.([{contentRect:{width:1040}} as ResizeObserverEntry],{} as ResizeObserver));
    fireEvent.click(entry);
    const panel=screen.getByRole('region',{name:'提供記録の原本'});
    const close=await within(panel).findByRole('button',{name:'閉じる'});
    expect(mocks.push).not.toHaveBeenCalled();
    act(() => resize?.([{contentRect:{width:500}} as ResizeObserverEntry],{} as ResizeObserver));
    expect(screen.getByRole('region',{name:'提供記録の原本'})).toBe(panel);
    expect(within(panel).getByRole('button',{name:'閉じる'})).toBe(close);
    fireEvent.click(close);
    expect(screen.queryByRole('region',{name:'提供記録の原本'})).toBeNull();
    expect(mocks.loadPage).toHaveBeenCalledOnce();
  });

  it('opens output on the same search and returns without silently selecting previous bulk targets', async () => {
    mocks.params=new URLSearchParams('status=unapproved&from=&to=2026-10-20&order=asc&orderBy=client_name');
    const view=render(<ReportsClientPage />);
    const selection=await screen.findByRole('checkbox',{name:'合成利用者の記録を選択'});
    fireEvent.click(selection);
    fireEvent.click(screen.getByRole('button',{name:'帳票・出力'}));
    const outputUrl=new URL(mocks.push.mock.lastCall![0],'http://localhost');
    expect(Object.fromEntries(outputUrl.searchParams)).toMatchObject({view:'export',status:'unapproved',from:'',to:'2026-10-20',order:'asc',orderBy:'client_name'});
    mocks.params=outputUrl.searchParams;
    view.rerender(<ReportsClientPage />);
    await screen.findByRole('button',{name:'CSV'});
    expect(screen.getByText('出力対象：検索結果のすべての記録')).toBeTruthy();
    expect((screen.getByRole('checkbox',{name:'合成利用者の記録を選択'}) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button',{name:'記録一覧へ戻る'}));
    const listUrl=new URL(mocks.push.mock.lastCall![0],'http://localhost');
    expect(listUrl.searchParams.get('view')).toBeNull();
    expect(Object.fromEntries(listUrl.searchParams)).toMatchObject({status:'unapproved',from:'',to:'2026-10-20',order:'asc',orderBy:'client_name'});
    mocks.params=listUrl.searchParams;
    view.rerender(<ReportsClientPage />);
    await screen.findByRole('button',{name:/合成利用者.*の原本を確認/});
    expect(mocks.loadPage.mock.lastCall?.[0]).toMatchObject({onlyPending:true,startDate:'',endDate:'2026-10-20',order:'asc',orderBy:'client_name'});
  });

  it('requires a new target rather than enabling a broader export if the restored client is unavailable',async()=>{
    mocks.params=new URLSearchParams('view=export&exportScope=restored&clientId=00000000-0000-4000-8000-000000000001&shiftId=00000000-0000-4000-8000-000000000002');
    const view=render(<ReportsClientPage/>);
    const csv=await screen.findByRole<HTMLButtonElement>('button',{name:'CSV'});
    expect(await screen.findByText('指定の利用者を確認できません。出力対象を選び直してください。')).toBeTruthy();
    expect(csv.disabled).toBe(true);
    expect(mocks.loadPage.mock.lastCall?.[0]).toMatchObject({filterClientId:'00000000-0000-4000-8000-000000000001',filterShiftId:'00000000-0000-4000-8000-000000000002'});
    expect(screen.queryByRole('button',{name:'CSV'})?.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'記録一覧へ戻る'}));
    mocks.params=new URL(mocks.push.mock.lastCall![0],'http://localhost').searchParams;
    expect(mocks.params.get('exportScope')).toBe('restored');
    view.rerender(<ReportsClientPage/>);
    expect(await screen.findByText('指定の利用者を確認できません。出力対象を選び直してください。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'帳票・出力'}));
    mocks.params=new URL(mocks.push.mock.lastCall![0],'http://localhost').searchParams;
    expect(mocks.params.get('exportScope')).toBe('restored');
    view.rerender(<ReportsClientPage/>);
    expect((await screen.findByRole<HTMLButtonElement>('button',{name:'CSV'})).disabled).toBe(true);
    expect(mocks.loadPage.mock.lastCall?.[0]).toMatchObject({filterClientId:'00000000-0000-4000-8000-000000000001',filterShiftId:'00000000-0000-4000-8000-000000000002'});
  });

  it.each(['list', 'export'] as const)('shows both sides of the JST year boundary in the %s view', async (view) => {
    mocks.params = new URLSearchParams('from=2026-12-31&to=2027-01-01');
    if (view === 'export') mocks.params.set('view', 'export');
    render(<ReportsClientPage />);

    const desktop = within(await screen.findByRole('table'));
    expect(desktop.getByText('2026/12/31 23:55 〜')).toBeTruthy();
    expect(desktop.getByText('2027/01/01 00:05')).toBeTruthy();
    // Only one responsive list is mounted.
    expect(screen.getAllByText('2026/12/31 23:55 〜')).toHaveLength(1);
    expect(screen.getAllByText('2027/01/01 00:05')).toHaveLength(1);
    expect(mocks.loadPage).toHaveBeenCalledWith(expect.objectContaining({
      startDate: '2026-12-31', endDate: '2027-01-01', filterStatus: view === 'export' ? 'approved' : 'all',
    }), 0, expect.any(AbortSignal));
    fireEvent.click(desktop.getByRole('button', { name: view === 'export' ? '詳細' : /合成利用者.*の原本を確認/ }));
    expect(mocks.push).toHaveBeenCalledOnce();
    const link = new URL(mocks.push.mock.calls[0][0], 'http://localhost');
    expect(link.pathname).toBe('/app/record/synthetic-client');
    expect(link.searchParams.get('reportId')).toBe('synthetic-report');
    expect(link.searchParams.get('draftKey')).toBeTruthy();
  });

  it.each([
    ['null', { start_at: null, end_at: null }],
    ['omitted', {}],
    ['blank', { start_at: ' ', end_at: '' }],
  ] as const)('never displays an invented date when stored timestamps are %s', async (_case, timestamps) => {
    mocks.params = new URLSearchParams('view=export&from=2026-12-31&to=2027-01-01');
    const row: Omit<Report, 'start_at' | 'end_at'> & { start_at?: string | null; end_at?: string | null } = { ...report };
    delete row.start_at;
    delete row.end_at;
    mocks.loadPage.mockResolvedValue({ reports: [{ ...row, ...timestamps }], total: 1 });

    render(<ReportsClientPage />);
    const desktop = within(await screen.findByRole('table'));
    expect(desktop.getByText('合成利用者')).toBeTruthy();
    expect(desktop.queryAllByText(/1970\/01\/01/)).toHaveLength(0);
    expect(desktop.getByText('— 〜')).toBeTruthy();
    expect(desktop.getByText('—')).toBeTruthy();
  });
});
