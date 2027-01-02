// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS } from '@/utils/permissions';
const state = vi.hoisted(() => ({ list: vi.fn(), approve: vi.fn(), reject: vi.fn(), toast: vi.fn(), manager: false, org: 'org', user: 'user', search: '', pending: false, deleteScope: 'all' }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ status: 'ready', workspaceSelectionPending: state.pending, userId: state.user, currentOrg: { id: state.org, effectivePermissions: state.manager ? { ...FULL_PERMISSIONS, records: { ...FULL_PERMISSIONS.records, delete: state.deleteScope } } : EMPTY_PERMISSIONS } }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.search) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/app/actions/deletionRequests', () => ({ listDeletionRequests: state.list, approveDeletionRequest: state.approve, rejectDeletionRequest: state.reject }));
import DeletionRequestsClientPage from './DeletionRequestsClientPage';
const row = { id: '60000000-0000-4000-8000-000000000050', organization_id: 'org', requested_by: 'user', resource_type: 'report', resource_id: 'report', status: 'requested', requested_at: '2026-10-07T00:00:00Z', reason: 'Synthetic request reason' };
beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(state, { manager: false, org: 'org', user: 'user', search: 'requestId=' + row.id, pending: false, deleteScope: 'all' });
  state.list.mockResolvedValue({ ok: true, data: [row] });
  state.approve.mockResolvedValue({ ok: true, data: { success: true } }); state.reject.mockResolvedValue({ ok: true, data: { success: true } });
});
afterEach(cleanup);
it('opens a targeted own request without granting management controls', async () => {
  render(<DeletionRequestsClientPage />); await screen.findByText('Synthetic request reason');
  expect(state.list).toHaveBeenCalledWith('org', 'all', '60000000-0000-4000-8000-000000000050');
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
});
it('confirms approval and refreshes the request after the Action succeeds', async () => {
  state.manager = true; render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  expect(state.approve).not.toHaveBeenCalled();
  state.list.mockResolvedValue({ ok: true, data: [{ ...row, status: 'completed' }] });
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  await screen.findByText('削除完了');
  expect(state.approve).toHaveBeenCalledWith('org', row.id);
  expect(state.list).toHaveBeenCalledTimes(2);
  expect(state.toast).toHaveBeenCalledOnce();
});

it.each(['', 'requestId=', 'requestId=invalid', 'requestId=' + row.id + '&requestId=' + row.id])('does not fall back to a personal list for %s', search => {
  state.search = search;
  render(<DeletionRequestsClientPage />);
  expect(screen.getByText('この申請にアクセスできません')).toBeTruthy();
  expect(state.list).not.toHaveBeenCalled();
});

it.each([{ requested_by: 'other' }, { organization_id: 'other' }, { id: 'other' }, { resource_type: 'other' }])('rejects mismatched notification results %j', async mismatch => {
  state.list.mockResolvedValue({ ok: true, data: [{ ...row, ...mismatch }] });
  render(<DeletionRequestsClientPage />);
  await screen.findByText('この申請にアクセスできません');
  expect(screen.queryByText(row.reason)).toBeNull();
});

it.each(['承認', '却下'])('only reads the matching request after losing a %s response', async label => {
  state.manager = true;
  state.search = '';
  const action = label === '承認' ? state.approve : state.reject;
  action.mockRejectedValue(new Error('private fixture'));
  render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: label }));
  if (label === '却下') fireEvent.change(screen.getByLabelText('却下理由'), { target: { value: '理由' } });
  const submit = screen.getByRole('button', { name: label + 'する' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  await screen.findByText(/処理結果を確認できません/);
  expect(document.body.textContent).not.toContain('private fixture');
  expect(state.list).toHaveBeenCalledOnce();
  expect(state.list).toHaveBeenCalledWith('org', 'all', undefined);
  // The response message can appear while the closing modal still hides its background.
  // Wait for the recovery control to be accessible and enabled before clicking.
  const check = async () => {
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: '申請状況を再確認' });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
  };
  await check();
  await screen.findByText(/確認待ちです/);
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '却下' })).toBeNull();
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, resource_id: 'other', status: 'completed' }] });
  await check();
  await screen.findByText('この申請にアクセスできません。');
  expect(screen.queryByRole('button', { name: '申請状況を再確認' })).toBeNull();
  state.list.mockResolvedValueOnce({ ok: true, data: [row] });
  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  await screen.findByRole('button', { name: '申請状況を再確認' });
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, status: 'completed' }] });
  await check();
  await screen.findByText('削除完了');
  expect(state.list.mock.calls.slice(1)).toEqual([
    ['org', 'all', row.id], ['org', 'all', row.id], ['org', 'all', undefined], ['org', 'all', row.id],
  ]);
  expect(state.toast).not.toHaveBeenCalled();
  expect(action).toHaveBeenCalledOnce();
});

