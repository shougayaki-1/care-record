// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS } from '@/utils/permissions';

const state = vi.hoisted(() => ({
  organization: { id: 'synthetic-organization' },
  owner: false, permitted: true, readAccess: vi.fn(), payroll: vi.fn(), settings: vi.fn(), work: vi.fn(),
  mobile: false,
  toast: vi.fn(), confirm: vi.fn(), read: vi.fn(), presets: vi.fn(),
  move: vi.fn(), save: vi.fn(), archive: vi.fn(), remove: vi.fn(),
}));
vi.mock('@mui/material/useMediaQuery', () => ({ default: () => state.mobile }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { ...state.organization, role: state.owner ? 'owner' : 'member',
    effectivePermissions: state.owner ? FULL_PERMISSIONS : {
      ...EMPTY_PERMISSIONS, management: { ...EMPTY_PERMISSIONS.management, staffs: state.permitted },
    } },
  loading: false, status: 'ready', userId: 'actor',
}) }));
vi.mock('@/app/actions/attendanceSettings', () => ({
  getAttendanceAccess: state.readAccess, getAttendanceSettings: state.settings,
}));
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollTerms: state.payroll }));
vi.mock('@/app/actions/attendanceWork', () => ({ readWorkSettings: state.work }));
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
  state.owner = false;
  state.permitted = true;
  state.readAccess.mockResolvedValue({ ok: true, data: {} });
  state.read.mockResolvedValue(empty);
  state.presets.mockResolvedValue({ ok: true, data: [] });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const unlinked = { id: 'p1', name: '甲', positions: ['介護'], user_id: null, archived_at: null };
it('opens the existing staff editor from the labelled basic-information icon', async () => {
  state.read.mockResolvedValueOnce({ data: [unlinked], error: null });
  render(view());
  fireEvent.click(await screen.findByRole('button', { name: '甲の職員詳細' }));
  fireEvent.click(screen.getByRole('button', { name: '基本情報を編集' }));
  expect(await screen.findByRole('dialog', { name: 'スタッフの編集' })).toBeTruthy();
  expect((screen.getByRole('textbox', { name: /スタッフ名/ }) as HTMLInputElement).value).toBe('甲');
});
it('loads the actual terms editor in two actions, without preloading other staff settings', async () => {
  state.owner = true;
  state.read.mockResolvedValueOnce({ data: [unlinked], error: null });
  state.payroll.mockResolvedValue({ ok: true, data: { enabled: true, staff: [
    { staffId: 'p1', name: '甲', employerKnown: true, terms: [] },
    { staffId: 'p2', name: '乙', employerKnown: true, terms: [] },
  ] } });
  render(view());
  fireEvent.click(await screen.findByRole('button', { name: '甲の職員詳細' }));
  expect(state.payroll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: '雇用契約・給与条件' }));
  expect(await screen.findByRole('button', { name: '給与条件を保存' })).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: '職員' })).toBeNull();
  expect(state.payroll).toHaveBeenCalledExactlyOnceWith(state.organization.id);
  expect(state.settings).not.toHaveBeenCalled();
  expect(state.work).not.toHaveBeenCalled();
});

it('retains the filter and keyboard position without reading pay or owner-only fields for a roster editor', async () => {
  state.read.mockResolvedValueOnce({ data: [unlinked], error: null });
  render(view());
  const input = await screen.findByRole('searchbox');
  fireEvent.change(input, { target: { value: '介護' } });
  const row = screen.getByRole('button', { name: '甲の職員詳細' });
  fireEvent.click(row);
  await waitFor(() => expect(state.readAccess).toHaveBeenCalledOnce());
  expect(screen.queryByRole('tab', { name: /給与|在籍/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'アカウント・権限' }));
  expect(screen.getByText('未連携')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'アカウントを招待' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
  expect(document.activeElement).toBe(row);
  expect((input as HTMLInputElement).value).toBe('介護');
  expect(state.payroll).not.toHaveBeenCalled();
  expect(state.settings).not.toHaveBeenCalled();
});

it('requests only the selected staff scope and does not carry a prior staff grant to another staff', async () => {
  state.read.mockResolvedValueOnce({ data: [unlinked, { ...unlinked, id: 'p2', name: '乙' }], error: null });
  let finishSecond!: (value: unknown) => void;
  state.readAccess.mockImplementation((_org, staffId) => staffId === 'p1'
    ? Promise.resolve({ ok: true, data: { payroll_manage: true, attendance: true, work_settings: true } })
    : new Promise(resolve => { finishSecond = resolve; }));
  render(view());
  fireEvent.click(await screen.findByRole('button', { name: '甲の職員詳細' }));
  await screen.findByRole('tab', { name: '雇用契約・給与条件' });
  expect(state.readAccess).toHaveBeenLastCalledWith(state.organization.id, 'p1');
  fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
  fireEvent.click(screen.getByRole('button', { name: '乙の職員詳細' }));
  expect(screen.queryByRole('tab', { name: '雇用契約・給与条件' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '勤務条件・休暇' })).toBeNull();
  await waitFor(() => expect(state.readAccess).toHaveBeenLastCalledWith(state.organization.id, 'p2'));
  await act(async () => finishSecond({ ok: true, data: { any_payroll_manage: true, any_attendance: true } }));
  expect(screen.queryByRole('tab', { name: '雇用契約・給与条件' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '勤務条件・休暇' })).toBeNull();
  expect(screen.queryByRole('link', { name: '勤務実績を確認' })).toBeNull();
  expect(state.payroll).not.toHaveBeenCalled();
  expect(state.work).not.toHaveBeenCalled();
});

it('removes privileged tabs after a returning tab rechecks a revoked individual grant', async () => {
  state.read.mockResolvedValueOnce({ data: [unlinked], error: null });
  state.readAccess.mockResolvedValueOnce({ ok: true, data: { payroll_manage: true } })
    .mockResolvedValueOnce({ ok: true, data: { payroll_manage: false } });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  try {
    render(view());
    fireEvent.click(await screen.findByRole('button', { name: '甲の職員詳細' }));
    await screen.findByRole('tab', { name: '雇用契約・給与条件' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screen.queryByRole('tab', { name: '雇用契約・給与条件' })).toBeNull());
    expect(state.readAccess.mock.calls).toEqual([
      [state.organization.id, 'p1'], [state.organization.id, 'p1'],
    ]);
    expect(state.payroll).not.toHaveBeenCalled();
  } finally {
    visibility.mockRestore();
  }
});

it('does not mount the roster at all after permission loss', () => {
  state.permitted = false;
  render(view());
  expect(screen.getByRole('alert').textContent).toContain('職員名簿を表示できません');
  expect(state.read).not.toHaveBeenCalled();
  expect(state.readAccess).not.toHaveBeenCalled();
});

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
  fireEvent.click(screen.getByRole('button', { name: '名簿の管理' }));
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
  fireEvent.click(screen.getByRole('button', { name: '名簿の管理' }));
  const moves = await screen.findAllByRole('button', { name: /甲（1行目）を[上下]へ/ });
  expect(moves).toHaveLength(2);
  expect(moves.every(button => button.hasAttribute('disabled'))).toBe(true);
});
