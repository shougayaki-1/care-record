// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FULL_PERMISSIONS } from '@/utils/permissions';
const mocks = vi.hoisted(() => ({ feed: vi.fn(), work: vi.fn(), toast: vi.fn(), loading: false, org: { id: 'org', role: 'owner' } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { ...mocks.org, effectivePermissions: FULL_PERMISSIONS }, loading: mocks.loading }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock('@/app/actions/recordFeed', () => ({ getMyRecordFeed: mocks.feed }));
vi.mock('@/app/actions/internalWork', () => ({ getInternalWorkPageData: mocks.work }));
vi.mock('@/components/internal-work/InternalWorkDialog', () => ({ default: () => null }));
import HistoryPage from './page';
import InternalWorkPage from '../internal-work/page';
beforeEach(() => { vi.resetAllMocks(); mocks.loading = false; });
afterEach(cleanup);
it.each(['history', 'work'])('does not render empty %s data after a failed read and supports retry', async kind => {
  const load = kind === 'history' ? mocks.feed : mocks.work;
  load.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '安全な読取失敗' } })
    .mockResolvedValueOnce({ ok: true, data: kind === 'history' ? [] : { viewScope: 'all', records: [], staffOptions: [] } });
  mocks.loading = true;
  const Page = kind === 'history' ? HistoryPage : InternalWorkPage;
  const view = render(<Page />);
  expect(screen.getByLabelText('読み込み中').getAttribute('aria-busy')).toBe('true');
  expect(load).not.toHaveBeenCalled();
  mocks.loading = false;
  view.rerender(<Page />);
  expect(screen.queryByLabelText('読み込み中')).toBeNull();
  expect((await screen.findByText('安全な読取失敗')).closest('[role="alert"]')).toBeTruthy();
  const emptyText = kind === 'history' ? '記録がありません' : 'この月の内勤実績はありません';
  expect(screen.queryByText(emptyText)).toBeNull();
  expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(await screen.findByText(emptyText)).toBeTruthy();
});
