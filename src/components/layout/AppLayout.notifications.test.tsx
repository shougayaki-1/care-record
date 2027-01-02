// @vitest-environment jsdom
import { userEvent } from 'storybook/test';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { useContext, useLayoutEffect } from 'react';
import { RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import type { Workspace } from '@/context/WorkspaceContext';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS } from '@/utils/permissions';
import { useAttendanceMenu } from '@/features/attendance/AttendanceNavigation';
import { destinations } from '@/features/attendance/navigation';

const state = vi.hoisted(() => ({
  pathname: '/app',
  query: '',
  workspace: null as Workspace | null,
  userId: 'notification-receiver' as string | null,
  unread: 2,
  orgList: [] as Workspace[],
  switchOrg: vi.fn(),
  routerPush: vi.fn(),
  pendingSelection: false,
  listener: undefined as (() => void) | undefined,
  from: vi.fn(),
  selectUnread: vi.fn(),
  unreadFilter: vi.fn(),
  count: vi.fn(),
  list: vi.fn(),
  markRead: vi.fn(),
  access: vi.fn(),
  getSession: vi.fn(),
  status: undefined as ((status: string) => void) | undefined,
  subscribe: vi.fn(),
  on: vi.fn(),
  removeChannel: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ orgList: state.orgList, currentOrg: state.workspace, switchOrg: state.switchOrg, userId: state.userId, workspaceSelectionPending: state.pendingSelection }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: state.routerPush, replace: vi.fn() }),
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock('@/app/actions/attendanceSettings', () => ({ getAttendanceAccess: state.access }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => null }));
vi.mock('@/components/auth/IdleTimeout', () => ({ default: () => null }));
vi.mock('@/utils/clientLogout', () => ({ logoutAndRedirect: vi.fn() }));
vi.mock('@/app/actions/user', () => ({ markNotificationRead: state.markRead, setLastOrganization: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: state.from,
    auth: { getSession: state.getSession },
    channel: () => {
      const channel = {
        on: state.on,
        subscribe: (callback: (status: string) => void) => {
          state.status = callback;
          state.subscribe(callback);
          return channel;
        },
      };
      state.on.mockImplementation((_event, _filter, callback) => {
        state.listener = callback;
        return channel;
      });
      return channel;
    },
    removeChannel: state.removeChannel,
  },
}));
import AppLayout from './AppLayout';
import { PeopleViewNavigation } from './PeopleViewNavigation';
import { logoutAndRedirect } from '@/utils/clientLogout';