it.each([{ manager: false }, { org: 'other' }, { user: 'other' }, { search: 'requestId=' + row.id.slice(0, -1) + '1' }, { pending: true }])('drops the dialog and reason on scope change %j', async change => {
  state.manager = true;
  const view = render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '却下' }));
  fireEvent.change(screen.getByLabelText('却下理由'), { target: { value: 'old reason' } });
  state.list.mockReturnValue(new Promise(() => {}));
  Object.assign(state, change);
  view.rerender(<DeletionRequestsClientPage />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByDisplayValue('old reason')).toBeNull();
  expect(screen.queryByText(row.reason)).toBeNull();
  expect(state.reject).not.toHaveBeenCalled();
});

it('discards a delayed approval after management permissions are removed', async () => {
  state.manager = true;
  let finish!: () => void;
  state.approve.mockReturnValue(new Promise(resolve => { finish = () => resolve({ ok: true, data: { success: true } }); }));
  const view = render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  state.manager = false;
  state.list.mockResolvedValue({ ok: true, data: [] });
  view.rerender(<DeletionRequestsClientPage />);
  await screen.findByText('この申請にアクセスできません');
  await act(async () => finish());
  expect(state.toast).not.toHaveBeenCalled();
  expect(state.list).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(row.reason)).toBeNull();
});

it('shows a safe persistent fetch error and offers retry without implying the request is missing', async () => {
  state.list.mockRejectedValue(new Error('private fixture failure')); render(<DeletionRequestsClientPage />);
  expect((await screen.findByRole('alert')).textContent).not.toContain('private fixture failure');
  expect(screen.queryByText('この申請にアクセスできません')).toBeNull();
  expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
  state.list.mockResolvedValue({ ok: true, data: [row] }); fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  await screen.findByText('Synthetic request reason');
});

it.each(['SESSION_EXPIRED', 'UNAUTHENTICATED'] as const)('offers only explicit re-login recovery when list returns %s', async code => {
  state.list.mockResolvedValue({ ok: false, error: { code, message: '再度ログインしてください' } });
  render(<DeletionRequestsClientPage />);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('再度ログインしてください');
  const form = screen.getByRole('button', { name: 'ログアウトしてやり直す' }).closest('form');
  expect(form?.getAttribute('action')).toBe('/api/auth/recover');
  expect(form?.getAttribute('method')).toBe('post');
  expect(screen.queryByRole('button', { name: '再試行' })).toBeNull();
  expect(screen.queryByText('この申請にアクセスできません')).toBeNull();
  expect(state.list).toHaveBeenCalledOnce();
});

