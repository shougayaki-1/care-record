// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ fetch: vi.fn(), read: vi.fn(), push: vi.fn(), close: vi.fn(), refresh: vi.fn(), recipient: vi.fn(), workspace: vi.fn(), userId: 'receiver' }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: (...args: unknown[]) => { state.recipient(...args); return { order: () => ({ limit: state.fetch }) }; } }) }) } }));
vi.mock('@/app/actions/user', () => ({ markNotificationRead: state.read }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: 'current-org' }, userId: state.userId, selectWorkspaceForNotification: state.workspace }) }));
import { createRecordMenuGuard, RecordMenuGuardContext } from '@/context/RecordMenuGuard';
import { NotificationsController } from './NotificationsController';

const notification = { user_id: 'receiver', id: 'notification', type: 'report.remanded', category: 'action_required', content: '内容を確認してください。', is_read: false, created_at: null, link_url: null as string | null };
let anchor: HTMLButtonElement;
beforeEach(() => {
  vi.clearAllMocks();
  state.userId = 'receiver';
  anchor = document.createElement('button'); document.body.append(anchor);
  state.fetch.mockResolvedValue({ data: [notification], error: null });
  state.workspace.mockResolvedValue(true);
  state.read.mockResolvedValue({ ok: true, data: { success: true, readAt: '2026-10-04T00:00:00Z' } });
});
afterEach(() => { cleanup(); anchor.remove(); });
function mount(refreshKey = 0) {
  return render(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={refreshKey} />);
}
async function selectNotification() {
  fireEvent.click(await screen.findByRole('button', { name: /内容を確認してください/ }));
}
describe('notification interaction', () => {
  it('marks a linkless notification read in place and refreshes the unread badge', async () => {
    mount(); await selectNotification();
    await screen.findByText('要対応 · 既読');
    expect(screen.getByText('移動先のない通知です')).toBeTruthy();
    expect(state.refresh).toHaveBeenCalledOnce(); expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
    await selectNotification(); expect(state.read).toHaveBeenCalledOnce();
  });
  it('navigates only after successful read and leaves destination authorization to the destination', async () => {
    state.fetch.mockResolvedValue({ data: [{ ...notification, link_url: '/app/reports' }], error: null });
    mount(); await selectNotification();
    await waitFor(() => expect(state.push).toHaveBeenCalledWith('/app/reports'));
    expect(state.close).toHaveBeenCalledOnce();
  });
  it('retains the list and unread status on read failure without leaking errors', async () => {
    state.read.mockRejectedValue(new Error('sensitive fixture text'));
    mount(); await selectNotification();
    await screen.findByRole('alert');
    expect(screen.getByText('要対応 · 未読')).toBeTruthy();
    expect(screen.queryByText('sensitive fixture text')).toBeNull();
    expect(state.push).not.toHaveBeenCalled(); expect(state.refresh).not.toHaveBeenCalled();
  });
  it('refreshes the open list when Realtime changes arrive', async () => {
    const view = mount(); await screen.findByText('要対応 · 未読');
    state.fetch.mockResolvedValue({ data: [{ ...notification, is_read: true }], error: null });
    view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
    await screen.findByText('要対応 · 既読'); expect(state.fetch).toHaveBeenCalledTimes(2);
  });
  it('hides stale rows after a failed refresh and retries only the current recipient list', async () => {
    const view = mount();
    await screen.findByText('移動先なし・選択すると既読になります');
    state.fetch.mockResolvedValueOnce({ data: null, error: { message: 'private test failure' } });
    view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
    const retry = await screen.findByRole('button', { name: '通知一覧を再取得' });
    expect(screen.queryByText(notification.content)).toBeNull();
    expect(screen.queryByText('通知はありません')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByText(/private test failure/)).toBeNull();
    state.fetch.mockResolvedValueOnce({ data: [], error: null });
    fireEvent.click(retry);
    await screen.findByText('通知はありません');
    expect(state.fetch).toHaveBeenCalledTimes(3);
    expect(state.recipient).toHaveBeenLastCalledWith('user_id', 'receiver');
    expect(state.read).not.toHaveBeenCalled();
    expect(state.push).not.toHaveBeenCalled();
    expect(state.workspace).not.toHaveBeenCalled();
  });
  it('contains fetch failures in the notification popover', async () => {
    state.fetch.mockRejectedValue(new Error('sensitive fixture text'));
    mount(); await screen.findByRole('alert'); expect(screen.queryByText('sensitive fixture text')).toBeNull();
  });
});