beforeEach(() => {
  vi.resetAllMocks();
  state.pathname = '/app';
  state.query = '';
  state.workspace = null;
  state.orgList = [];
  state.userId = 'notification-receiver';
  state.unread = 2;
  state.pendingSelection = false;
  state.listener = undefined;
  state.status = undefined;
  state.subscribe.mockImplementation(callback => callback('SUBSCRIBED'));
  state.getSession.mockResolvedValue({ data: { session: { user: { id: 'session-receiver' } } }, error: null });
  state.count.mockImplementation(async () => ({ count: state.unread, error: null }));
  state.list.mockResolvedValue({ data: [], error: null });
  const countQuery = {
    eq: state.unreadFilter.mockReturnThis(),
    then: (resolve: (result: { count: number; error: null }) => unknown, reject: (error: unknown) => unknown) =>
      state.count().then(resolve, reject),
  };
  state.selectUnread.mockReturnValue(countQuery);
  state.from.mockImplementation((table: string) => {
    if (table === 'profiles') {
      return { select: () => ({ eq: () => ({
        maybeSingle: async () => ({ data: { name: 'Fixture account', avatar_url: null } }),
      }) }) };
    }
    return {
      select: (columns: string, options?: object) => columns === '*'
        ? { eq: () => ({ order: () => ({ limit: state.list }) }) }
        : state.selectUnread(columns, options),
    };
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

function application() {
  return <ThemeProvider theme={theme}><AppLayout aiImportEnabled={false}><p>Application</p></AppLayout></ThemeProvider>;
}

function deferredCount() {
  let resolve!: (result: { count: number; error: null }) => void;
  const promise = new Promise<{ count: number; error: null }>(done => { resolve = done; });
  return { promise, resolve };
}

describe('deletion result notification destination', () => {
  beforeEach(() => {
    state.pathname = '/app/reports/deletion-requests';
    state.workspace = { id: 'org-fixture', name: '事業所', role: 'member', effectivePermissions: EMPTY_PERMISSIONS };
  });

  it('mounts the request readback for an identified member after workspace selection', async () => {
    state.pendingSelection = true;
    const view = render(application());
    expect(screen.queryByText('Application')).toBeNull();
    state.pendingSelection = false;
    view.rerender(application());
    expect(screen.getByText('Application')).toBeTruthy();
    expect(screen.queryByText('全件表示')).toBeNull();
    await screen.findByRole('button', { name: '通知（未読2件）' });
  });

  it.each(['/app/reports', '/app/statistics', '/app/reports/deletion-requests/archive', '/app/reports/deletion-requests-extra'])(
    'keeps %s restricted to report managers', async pathname => {
      state.pathname = pathname;
      const view = render(application());
      expect(screen.queryByText('Application')).toBeNull();
      expect(screen.getByText('この画面を表示する権限がありません。')).toBeTruthy();
      state.workspace = { ...state.workspace!, effectivePermissions: FULL_PERMISSIONS };
      view.rerender(application());
      expect(screen.getByText('Application')).toBeTruthy();
      await screen.findByRole('button', { name: '通知（未読2件）' });
    },
  );

  it.each(['user', 'workspace'])('withholds request readback without a current %s', async missing => {
    if (missing === 'user') state.userId = null;
    else state.workspace = null;
    render(application());
    expect(screen.queryByText('Application')).toBeNull();
    await screen.findByRole('button', { name: '通知（未読2件）' });
  });
});

describe('notification bell count refresh', () => {
  it('uses one scoped count at startup and does not reread the session for a known user', async () => {
    render(<StrictMode>{application()}</StrictMode>);
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(state.selectUnread).toHaveBeenCalledExactlyOnceWith('id', { count: 'exact', head: true });
    expect(state.count).toHaveBeenCalledOnce();
    expect(state.unreadFilter.mock.calls).toEqual([['user_id', 'notification-receiver'], ['is_read', false]]);
    expect(state.getSession).not.toHaveBeenCalled();
    expect(state.list).not.toHaveBeenCalled();
  });

  it('waits for the subscription before taking its first snapshot so a change during the join is included', async () => {
    state.subscribe.mockImplementationOnce(() => undefined);
    render(application());
    await waitFor(() => expect(state.subscribe).toHaveBeenCalledOnce());
    expect(state.count).not.toHaveBeenCalled();
    state.unread = 5;
    act(() => state.status?.('SUBSCRIBED'));
    await screen.findByRole('button', { name: '通知（未読5件）' });
    expect(state.count).toHaveBeenCalledOnce();
  });

  it('falls back after the join grace period and refreshes after a late join', async () => {
    vi.useFakeTimers();
    state.subscribe.mockImplementationOnce(() => undefined);
    render(application());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(state.subscribe).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(990));
    expect(state.count).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByRole('button', { name: '通知（未読2件）' })).toBeTruthy();
    expect(state.count).toHaveBeenCalledOnce();
    state.unread = 4;
    await act(async () => state.status?.('SUBSCRIBED'));
    expect(screen.getByRole('button', { name: '通知（未読4件）' })).toBeTruthy();
    expect(state.count).toHaveBeenCalledTimes(2);
  });

  it('recounts after a reconnect without waiting for a new row event', async () => {
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    state.unread = 6;
    act(() => state.status?.('CHANNEL_ERROR'));
    expect(state.count).toHaveBeenCalledOnce();
    act(() => state.status?.('SUBSCRIBED'));
    await screen.findByRole('button', { name: '通知（未読6件）' });
    expect(state.count).toHaveBeenCalledTimes(2);
  });

  it('cleans up the old join timer and ignores old status callbacks when the user changes', async () => {
    vi.useFakeTimers();
    state.subscribe.mockImplementationOnce(() => undefined);
    const view = render(application());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    const oldStatus = state.status;
    expect(oldStatus).toBeDefined();
    expect(state.count).not.toHaveBeenCalled();

    state.userId = 'next-receiver';
    state.unread = 4;
    view.rerender(application());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('button', { name: '通知（未読4件）' })).toBeTruthy();
    await act(async () => {
      oldStatus?.('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(state.count).toHaveBeenCalledOnce();
    expect(state.unreadFilter.mock.calls).toEqual([['user_id', 'next-receiver'], ['is_read', false]]);
    expect(state.removeChannel).toHaveBeenCalledOnce();
  });

  it('resolves a missing user once and keeps both count and subscription scoped to that identity', async () => {
    state.userId = null;
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(state.getSession).toHaveBeenCalledOnce();
    expect(state.unreadFilter).toHaveBeenCalledWith('user_id', 'session-receiver');
    expect(state.on).toHaveBeenCalledWith('postgres_changes', {
      event: '*', schema: 'public', table: 'notifications', filter: 'user_id=eq.session-receiver',
    }, expect.any(Function));
    state.unread = 3;
    act(() => state.listener?.());
    await screen.findByRole('button', { name: '通知（未読3件）' });
    expect(state.getSession).toHaveBeenCalledOnce();
  });

  it('does not query or subscribe without a session', async () => {
    state.userId = null;
    state.getSession.mockResolvedValue({ data: { session: null }, error: null });
    render(application());
    await waitFor(() => expect(state.getSession).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: '通知' })).toBeTruthy();
    expect(state.from).not.toHaveBeenCalled();
    expect(state.on).not.toHaveBeenCalled();
  });

  it('refreshes the unread count after INSERT and UPDATE instead of blindly incrementing', async () => {
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(state.on).toHaveBeenCalledWith('postgres_changes', {
      event: '*', schema: 'public', table: 'notifications', filter: 'user_id=eq.notification-receiver',
    }, expect.any(Function));

    state.unread = 3;
    act(() => state.listener?.());
    await screen.findByRole('button', { name: '通知（未読3件）' });
    state.unread = 1;
    act(() => state.listener?.());
    await screen.findByRole('button', { name: '通知（未読1件）' });
    expect(state.count).toHaveBeenCalledTimes(3);
  });

  it('coalesces overlapping events into one follow-up count without applying the stale response', async () => {
    const initial = deferredCount();
    const followUp = deferredCount();
    state.count.mockReturnValueOnce(initial.promise).mockReturnValueOnce(followUp.promise);
    render(application());
    await waitFor(() => expect(state.count).toHaveBeenCalledOnce());
    act(() => { state.listener?.(); state.listener?.(); state.listener?.(); });
    expect(state.count).toHaveBeenCalledOnce();
    await act(async () => initial.resolve({ count: 7, error: null }));
    expect(state.count).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: '通知（未読7件）' })).toBeNull();
    await act(async () => followUp.resolve({ count: 3, error: null }));
    expect(screen.getByRole('button', { name: '通知（未読3件）' })).toBeTruthy();
  });

  it('refreshes the badge after the user marks a notification read', async () => {
    const notification = {
      id: 'local-notification', user_id: 'notification-receiver', type: 'report.remanded', category: 'action_required',
      content: '合成通知を確認', is_read: false, created_at: null, link_url: null,
    };
    state.list.mockResolvedValueOnce({ data: [notification], error: null })
      .mockResolvedValue({ data: [{ ...notification, is_read: true }], error: null });
    state.markRead.mockImplementation(async () => {
      state.unread = 1;
      return { ok: true, data: { readAt: '2026-12-19T00:00:00Z' } };
    });
    render(application());
    fireEvent.click(await screen.findByRole('button', { name: '通知（未読2件）' }));
    fireEvent.click(await screen.findByRole('button', { name: /合成通知を確認/ }));
    await screen.findByText('要対応 · 既読');
    await waitFor(() => expect(state.count).toHaveBeenCalledTimes(2));
    expect(state.markRead).toHaveBeenCalledExactlyOnceWith('local-notification');
    expect(state.list).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good count on error and can refresh to zero', async () => {
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    state.count.mockResolvedValueOnce({ count: null, error: { message: 'unavailable' } });
    await act(async () => state.listener?.());
    expect(screen.getByRole('button', { name: '通知（未読2件）' })).toBeTruthy();
    state.unread = 0;
    act(() => state.listener?.());
    await screen.findByRole('button', { name: '通知' });
  });

  it('ignores an old receiver when the header is mounted for a different user', async () => {
    const initial = deferredCount();
    state.count.mockReturnValueOnce(initial.promise);
    const view = render(application());
    await waitFor(() => expect(state.count).toHaveBeenCalledOnce());
    const oldListener = state.listener;
    state.userId = 'next-receiver';
    state.unread = 4;
    view.rerender(application());
    await screen.findByRole('button', { name: '通知（未読4件）' });
    await act(async () => {
      oldListener?.();
      initial.resolve({ count: 8, error: null });
    });
    expect(screen.getByRole('button', { name: '通知（未読4件）' })).toBeTruthy();
    expect(state.unreadFilter).toHaveBeenCalledWith('user_id', 'next-receiver');
    expect(state.removeChannel).toHaveBeenCalledOnce();
    expect(state.count).toHaveBeenCalledTimes(2);
  });

  it('removes its subscription and ignores late events after unmount', async () => {
    const view = render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    const calls = state.from.mock.calls.length;
    view.unmount();
    expect(state.removeChannel).toHaveBeenCalledOnce();
    act(() => state.listener?.());
    expect(state.from.mock.calls).toHaveLength(calls);
  });
});

