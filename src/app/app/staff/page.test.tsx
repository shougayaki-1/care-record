// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';

const state = vi.hoisted(() => ({
  organization: { id: 'synthetic-organization' },
  mobile: false,
  toast: vi.fn(), confirm: vi.fn(), read: vi.fn(), presets: vi.fn(),
  move: vi.fn(), save: vi.fn(), archive: vi.fn(), remove: vi.fn(),
}));
vi.mock('@mui/material/useMediaQuery', () => ({ default: () => state.mobile }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: state.organization, loading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => state.confirm }));
vi.mock('@/app/actions/staffs', () => ({
  getStaffPositionPresets: state.presets,
  saveStaff: state.save,
  reorderStaffs: state.move,
  setStaffArchived: state.archive,
  softDeleteStaff: state.remove,
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { from(table: string) {
    let orgId: string;
    const query = {
      select: () => query,
      eq: (_column: string, id: string) => { orgId = id; return query; },
      order: () => query,
      then: (callback: (value: unknown) => unknown, rejected?: (cause: unknown) => unknown) =>
        Promise.resolve(state.read(table, orgId)).then(callback, rejected),
    };
    return query;
  } },
}));

import StaffPage from './page';

const view = () => <ThemeProvider theme={theme}><StaffPage /></ThemeProvider>;
const empty = { data: [], error: null };
const secretMarker = 'synthetic-private-diagnostic-marker';

beforeEach(() => {
  vi.resetAllMocks();
  state.organization = { id: 'synthetic-organization' };
  state.mobile = false;
  state.read.mockResolvedValue(empty);
  state.presets.mockResolvedValue({ ok: true, data: [] });
});
afterEach(cleanup);

it.each([false, true])('shows a safe directory error instead of an empty state, then retries the same read (mobile=%s)', async (mobile) => {
  state.mobile = mobile;
  state.read.mockResolvedValueOnce({ data: null, error: { message: secretMarker } });
  render(view());

  expect((await screen.findByRole('alert')).textContent).toContain('スタッフ名簿を読み込めませんでした。');
  expect(screen.queryByText('登録がありません')).toBeNull();
  expect(screen.queryByText(secretMarker, { exact: false })).toBeNull();
  expect(state.toast).not.toHaveBeenCalled();
  expect(state.read.mock.calls).toEqual([['staffs', 'synthetic-organization']]);
  fireEvent.click(screen.getByRole('button', { name: '名簿を再試行' }));
  expect((await screen.findAllByText('登録がありません')).length).toBeGreaterThan(0);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(state.read.mock.calls).toEqual([
    ['staffs', 'synthetic-organization'],
    ['staffs', 'synthetic-organization'],
    ['organization_members', 'synthetic-organization'],
  ]);
  expect(state.presets).toHaveBeenCalledExactlyOnceWith('synthetic-organization');
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.save).not.toHaveBeenCalled();
  expect(state.archive).not.toHaveBeenCalled();
  expect(state.remove).not.toHaveBeenCalled();
});

it('offers only the existing optional re-login form for a typed session failure without showing its body', async () => {
  state.presets.mockResolvedValueOnce({ ok: false, error: { code: 'SESSION_EXPIRED', message: secretMarker } });
  render(view());

  expect((await screen.findByRole('alert')).textContent).toContain('再ログイン');
  expect(screen.queryByText(secretMarker, { exact: false })).toBeNull();
  expect(screen.queryByText('登録がありません')).toBeNull();
  expect(screen.queryByRole('button', { name: '名簿を再試行' })).toBeNull();
  const button = screen.getByRole('button', { name: 'ログアウトしてやり直す' });
  expect(button.closest('form')?.getAttribute('action')).toBe('/api/auth/recover');
  expect(button.closest('form')?.getAttribute('method')).toBe('post');
  expect(state.presets).toHaveBeenCalledExactlyOnceWith('synthetic-organization');
  expect(state.toast).not.toHaveBeenCalled();
});

it.each(['read failure', 'read success'])('does not show a former organization’s late retry %s after switching', async (result) => {
  const staff = { id: 'synthetic-staff', positions: [], archived_at: null };
  let complete!: (value: unknown) => void;
  state.read.mockImplementation((table, orgId) => Promise.resolve(table === 'staffs' && orgId === 'synthetic-next-organization'
    ? { data: [{ ...staff, name: '合成の新しい名簿' }], error: null }
    : empty))
    .mockResolvedValueOnce({ data: null, error: { message: secretMarker } })
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const mounted = render(view());
  fireEvent.click(await screen.findByRole('button', { name: '名簿を再試行' }));
  await waitFor(() => expect(state.read).toHaveBeenCalledTimes(2));

  state.organization = { id: 'synthetic-next-organization' };
  mounted.rerender(view());
  expect(await screen.findByText('合成の新しい名簿')).toBeTruthy();
  await act(async () => {
    complete(result === 'read failure'
      ? { data: null, error: { message: secretMarker } }
      : { data: [{ ...staff, name: '合成の旧名簿' }], error: null });
  });
  expect(screen.getByText('合成の新しい名簿')).toBeTruthy();
  expect(screen.queryByText('合成の旧名簿')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText(secretMarker, { exact: false })).toBeNull();
  expect(state.toast).not.toHaveBeenCalled();
  expect(state.read.mock.calls.slice(0, 3)).toEqual([
    ['staffs', 'synthetic-organization'],
    ['staffs', 'synthetic-organization'],
    ['staffs', 'synthetic-next-organization'],
  ]);
  expect(state.presets).toHaveBeenCalledWith('synthetic-next-organization');
});

it.each([true, false])('names each staff move and locks the order until saved (mobile=%s)', async mobile => {
  state.mobile = mobile;
  const user = userEvent.setup();
  const rows = ['甲', '甲', '乙'].map((name, id) => ({ id: String(id), name, archived_at: null, positions: [] }));
  state.read.mockResolvedValueOnce({ data: rows, error: null });
  let finish!: (result: unknown) => void;
  state.move.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(view());
  const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
  await screen.findByRole('button', { name: '甲（1行目）を上へ' });
  expect(button('甲（1行目）を上へ').disabled).toBe(true);
  expect(button('乙（3行目）を下へ').disabled).toBe(true);
  button('甲（2行目）を下へ').focus();
  await user.keyboard('{Enter}');
  expect(button('甲（1行目）を下へ').disabled).toBe(true);
  expect(state.move).toHaveBeenCalledExactlyOnceWith(state.organization.id, ['0', '2', '1']);
  await act(async () => finish({ ok: true, data: {} }));
  expect(document.activeElement).toBe(button('甲（3行目）を上へ'));
  state.move.mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: '失敗' } });
  button('乙（2行目）を上へ').focus();
  await user.keyboard(' ');
  await waitFor(() => expect(state.toast).toHaveBeenCalledWith('並び替えの保存に失敗しました', 'error'));
  expect(document.activeElement).toBe(button('乙（2行目）を上へ'));
  expect(state.move).toHaveBeenCalledTimes(2);
  expect(button('乙（2行目）を上へ').disabled).toBe(false);
});

it.each([true, false])('disables both moves for one row (mobile=%s)', async mobile => {
  state.mobile = mobile;
  state.read.mockResolvedValueOnce({ data: [{ id: '1', name: '甲', positions: [] }], error: null });
  render(view());
  const moves = await screen.findAllByRole('button', { name: /甲（1行目）を[上下]へ/ });
  expect(moves).toHaveLength(2);
  expect(moves.every(button => button.hasAttribute('disabled'))).toBe(true);
});
