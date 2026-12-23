// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ fetch: vi.fn(), read: vi.fn(), push: vi.fn(), close: vi.fn(), refresh: vi.fn(), organization: vi.fn(), workspace: vi.fn(), userId: 'receiver' }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ order: () => ({ limit: state.fetch }) }) }) } }));
vi.mock('@/app/actions/user', () => ({ markNotificationRead: state.read, setLastOrganization: state.organization }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: { id: 'current-org' }, userId: state.userId, refreshWorkspaceForNotification: state.workspace }) }));
import { NotificationsController } from './NotificationsController';

const notification = { id: 'notification', type: 'report.remanded', category: 'action_required', content: '内容を確認してください。', is_read: false, created_at: null, link_url: null as string | null };
let anchor: HTMLButtonElement;
beforeEach(() => {
  vi.clearAllMocks();
  state.userId = 'receiver';
  anchor = document.createElement('button'); document.body.append(anchor);
  state.fetch.mockResolvedValue({ data: [notification], error: null });
  state.organization.mockResolvedValue({ ok: true, data: { success: true } });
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
  it('contains fetch failures in the notification popover', async () => {
    state.fetch.mockRejectedValue(new Error('sensitive fixture text'));
    mount(); await screen.findByRole('alert'); expect(screen.queryByText('sensitive fixture text')).toBeNull();
  });
});

it('selects and refreshes the authorized notification workspace before navigation', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id: 'other-org', link_url: '/app/reports' }], error: null });
  mount(); await selectNotification();
  await waitFor(() => expect(state.push).toHaveBeenCalledWith('/app/reports'));
  expect(state.organization).toHaveBeenCalledWith('other-org');
  expect(state.workspace).toHaveBeenCalledExactlyOnceWith({ organizationId: 'other-org', userId: 'receiver' });
  expect(state.workspace.mock.invocationCallOrder[0]).toBeLessThan(state.push.mock.invocationCallOrder[0]);
});
it('retains a readable notification but refuses navigation after membership loss', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, organization_id: 'removed-org', link_url: '/app/reports' }], error: null });
  state.organization.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'この事業所へのアクセス権がありません' } });
  mount(); await selectNotification(); await screen.findByRole('alert');
  expect(state.push).not.toHaveBeenCalled(); expect(state.workspace).not.toHaveBeenCalled();
});

it('reads a removal notice without switching into the removed organization', async () => {
  state.fetch.mockResolvedValue({ data: [{ ...notification, type: 'account.removed_from_organization', organization_id: 'removed-org' }], error: null });
  mount(); await selectNotification();
  await screen.findByText('要対応 · 既読');
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.organization).not.toHaveBeenCalled();
  expect(state.workspace).not.toHaveBeenCalled();
  expect(state.push).not.toHaveBeenCalled();
});

it('keeps read status separate and only retries after the user chooses to reopen the same destination', async () => {
  const row = { ...notification, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null })
    .mockResolvedValue({ data: [{ ...row, is_read: true }], error: null });
  state.organization.mockRejectedValueOnce(new Error('sensitive target'));
  mount(); await selectNotification();
  const retry = await screen.findByRole('button', { name: 'リンクを再試行' });
  expect((await screen.findByRole('alert')).textContent).toContain('通知は既読ですが、リンクを開けませんでした');
  expect(screen.getByText('要対応 · 既読')).toBeTruthy();
  expect(screen.queryByText('sensitive target')).toBeNull();
  expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
  expect(state.organization).toHaveBeenCalledOnce(); expect(state.read).toHaveBeenCalledOnce();

  fireEvent.click(retry);
  await waitFor(() => expect(state.push).toHaveBeenCalledWith('/app/reports'));
  expect(state.fetch).toHaveBeenCalledTimes(2);
  expect(state.organization.mock.calls).toEqual([['other-org'], ['other-org']]);
  expect(state.read).toHaveBeenCalledOnce(); expect(state.refresh).toHaveBeenCalledOnce();
});

it.each([
  ['withdrawn', []],
  ['external link', [{ ...notification, is_read: true, link_url: 'https://fixture.invalid/different' }]],
  ['changed internal destination', [{ ...notification, is_read: true, link_url: '/app/settings' }]],
])('does not navigate or expose target details when a retry sees a %s notification', async (_reason, rows) => {
  const row = { ...notification, is_read: true, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockResolvedValue({ data: rows, error: null });
  state.organization.mockRejectedValueOnce(new Error('synthetic scope error'));
  mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await screen.findByText('通知一覧で内容を確認してください。');
  expect(screen.queryByRole('button', { name: 'リンクを再試行' })).toBeNull();
  expect(state.push).not.toHaveBeenCalled();
  expect(state.organization).toHaveBeenCalledOnce(); expect(state.read).not.toHaveBeenCalled();
});

it('stays in the list when a retry loses membership even after the prior attempt marked the notification read', async () => {
  const row = { ...notification, organization_id: 'other-org', link_url: '/app/reports' };
  state.fetch.mockResolvedValueOnce({ data: [row], error: null }).mockResolvedValue({ data: [{ ...row, is_read: true }], error: null });
  state.organization.mockRejectedValueOnce(new Error('synthetic transport error'))
    .mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: 'sensitive membership name' } });
  mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await waitFor(() => expect(state.organization).toHaveBeenCalledTimes(2));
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
  state.organization.mockRejectedValueOnce(new Error('synthetic transport error'));
  const view = mount(); await selectNotification();
  fireEvent.click(await screen.findByRole('button', { name: 'リンクを再試行' }));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  state.userId = 'another-receiver';
  view.rerender(<NotificationsController anchorEl={anchor} onClose={state.close} onRead={state.refresh} refreshKey={1} />);
  await screen.findByText('通知はありません');
  await act(async () => { complete({ data: [row], error: null }); });
  expect(screen.queryByText(row.content)).toBeNull();
  expect(state.organization).toHaveBeenCalledOnce();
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
  expect(state.organization).toHaveBeenCalledTimes(2);
  expect(state.read).toHaveBeenCalledOnce();
  expect(state.push).not.toHaveBeenCalled(); expect(state.close).not.toHaveBeenCalled();
});