describe('workspace menu while editing', () => {
  const current = { id: 'org-a', name: '合成事業所A', role: 'member', effectivePermissions: EMPTY_PERMISSIONS } satisfies Workspace;
  const other = { ...current, id: 'org-b', name: '合成事業所B' };
  const guard = vi.fn();
  function PendingRecord() {
    const menu = useContext(RecordMenuGuardContext);
    useLayoutEffect(() => menu?.register(guard, () => true), [menu]);
    return null;
  }
  beforeEach(() => {
    state.workspace = current;
    state.orgList = [current, other];
    guard.mockReturnValue(true);
  });
  const view = () => <ThemeProvider theme={theme}><AppLayout aiImportEnabled={false}><PendingRecord /></AppLayout></ThemeProvider>;
  async function select(name: string) {
    fireEvent.click(screen.getByRole('button', { name: current.name }));
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name + '$') }));
  }
  async function openAccount() {
    fireEvent.click(screen.getByRole('button', { name: 'アカウント' }));
    return screen.findByRole('menu');
  }
  it('keeps manual logout immediate without a pending edit', async () => {
    render(application());
    await openAccount();
    fireEvent.click(screen.getByRole('menuitem', { name: 'ログアウト' }));
    expect(logoutAndRedirect).toHaveBeenCalledTimes(1);
  });
  it('warns in the menu and allows returning to input without terminating the session', async () => {
    render(view());
    await openAccount();
    expect(screen.getByText(/未保存の入力や処理中の作業/)).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'ログアウト' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: '入力画面に戻る' }));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(logoutAndRedirect).not.toHaveBeenCalled();
    expect(guard).not.toHaveBeenCalled();
  });
  it('still allows explicit logout in one selection without invoking a record action', async () => {
    render(view());
    await openAccount();
    fireEvent.click(screen.getByRole('menuitem', { name: 'このままログアウト' }));
    expect(logoutAndRedirect).toHaveBeenCalledTimes(1);
    expect(guard).not.toHaveBeenCalled();
  });
  it('rechecks work started after the menu opened before allowing logout', async () => {
    let pending = false;
    function Editor() {
      const menu = useContext(RecordMenuGuardContext);
      useLayoutEffect(() => menu?.register(guard, () => pending), [menu]);
      return null;
    }
    render(<ThemeProvider theme={theme}><AppLayout aiImportEnabled={false}><Editor /></AppLayout></ThemeProvider>);
    await openAccount();
    pending = true;
    fireEvent.click(screen.getByRole('menuitem', { name: 'ログアウト' }));
    expect(logoutAndRedirect).not.toHaveBeenCalled();
    expect(screen.getByRole('menuitem', { name: 'このままログアウト' })).toBeTruthy();
  });
  it('uses the same unsaved-record guard from the menu search', async () => {
    render(view());
    const user = userEvent.setup();
    const search = await screen.findByRole('combobox', { name: 'メニューを検索' });
    await user.type(search, '自分の履歴');
    await user.click(await screen.findByRole('option', { name: '自分の履歴' }));
    expect(guard).toHaveBeenCalledWith('/app/history');
    expect(state.routerPush).not.toHaveBeenCalled();
  });
  it('keeps an unfinished record mounted on same-workspace selection', async () => {
    render(view());
    await select(current.name);
    expect(guard).not.toHaveBeenCalled();
    expect(state.switchOrg).not.toHaveBeenCalled();
  });
  it('runs the selected switch only on explicit continuation', async () => {
    render(view());
    await select(other.name);
    expect(state.switchOrg).not.toHaveBeenCalled();
    expect(guard).toHaveBeenCalledOnce();
    act(() => guard.mock.calls[0][0]());
    expect(state.switchOrg).toHaveBeenCalledExactlyOnceWith(other.id);
  });
  it('does not resume a switch after the target leaves the authorized list', async () => {
    const { rerender } = render(view());
    await select(other.name);
    state.orgList = [current];
    rerender(view());
    act(() => guard.mock.calls[0][0]());
    expect(state.switchOrg).not.toHaveBeenCalled();
  });
  it.each([current, other])('allows unguarded selection and revalidation of $name', async org => {
    render(application());
    await select(org.name);
    expect(state.switchOrg).toHaveBeenCalledExactlyOnceWith(org.id);
  });
});