it('preserves the business error and does not offer logout for a permission denial', async () => {
  state.list.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: '削除申請を閲覧する権限がありません' } });
  render(<DeletionRequestsClientPage />);
  expect((await screen.findByRole('alert')).textContent).toContain('削除申請を閲覧する権限がありません');
  expect(screen.getByRole('button', { name: '再試行' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
  expect(screen.queryByText('この申請にアクセスできません')).toBeNull();
});

it('still renders the targeted empty state after a successful empty result', async () => {
  state.list.mockResolvedValue({ ok: true, data: [] });
  render(<DeletionRequestsClientPage />);
  expect(await screen.findByText('この申請にアクセスできません')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('links an accessible request to its existing report detail', async () => {
  state.list.mockResolvedValue({ ok: true, data: [{ ...row, clientId: 'client', resource_id: 'report' }] });
  render(<DeletionRequestsClientPage />);
  const original = await screen.findByRole('link', { name: '記録を確認（別タブ）' });
  expect(original.getAttribute('href')).toMatch(/^\/app\/record\/client\?reportId=report&draftKey=/);
  expect(original.getAttribute('target')).toBe('_blank');
  expect(original.getAttribute('rel')).toContain('noopener');
});

it('ignores a delayed management list after switching to an own notification', async () => {
  state.manager = true;
  state.search = '';
  let finish!: () => void;
  state.list.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ ok: true, data: [{ ...row, requested_by: 'other', reason: 'old data' }] });
  }));
  const view = render(<DeletionRequestsClientPage />);
  state.manager = false;
  state.search = 'requestId=' + row.id;
  view.rerender(<DeletionRequestsClientPage />);
  await screen.findByText(row.reason);
  await act(async () => finish());
  expect(screen.queryByText('old data')).toBeNull();
  expect(screen.getByText(row.reason)).toBeTruthy();
});

it('removes all stale data and offers login recovery if the session expires during readback', async () => {
  state.manager = true;
  state.approve.mockRejectedValue(new Error('unknown'));
  render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  state.list.mockResolvedValue({ ok: false, error: { code: 'SESSION_EXPIRED', message: '再度ログインしてください' } });
  fireEvent.click(await screen.findByRole('button', { name: '申請状況を再確認' }));
  await screen.findByRole('button', { name: 'ログアウトしてやり直す' });
  expect(screen.queryByText(row.reason)).toBeNull();
  expect(screen.queryByRole('button', { name: '申請状況を再確認' })).toBeNull();
  expect(state.approve).toHaveBeenCalledOnce();
});

it('keeps other pending requests available and does not unlock an uncertain one on refresh', async () => {
  state.manager = true;
  state.search = '';
  const other = { ...row, id: row.id.slice(0, -1) + '1', resource_id: 'other', reason: 'second request' };
  state.list.mockResolvedValueOnce({ ok: true, data: [row, other] });
  state.approve.mockRejectedValue(new Error('unknown'));
  render(<DeletionRequestsClientPage />);
  fireEvent.click((await screen.findAllByRole('button', { name: '承認' }))[0]);
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  await screen.findByRole('button', { name: '申請状況を再確認' });
  fireEvent.click(screen.getByRole('button', { name: '却下' }));
  fireEvent.change(screen.getByLabelText('却下理由'), { target: { value: '理由' } });
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...other, status: 'rejected' }] });
  fireEvent.click(screen.getByRole('button', { name: '却下する' }));
  await screen.findByText('却下');
  expect(state.reject).toHaveBeenCalledWith('org', other.id, '理由');
  expect(state.list).toHaveBeenLastCalledWith('org', 'all', other.id);
  await screen.findByRole('button', { name: '申請状況を再確認' });
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
});

it('drops an approval when record deletion becomes unavailable but still allows rejection', async () => {
  state.manager = true;
  state.deleteScope = 'assigned';
  const view = render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  expect(screen.getByRole('button', { name: '承認する' })).toBeTruthy();
  state.deleteScope = 'none';
  view.rerender(<DeletionRequestsClientPage />);
  expect(screen.queryByRole('dialog')).toBeNull();
  await screen.findByRole('button', { name: '却下' });
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
  expect(state.approve).not.toHaveBeenCalled();
});

it('keeps the decision on hold after a forbidden readback followed by a successful list retry', async () => {
  state.manager = true;
  state.search = '';
  state.approve.mockRejectedValue(new Error('unknown'));
  render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  state.list.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '権限がありません' } });
  fireEvent.click(await screen.findByRole('button', { name: '申請状況を再確認' }));
  fireEvent.click(await screen.findByRole('button', { name: '再試行' }));
  await screen.findByRole('button', { name: '申請状況を再確認' });
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '却下' })).toBeNull();
  expect(state.approve).toHaveBeenCalledOnce();
});