it.each([null, 'other-org'])('protects record edits before reading and before leaving for %s', async organization_id => {
  const menu = createRecordMenuGuard();
  let pending = true;
  menu.register(vi.fn(), () => pending);
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id, link_url: '/app/reports' }], error: null });
  render(<RecordMenuGuardContext.Provider value={menu}>
    <NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={0} />
  </RecordMenuGuardContext.Provider>);
  await selectNotification();
  await screen.findByText(/入力中の記録があります/);
  expect(state.read).not.toHaveBeenCalled();
  pending = false;
  state.read.mockImplementationOnce(async () => {
    pending = true;
    return { ok: true, data: { success: true, readAt: '2026-10-04T00:00:00Z' } };
  });
  await selectNotification();
  await screen.findByText('要対応 · 既読');
  expect(state.workspace).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.close).not.toHaveBeenCalled();
  pending = false;
  await selectNotification();
  await waitFor(() => expect(state.close).toHaveBeenCalledOnce());
  expect(state.read).toHaveBeenCalledOnce();
  expect(organization_id ? state.workspace : state.push).toHaveBeenCalledOnce();
});

it('selects and refreshes the authorized notification workspace before navigation', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id: 'other-org', link_url: '/app/reports' }], error: null });
  mount(); await selectNotification();
  await waitFor(() => expect(state.close).toHaveBeenCalledOnce());
  expect(state.workspace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    organizationId: 'other-org', userId: 'receiver', link: '/app/reports', isActive: expect.any(Function),
  }));
  expect(state.workspace.mock.invocationCallOrder[0]).toBeLessThan(state.close.mock.invocationCallOrder[0]);
  expect(state.push).not.toHaveBeenCalled();
});
it('retains a readable notification but refuses navigation after membership loss', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id: 'removed-org', link_url: '/app/reports' }], error: null });
  state.workspace.mockResolvedValue(false);
  mount(); await selectNotification(); await screen.findByRole('alert');
  expect(state.push).not.toHaveBeenCalled(); expect(state.workspace).toHaveBeenCalledOnce();
});

it('reads a removal notice without switching into the removed organization', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, type: 'account.removed_from_organization', organization_id: 'removed-org' }], error: null });
  mount(); await selectNotification();
  await screen.findByText('要対応 · 既読');
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.workspace).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});

it('keeps read status separate and only retries after the user chooses to reopen the same destination', async () => {
  const row = { ...notification, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null })
    .mockResolvedValue({ data: [{ ...row, is_read: true }], error: null });
  state.workspace.mockRejectedValueOnce(new Error('sensitive target'));
  mount(); await selectNotification();
  const retry = await screen.findByRole('button', { name: 'リンクを再試行' });
  expect((await screen.findByRole('alert')).textContent).toContain('通知は既読ですが、リンクを開けませんでした');
  expect(screen.getByText('要対応 · 既読')).toBeTruthy();
  expect(screen.queryByText('sensitive target')).toBeNull();
  expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
  expect(state.workspace).toHaveBeenCalledOnce(); expect(state.read).toHaveBeenCalledOnce();

  fireEvent.click(retry);
  await waitFor(() => expect(state.close).toHaveBeenCalledOnce());
  expect(state.fetch).toHaveBeenCalledTimes(2);
  expect(state.workspace.mock.calls.map(([target]) => target.organizationId)).toEqual(['other-org', 'other-org']);
  expect(state.push).not.toHaveBeenCalled();
  expect(state.read).toHaveBeenCalledOnce(); expect(state.refresh).toHaveBeenCalledOnce();
});

it.each([
  ['withdrawn', []],
  ['external link', [{ ...notification, is_read: true, link_url: 'https://fixture.invalid/different' }]],
  ['changed internal destination', [{ ...notification, is_read: true, link_url: '/app/settings' }]],
])('does not navigate or expose target details when a retry sees a %s notification', async (_reason, rows) => {
  const row = { ...notification, is_read: true, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockResolvedValue({ data: rows, error: null });
  state.workspace.mockRejectedValueOnce(new Error('synthetic scope error'));
  mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await screen.findByText('通知一覧で内容を確認してください。');
  expect(screen.queryByRole('button', { name: 'リンクを再試行' })).toBeNull();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.workspace).toHaveBeenCalledOnce(); expect(state.read).not.toHaveBeenCalled();
});

