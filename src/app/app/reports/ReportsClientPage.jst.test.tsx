// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  it('returns from preview to the same row without a second read or a change to the bulk selection', async () => {
    mocks.params = new URLSearchParams('recordStatus=approved');
    render(<ReportsClientPage />);
    const row = await screen.findByRole('button', { name: /合成利用者.*の概要/ });
    const selection = screen.getByRole('checkbox', { name: '合成利用者の記録を選択' }) as HTMLInputElement;
    fireEvent.click(selection);
    fireEvent.click(row);
    const panel = screen.getByRole('region', { name: '提供記録の概要' });
    expect(document.activeElement).toBe(panel);
    expect(panel.textContent).toContain('承認済');
    expect(panel.textContent).toContain('合成職員');
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(document.activeElement).toBe(row);
    expect(selection.checked).toBe(true);
    expect(mocks.loadPage).toHaveBeenCalledTimes(1);
    fireEvent.click(row);
    fireEvent.click(screen.getByRole('button', { name: '原本を開く' }));
    expect(mocks.push.mock.calls[0][0]).toContain('reportId=synthetic-report');
  });

  it('returns from an automatic preview to the current page when another row was open before paging', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 80rem'), addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    mocks.params = new URLSearchParams('recordStatus=approved');
    mocks.loadPage.mockResolvedValueOnce({ reports: [report], total: 51 }).mockResolvedValueOnce({
      reports: [{ ...report, id: 'next', clients: { ...report.clients, name: '次ページ' } }], total: 51,
    });
    render(<ReportsClientPage />);
    fireEvent.click(await screen.findByRole('button', { name: /合成利用者.*の概要/ }));
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    const next = await screen.findByRole('button', { name: /次ページ.*の概要/ });
    fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
    expect(document.activeElement).toBe(next);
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
    fireEvent.click(desktop.getByRole('button', { name: '詳細' }));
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