it('permits only a new rejection after a typed approval refusal and matching pending readback', async () => {
  state.manager = true;
  state.approve.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '承認権限がありません' } });
  render(<DeletionRequestsClientPage />);
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  const retry = await screen.findByRole('button', { name: '再試行' });
  const recovery = screen.getByRole('alert');
  expect(recovery.textContent).toContain('承認権限がありません');
  await waitFor(() => expect(document.activeElement).toBe(recovery));
  expect(state.approve).toHaveBeenCalledOnce();
  fireEvent.click(retry);
  const check = await screen.findByRole('button', { name: '申請状況を再確認' });
  expect(screen.queryByRole('button', { name: '却下' })).toBeNull();
  fireEvent.click(check);
  await screen.findByText('承認権限なし・却下のみ可能');
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '却下' }));
  fireEvent.change(screen.getByLabelText('却下理由'), { target: { value: '理由' } });
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, status: 'rejected' }] });
  fireEvent.click(screen.getByRole('button', { name: '却下する' }));
  await screen.findByText('却下');
  expect(state.approve).toHaveBeenCalledOnce();
  expect(state.reject).toHaveBeenCalledExactlyOnceWith('org', row.id, '理由');
});

it('erases other rows if an unknown decision target is no longer visible', async () => {
  state.manager = true;
  state.search = '';
  const other = { ...row, id: row.id.slice(0, -1) + '1', reason: 'second request' };
  state.list.mockResolvedValueOnce({ ok: true, data: [row, other] });
  state.approve.mockRejectedValueOnce(new Error('unknown'));
  render(<DeletionRequestsClientPage />);
  fireEvent.click((await screen.findAllByRole('button', { name: '承認' }))[0]);
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  const check = await screen.findByRole('button', { name: '申請状況を再確認' });
  expect(screen.getByText(other.reason)).toBeTruthy();
  state.list.mockResolvedValueOnce({ ok: true, data: [] });
  fireEvent.click(check);
  await screen.findByText('この申請にアクセスできません。');
  expect(screen.queryByText(other.reason)).toBeNull();
  expect(screen.queryByRole('button', { name: '却下' })).toBeNull();
  expect(state.approve).toHaveBeenCalledOnce();
});

it('requests pending decisions before the server limit and returns to the authorized report list', async () => {
  state.manager = true;
  state.search = '';
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, status: 'completed', reason: '処理済みの合成申請' }] });
  render(<DeletionRequestsClientPage />);
  await screen.findByText('処理済みの合成申請');
  expect(screen.getByRole('link', { name: '提供記録一覧に戻る' }).getAttribute('href')).toBe('/app/reports');
  fireEvent.click(screen.getByRole('button', { name: '確認待ちのみ' }));
  expect(screen.queryByText('処理済みの合成申請')).toBeNull();
  await screen.findByText(row.reason);
  expect(state.list.mock.calls).toEqual([['org', 'all', undefined], ['org', 'requested', undefined]]);
  expect(screen.getByRole('button', { name: '確認待ちのみ' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '承認' }));
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, status: 'completed' }] });
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  const summary = await screen.findByText(/再確認した申請の状態：削除完了/);
  await waitFor(() => expect(document.activeElement).toBe(summary));
  expect(screen.getByText('取得した一覧に確認待ちの申請はありません')).toBeTruthy();
  expect(state.list).toHaveBeenLastCalledWith('org', 'all', row.id);
  expect(state.approve).toHaveBeenCalledOnce();
  expect(state.reject).not.toHaveBeenCalled();
});

it('keeps uncertain decisions visible and blocks repeat writes across list switches', async () => {
  state.manager = true;
  state.search = '';
  render(<DeletionRequestsClientPage />);
  await screen.findByText(row.reason);
  fireEvent.click(screen.getByRole('button', { name: '確認待ちのみ' }));
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  const check = await screen.findByRole('button', { name: '申請状況を再確認' });
  const all = screen.getByRole<HTMLButtonElement>('button', { name: 'すべての状態' });
  expect(all.disabled).toBe(true);
  expect(screen.queryByRole('link', { name: '提供記録一覧に戻る' })).toBeNull();
  fireEvent.click(all);
  expect(state.list).toHaveBeenCalledTimes(3);
  state.list.mockResolvedValueOnce({ ok: true, data: [{ ...row, status: 'rejected' }] });
  fireEvent.click(check);
  await screen.findByText(/再確認した申請の状態：却下/);
  expect(all.disabled).toBe(false);
  fireEvent.click(all);
  await screen.findByRole('button', { name: '申請状況を再確認' });
  expect(screen.queryByRole('button', { name: '承認' })).toBeNull();
  expect(state.approve).toHaveBeenCalledOnce();
});