it('stays in the list when a retry loses membership even after the prior attempt marked the notification read', async () => {
  const row = { ...notification, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockResolvedValue({ data: [{ ...row, is_read: true }], error: null });
  state.workspace.mockRejectedValueOnce(new Error('synthetic transport error'))
    .mockResolvedValueOnce(false);
  mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await waitFor(() => expect(state.workspace).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button', { name: 'リンクを再試行' }).hasAttribute('disabled')).toBe(false));
  expect(state.push).not.toHaveBeenCalled();
  expect(state.read).toHaveBeenCalledOnce();
  expect(screen.queryByText('sensitive membership name')).toBeNull();
  expect(screen.getByText('要対応 · 既読')).toBeTruthy();
});

it('treats a nonempty invalid link as unreadable without offering to resend or navigate', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, link_url: 'https://fixture.invalid/unavailable' }], error: null });
  mount(); await selectNotification();
  await screen.findByText('通知一覧で内容を確認してください。');
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.push).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'リンクを再試行' })).toBeNull();
});

it('discards a retry that returns after the authenticated recipient changes', async () => {
  const row = { ...notification, is_read: true, organization_id: 'other-org', link_url: '/app/reports' };
  let complete!: (reply: { data: typeof row[]; error: null }) => void;
  const waiting = new Promise<{ data: typeof row[]; error: null }>(resolve => { complete = resolve; });
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockReturnValueOnce(waiting)
    .mockResolvedValue({ data: [], error: null });
  state.workspace.mockRejectedValueOnce(new Error('synthetic transport error'));
  const view = mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  state.userId = 'another-receiver';
  view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
  await screen.findByText('通知はありません');
  await act(async () => { complete({ data: [row], error: null }); });
  expect(screen.queryByText(row.content)).toBeNull();
  expect(state.workspace).toHaveBeenCalledOnce();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.read).not.toHaveBeenCalled();
});

it('keeps recovery open when saved selection is not confirmed by workspace readback', async () => {
  const row = { ...notification, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockResolvedValue({ data: [{ ...row, is_read: true }], error: null });
  state.workspace.mockResolvedValue(false);
  mount(); await selectNotification();
  const button = await screen.findByRole('button', { name: 'リンクを再試行' });
  expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(state.workspace).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button', { name: 'リンクを再試行' }).hasAttribute('disabled')).toBe(false));
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
});

it('binds every list response to its explicit recipient and does not query without a recipient', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, user_id: 'different-user' }], error: null });
  const view = mount();
  await screen.findByText('通知はありません');
  expect(state.recipient).toHaveBeenCalledExactlyOnceWith('user_id', 'receiver');
  expect(screen.queryByText(notification.content)).toBeNull();
  state.userId = '';
  view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
  expect(state.fetch).toHaveBeenCalledTimes(1);
});

it('dismissal cancels navigation intent even while the provider owns a pending selection', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id: 'other-org', link_url: '/app/reports' }], error: null });
  let finish!: (value: boolean) => void;
  state.workspace.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  mount();
  await selectNotification();
  await waitFor(() => expect(state.workspace).toHaveBeenCalledOnce());
  const request = state.workspace.mock.calls[0][0];
  expect(request.isActive()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '通知を閉じる' }));
  expect(request.isActive()).toBe(false);
  await act(async () => { finish(false); });
  expect(state.close).toHaveBeenCalledOnce();
  expect(state.push).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'リンクを再試行' })).toBeNull();
});

it('refreshes the badge and list after an uncertain read without repeating the action or following its link', async () => {
  const row = { ...notification, link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null });
  state.read.mockRejectedValueOnce(new Error('synthetic lost reply'));
  const view = mount();
  await selectNotification();
  const retry = await screen.findByRole('button', { name: '既読状態を再確認' });
  expect(screen.getByText('要対応 · 未読')).toBeTruthy();
  fireEvent.click(retry);
  expect(state.refresh).toHaveBeenCalledOnce();
  state.fetch.mockResolvedValueOnce({ data: [{ ...row, is_read: true }], error: null });
  view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
  await screen.findByText('要対応 · 既読');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.close).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.workspace).not.toHaveBeenCalled();
});