it('withholds the protected page while workspace selection is unresolved but keeps the notification header mounted', async () => {
  const view = render(application());
  const header = await screen.findByRole('button', {name:'通知（未読2件）'});
  const oldPage = screen.getByText('Application');
  state.pendingSelection = true;
  view.rerender(application());
  expect(screen.queryByText('Application')).toBeNull();
  expect(screen.getByRole('status', {name:'事業所の選択状態を確認中'})).toBeTruthy();
  expect(screen.getByRole('button', {name:'通知（未読2件）'})).toBe(header);
  state.pendingSelection = false;
  view.rerender(application());
  expect(screen.getByText('Application')).not.toBe(oldPage);
});

describe('workspace drawer navigation', () => {
  beforeEach(() => {
    state.pathname = '/app/reports';
    state.access.mockResolvedValue({ ok: true, data: {} });
    state.workspace = { id: 'org-fixture', name: '事業所', role: 'member', effectivePermissions: FULL_PERMISSIONS };
    window.localStorage.removeItem('care-record-sidebar-open');
  });

  it.each([
    ['/app/reports', 'recordStatus=pending&from=2026-12-01&order=asc', '全件表示'],
    ['/app/reports', 'status=unapproved&orderBy=start_at', '未承認・差戻し'],
    ['/app/reports', 'status=unapproved&period=current_month', '今月の記録'],
    ['/app/reports', 'status=unapproved&period=current_month&shiftId=fixture&view=export', '帳票・出力'],
    ['/app/settings', 'tab=rules', '設定'],
    ['/app/statistics', 'month=2026-12&tab=staff', '統計・予実管理'],
  ])('marks a single current destination for %s?%s', async (path, query, label) => {
    state.pathname = path;
    state.query = query;
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(screen.getAllByRole('link', { current: 'page' }).map(link => link.textContent)).toEqual([label]);
  });

  it('searches only authorized menu entries and preserves the existing destination', async () => {
    const user = userEvent.setup();
    const view = render(application());
    const search = await screen.findByRole('combobox', { name: 'メニューを検索' });
    await user.type(search, '今月の記録');
    await user.click(await screen.findByRole('option', { name: '今月の記録' }));
    expect(state.routerPush).toHaveBeenCalledWith('/app/reports?period=current_month');
    await user.type(search, 'ログ');
    await user.click(await screen.findByRole('option', { name: '操作履歴' }));
    expect(state.routerPush).toHaveBeenCalledWith('/app/logs');

    // Changing permissions remounts the existing scope; old search results must
    // not be selectable, including on the otherwise unchanged header.
    state.workspace = { ...state.workspace!, effectivePermissions: EMPTY_PERMISSIONS };
    view.rerender(application());
    const restricted = await screen.findByRole('combobox', { name: 'メニューを検索' });
    await user.type(restricted, '今月の記録');
    expect(await screen.findByText('該当するメニューがありません')).toBeTruthy();
    expect(screen.queryByRole('option', { name: '今月の記録' })).toBeNull();

    state.pendingSelection = true;
    view.rerender(application());
    expect(screen.queryByRole('combobox', { name: 'メニューを検索' })).toBeNull();
  });

  it('includes the existing manual destination and opens it in a separate tab', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      const user = userEvent.setup();
      render(application());
      const search = await screen.findByRole('combobox', { name: 'メニューを検索' });
      await user.type(search, 'マニュアル');
      await user.click(await screen.findByRole('option', { name: 'マニュアル' }));
      expect(open).toHaveBeenCalledWith('/manual', '_blank', 'noopener,noreferrer');
      expect(state.routerPush).not.toHaveBeenCalled();
    } finally { open.mockRestore(); }
  });

  it('does not identify a shift-specific list as a drawer mode', async () => {
    state.query = 'shiftId=fixture&period=current_month&status=unapproved';
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(screen.queryByRole('link', { current: 'page' })).toBeNull();
  });

  it('exposes no reports toggle or current link without report access', async () => {
    state.workspace = { ...state.workspace!, effectivePermissions: EMPTY_PERMISSIONS };
    render(application());
    await screen.findByRole('button', { name: '通知（未読2件）' });
    expect(screen.queryByText('提供記録一覧')).toBeNull();
    expect(screen.queryByRole('link', { current: 'page' })).toBeNull();
  });

  it('keeps report links available without a hidden focus target in the compact desktop sidebar', async () => {
    window.localStorage.setItem('care-record-sidebar-open', 'false');
    try {
      render(application());
      await screen.findByRole('button', { name: '通知（未読2件）' });
      expect(screen.queryByRole('button', { name: '提供記録一覧' })).toBeNull();
      expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/app/reports');
    } finally {
      window.localStorage.removeItem('care-record-sidebar-open');
    }
  });

  it.each(['desktop', 'mobile'])('updates the %s management links and current page on workspace or permission changes', async mode => {
    const management = (id: string, auditLogs: boolean, backupStatus: boolean) => {
      state.workspace = { ...state.workspace!, id, effectivePermissions: {
        ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, auditLogs, backupStatus },
      } };
    };
    if (mode === 'mobile') vi.stubGlobal('matchMedia', (media: string) => ({
      media, matches: media.includes('max-width'), addEventListener() {}, removeEventListener() {},
    }));
    try {
      const user = userEvent.setup();
      state.pathname = '/app/backup';
      management('first', false, false);
      const view = render(application());
      await screen.findByRole('button', { name: '通知（未読2件）' });
      if (mode === 'mobile') {
        screen.getByRole('button', { name: 'メニューを開く' }).focus();
        await user.keyboard('{Enter}');
      }
      const check = (links: string[], selected?: string) => {
        const visible = screen.queryAllByRole('link', { name: /^(操作履歴|バックアップ閲覧)$/ });
        expect(visible.map(link => link.getAttribute('href'))).toEqual(links);
        expect(screen.queryByRole('link', { current: 'page' })?.getAttribute('href')).toBe(selected);
        expect(visible[0]?.closest('ul')?.previousElementSibling?.textContent).toBe(links.length ? '設定・運用' : undefined);
      };
      check([]);
      expect(screen.queryByText('Application')).toBeNull();
      management('first', false, true);
      view.rerender(application());
      check(['/app/backup'], '/app/backup');
      expect(screen.getByText('Application')).toBeTruthy();
      const oldLink = screen.getByRole('link', { name: 'バックアップ閲覧' });
      oldLink.focus();
      state.pendingSelection = true;
      view.rerender(application());
      check([]);
      expect(oldLink.isConnected).toBe(false);
      state.pendingSelection = false;
      management('second', true, false);
      view.rerender(application());
      check(['/app/logs']);
      expect(screen.queryByText('Application')).toBeNull();
      state.pathname = '/app/logs';
      management('second', true, true);
      view.rerender(application());
      check(['/app/logs', '/app/backup'], '/app/logs');
      screen.getByRole('link', { name: '操作履歴' }).focus();
      await user.tab();
      expect(document.activeElement).toBe(screen.getByRole('link', { name: 'バックアップ閲覧' }));
      management('second', false, false);
      view.rerender(application());
      check([]);
      expect(screen.queryByText('事業所管理')).toBeNull();
      const permissions = state.workspace!.effectivePermissions;
      state.workspace = { ...state.workspace!, effectivePermissions: {
        ...permissions, management: { ...permissions.management, roles: true },
      } };
      view.rerender(application());
      expect(screen.getByRole('link', { name: '職員・アカウント管理' }).getAttribute('href')).toBe('/app/settings/roles');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows only the role view with a role-only grant and keeps the parent settings guard', async () => {
    state.workspace = { ...state.workspace!, effectivePermissions: {
      ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, roles: true },
    } };
    state.pathname = '/app/settings/roles';
    const peoplePage = () => <ThemeProvider theme={theme}><AppLayout aiImportEnabled={false}>
      <h1>Application</h1><PeopleViewNavigation />
    </AppLayout></ThemeProvider>;
    const view = render(peoplePage());
    const title = await screen.findByRole('heading', { name: 'Application' });
    const nav = screen.getByRole('navigation', { name: '職員・アカウント管理' });
    expect(title.nextElementSibling).toBe(nav);
    expect(screen.getByRole('link', { name: 'ロール・権限' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('link', { name: /^(職員|アカウント|事業所設定|設定)$/ })).toBeNull();
    for (const path of ['/app/settings', '/app/accounts', '/app/staff']) {
      state.pathname = path;
      view.rerender(peoplePage());
      expect(screen.queryByText('Application')).toBeNull();
    }
  });

  it('groups attendance and payroll work together and keeps one authorized settings entrance', async () => {
    state.access.mockResolvedValue({ ok: true, data: {
      staffId: 'staff-fixture', own: true, attendance: true, payroll_manage: true, work_settings: true,
    } });
    render(application());
    const work = await screen.findByRole('link', { name: '勤怠管理' });
    const management = work.closest('ul')!;
    expect(management.previousElementSibling?.textContent).toBe('勤怠・シフト');
    expect(Array.from(management.querySelectorAll('a'), item => item.textContent)).toEqual(['マイ勤怠', 'シフト管理', '勤怠管理', '給与管理']);
    expect(screen.getByRole('link', { name: 'マイ勤怠' }).closest('ul')).toBe(management);
    const settings = screen.getByRole('link', { name: '設定' });
    expect(settings.getAttribute('href')).toBe('/app/settings');
    expect(settings.closest('ul')?.previousElementSibling?.textContent).toBe('設定・運用');
    expect(screen.queryByRole('link', { name: '勤怠・給与設定' })).toBeNull();
    expect(screen.queryByRole('link', { name: '事業所設定' })).toBeNull();
  });

  it('keeps specialist-only settings access direct and both authorized search destinations available', async () => {
    state.pathname = '/app/attendance-v2/settings/work';
    state.access.mockResolvedValue({ ok: true, data: { work_settings: true } });
    const user = userEvent.setup();
    const view = render(application());
    const settings = await screen.findByRole('link', { name: '設定' });
    await waitFor(() => expect(settings.getAttribute('aria-current')).toBe('page'));
    expect(settings.getAttribute('href')).toBe('/app/settings');
    const search = await screen.findByRole('combobox', { name: 'メニューを検索' });
    await user.type(search, '勤怠・給与設定');
    await user.click(await screen.findByRole('option', { name: '勤怠・給与設定' }));
    expect(state.routerPush).toHaveBeenCalledWith('/app/attendance-v2/settings');
    await user.type(search, '事業所設定');
    await user.click(await screen.findByRole('option', { name: '事業所設定' }));
    expect(state.routerPush).toHaveBeenCalledWith('/app/settings');

    state.workspace = { ...state.workspace!, effectivePermissions: EMPTY_PERMISSIONS };
    view.rerender(application());
    const specialist = await screen.findByRole('link', { name: '設定' });
    expect(specialist.getAttribute('href')).toBe('/app/attendance-v2/settings');
    expect(specialist.getAttribute('aria-current')).toBe('page');
    const restricted = await screen.findByRole('combobox', { name: 'メニューを検索' });
    await user.type(restricted, '事業所設定');
    expect(await screen.findByText('該当するメニューがありません')).toBeTruthy();
    expect(screen.queryByRole('option', { name: '事業所設定' })).toBeNull();
  });

  it('keeps independent shifts and direct-only group access out of the attendance and payroll menu', async () => {
    state.access.mockResolvedValue({ ok: true, data: { publishedTotal: true, any_payroll_read: true } });
    const view = render(application());
    expect(await screen.findByRole('link', { name: '給与管理' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '自分のシフト' }).getAttribute('href')).toBe('/app/shifts/my');
    expect(screen.queryByRole('link', { name: /マイ勤怠|勤怠管理|公開集計/ })).toBeNull();
    state.pathname = '/app/clients';
    view.rerender(application());
    expect(state.access).toHaveBeenCalledExactlyOnceWith('org-fixture');
  });

  it.each([
    ['/app/statistics', true, true, true],
    ['/app/statistics', true, false, true],
    ['/app/statistics', false, false, true],
    ['/app/reports', true, true, false],
  ])('checks the necessary direct mobile permission scope for %s, allowed=%s, all=%s', async (pathname, allowed, allStaff, shouldRead) => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media, matches: media.includes('max-width'), addEventListener() {}, removeEventListener() {},
    }));
    try {
      state.pathname = pathname;
      state.access.mockResolvedValue({ ok: true, data: { attendance: allStaff, any_attendance: allowed && !allStaff } });
      // This is the same menu permission context consumed by StatisticsPage.
      function Probe() {
        const menu = useAttendanceMenu();
        return <span>{!menu ? '未確認' : menu.paths.has(destinations.work)
          ? (menu.allStaffAttendance ? '全体の勤務導線' : '限定された勤務導線') : '勤務導線なし'}</span>;
      }
      render(<ThemeProvider theme={theme}><AppLayout aiImportEnabled={false}><Probe /></AppLayout></ThemeProvider>);
      await screen.findByRole('button', { name: '通知（未読2件）' });
      expect(screen.queryByRole('navigation', { name: '業務メニュー' })).toBeNull();
      if (shouldRead) {
        await screen.findByText(allowed ? (allStaff ? '全体の勤務導線' : '限定された勤務導線') : '勤務導線なし');
        expect(state.access).toHaveBeenCalledExactlyOnceWith('org-fixture');
      } else {
        expect(screen.getByText('未確認')).toBeTruthy();
        expect(state.access).not.toHaveBeenCalled();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('mounts one mobile drawer and operates its report group from the keyboard', async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media, matches: media.includes('max-width'), addEventListener() {}, removeEventListener() {},
    }));
    try {
      const user = userEvent.setup();
      render(application());
      expect(screen.queryByRole('button', { name: '提供記録一覧' })).toBeNull();
      await user.click(await screen.findByRole('button', { name: 'メニューを開く' }));
      const mobileToggle = await screen.findByRole('button', { name: '提供記録一覧' });
      expect(document.getElementById(mobileToggle.getAttribute('aria-controls')!)).toBeTruthy();
      mobileToggle.focus();
      await user.keyboard(' ');
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('false');
      await user.keyboard('{Enter}');
      expect(mobileToggle.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/app/reports');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('toggles the default-expanded list with Enter and Space and keeps its target stable', async () => {
    const user = userEvent.setup();
    render(application());
    const toggle = await screen.findByRole('button', { name: '提供記録一覧' });
    const target = document.getElementById(toggle.getAttribute('aria-controls')!);
    expect(target?.contains(screen.getByRole('link', { name: '全件表示' }))).toBe(true);
    expect(target?.contains(screen.getByRole('link', { name: '帳票・出力' }))).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    screen.getByRole('link', { name: '保存した訂正案' }).focus();
    await user.tab();
    expect(document.activeElement).toBe(toggle);
    await user.keyboard('{Enter}');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(target?.querySelector('a')).toBeNull());
    expect(document.activeElement).toBe(toggle);
    await user.keyboard(' ');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: '全件表示' }));
  });
});