it('does not broaden a targeted read for either managers or requesters', async () => {
  for (const manager of [false, true]) {
    state.manager = manager;
    const view = render(<DeletionRequestsClientPage />);
    await screen.findByText(row.reason);
    expect(screen.queryByRole('button', { name: '確認待ちのみ' })).toBeNull();
    expect(screen.queryByRole('link', { name: '提供記録一覧に戻る' })).toBeNull();
    view.unmount();
  }
  expect(state.list.mock.calls).toEqual(Array(2).fill(['org', 'all', row.id]));
});

it('retries the pending query instead of showing a failed read as zero', async () => {
  state.manager = true;
  state.search = '';
  render(<DeletionRequestsClientPage />);
  await screen.findByText(row.reason);
  state.list.mockRejectedValueOnce(new Error('synthetic failure'));
  fireEvent.click(screen.getByRole('button', { name: '確認待ちのみ' }));
  const retry = await screen.findByRole('button', { name: '再試行' });
  expect(screen.queryByText(/0件表示中/)).toBeNull();
  expect(screen.queryByText(row.reason)).toBeNull();
  fireEvent.click(retry);
  await screen.findByText(row.reason);
  expect(state.list).toHaveBeenLastCalledWith('org', 'requested', undefined);
});

it('refreshes a capped pending list without repeating decisions or relying on the mixed-status window', async () => {
  state.manager = true;
  state.search = '';
  const pending = Array.from({ length: 200 }, (_, index) => ({
    ...row, id: '60000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
    resource_id: 'synthetic-' + index, reason: '申請 ' + index,
  }));
  state.list.mockResolvedValueOnce({ ok: true, data: [] })
    .mockResolvedValueOnce({ ok: true, data: pending })
    .mockResolvedValueOnce({ ok: true, data: [{ ...row, reason: '再取得した申請' }] });
  render(<DeletionRequestsClientPage />);
  await screen.findByText('削除申請はありません');
  fireEvent.click(screen.getByRole('button', { name: '確認待ちのみ' }));
  await screen.findByText(/取得上限は200件/);
  expect(screen.getByText('申請 199')).toBeTruthy();
  fireEvent.click(screen.getByText('確認待ちを再取得'));
  await screen.findByText('再取得した申請');
  expect(screen.queryByText('申請 199')).toBeNull();
  expect(screen.queryByText(/取得上限は200件/)).toBeNull();
  expect(state.list.mock.calls.slice(1)).toEqual(Array(2).fill(['org', 'requested', undefined]));
  expect(state.approve).not.toHaveBeenCalled();
  expect(state.reject).not.toHaveBeenCalled();
});

it.each([false, true])('waits for the review background to become interactive (user moved focus: %s)', async moved => {
  state.manager = true;
  state.approve.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '承認権限がありません' } });
  const { container } = render(<><button>別の操作</button><section><DeletionRequestsClientPage /></section></>);
  const background = container.querySelector('section')!;
  fireEvent.click(await screen.findByRole('button', { name: '承認' }));
  background.setAttribute('inert', '');
  fireEvent.click(screen.getByRole('button', { name: '承認する' }));
  await screen.findByText('承認権限がありません');
  await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  const alert = background.querySelector('[role="alert"]');
  expect(alert).toBeTruthy();
  expect(document.activeElement).not.toBe(alert);
  const other = screen.getByRole('button', { name: '別の操作' });
  if (moved) other.focus();
  await act(async () => { background.removeAttribute('inert'); });
  expect(document.activeElement).toBe(moved ? other : alert);
  expect(state.approve).toHaveBeenCalledOnce();
});
