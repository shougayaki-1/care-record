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
  mobile: false, push: vi.fn(),
  toast: vi.fn(), confirm: vi.fn(), read: vi.fn(), presets: vi.fn(),
  move: vi.fn(), save: vi.fn(), saveTerms: vi.fn(), archive: vi.fn(), remove: vi.fn(),
}));
vi.mock('next/navigation', async importOriginal => ({ ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: state.push }), useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => window.location.pathname,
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
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollTerms: state.payroll, savePayrollTerms: state.saveTerms }));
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
import { staffReturnHref } from '@/features/people/staffLocation';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';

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
  invalidateWorkspaceSession();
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
  // A row in the staff directory is not evidence of missing pay terms.
  expect(screen.queryByText(/給与条件が未登録|給与条件未設定/)).toBeNull();
  expect(screen.getByRole('tablist', { name: '職員詳細' })).toBeTruthy();
  expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
    '基本情報', '所属・在籍', '勤務条件・休暇', '雇用契約・給与条件', 'アカウント・権限',
  ]);
  const shortcut = screen.getByRole('button', { name: '給与条件を確認' });
  const tabs = screen.getByRole('tablist', { name: '職員詳細' });
  expect(shortcut.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(shortcut);
  expect(await screen.findByRole('button', { name: '給与条件を保存' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '雇用契約・給与条件' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('combobox', { name: '職員' })).toBeNull();
  expect(state.payroll).toHaveBeenCalledExactlyOnceWith(state.organization.id);
  expect(state.settings).not.toHaveBeenCalled();
  expect(state.work).not.toHaveBeenCalled();
});

it.each([true, false])('registers a new staff member, then saves terms for that returned ID without reselecting (mobile=%s)', async mobile => {
  state.mobile = mobile;
  state.owner = true;
  const older = { ...unlinked, id: '80000000-0000-4000-8000-000000000001', name: '合成職員' };
  const newly = { ...older, id: '80000000-0000-4000-8000-000000000002', employment_type: '常勤', work_style: '兼務' };
  let rows = [older];
  let terms: object[] = [];
  state.read.mockImplementation((table: string) =>
    Promise.resolve({ data: table === 'staffs' ? rows : [], error: null }));
  state.save.mockImplementation(async () => {
    rows = [older, newly];
    return { ok: true, data: { success: true, staffId: newly.id } };
  });
  const knownTerm = { id: 'term-older', contractId: 'contract-older', active: true,
    from: '2026-01-01', until: null, effectiveUntil: null, at: '2026-01-01T09:00:00Z',
    policy: { source: 'internal', unit: 'hour', closingDay: 0, shortMonth: 'hold', partial: 'hold', leave: 'hold',
      rounding: 'none', items: [], premiumBps: [null, null, null, null], baseYen: '9000' } };
  state.payroll.mockImplementation(async () => ({ ok: true, data: { enabled: true, staff: [
    { staffId: older.id, name: older.name, employerKnown: true, terms: [knownTerm] },
    { staffId: newly.id, name: newly.name, employerKnown: true, terms },
  ] } }));
  state.saveTerms.mockImplementation(async (_org: string, input) => {
    terms = [{ ...knownTerm, id: 'term-new', contractId: 'contract-new', from: input.from, policy: input.policy }];
    return { ok: true, data: { status: 'recorded', id: 'term-new' } };
  });
  render(view());
  fireEvent.click(await screen.findByRole('button', { name: 'スタッフを追加' }));
  fireEvent.change(await screen.findByRole('textbox', { name: /スタッフ名/ }), { target: { value: newly.name } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('職員を登録しました')).toBeTruthy();
  expect(state.save).toHaveBeenCalledExactlyOnceWith(state.organization.id, expect.objectContaining({
    staffId: null, name: newly.name, linkedUserId: null,
  }));
  expect(state.payroll).not.toHaveBeenCalled();
  expect(state.settings).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '給与条件を確認' }));
  const save = await screen.findByRole('button', { name: '給与条件を保存' });
  expect(screen.getByRole('tab', { name: '雇用契約・給与条件' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('combobox', { name: '職員' })).toBeNull();
  expect(screen.queryByDisplayValue('9000')).toBeNull();
  fireEvent.change(screen.getByLabelText(/^適用開始日/), { target: { value: '2027-01-01' } });
  for (const [label, option] of [['給与の計算方法', 'CareRecordで算定'], ['締日', '月末'], ['給与区分', '時給']]) {
    fireEvent.mouseDown(screen.getByRole('combobox', { name: new RegExp('^' + label) }));
    fireEvent.click(await screen.findByRole('option', { name: option }));
  }
  fireEvent.change(screen.getByLabelText(/^時給（円）/), { target: { value: '1200' } });
  fireEvent.click(save);
  await waitFor(() => expect(state.saveTerms).toHaveBeenCalledExactlyOnceWith(state.organization.id,
    expect.objectContaining({ staffId: newly.id, contractId: null, previous: null, from: '2027-01-01',
      policy: expect.objectContaining({ baseYen: '1200', unit: 'hour', closingDay: 0 }) })));
  expect(await screen.findByText('給与条件を保存しました。')).toBeTruthy();
  expect(await screen.findByDisplayValue('1200')).toBeTruthy();
  expect(screen.queryByDisplayValue('9000')).toBeNull();
  expect(state.save).toHaveBeenCalledTimes(1);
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
  expect(screen.queryByRole('button', { name: '給与条件を確認' })).toBeNull();
  expect(screen.queryByText(/給与条件が未登録|給与条件未設定/)).toBeNull();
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
  fireEvent.click(await screen.findByRole('button', { name: '名簿の管理' }));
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
  fireEvent.click(await screen.findByRole('button', { name: '名簿の管理' }));
  const moves = await screen.findAllByRole('button', { name: /甲（1行目）を[上下]へ/ });
  expect(moves).toHaveLength(2);
  expect(moves.every(button => button.hasAttribute('disabled'))).toBe(true);
});


it('opens only the requested related work and returns to the same staff, month, filter and position', async () => {
  state.owner = true;
  const person = { ...unlinked, id: '80000000-0000-4000-8000-000000000001' };
  state.read.mockImplementation((table: string) => Promise.resolve({ data: table === 'staffs' ? [person] : [], error: null }));
  window.history.replaceState(null, '', '/app/staff');
  const mounted = render(view());
  fireEvent.change(await screen.findByRole('searchbox'), {target:{value:'介護'}});
  fireEvent.click(screen.getByRole('button', {name:'甲の職員詳細'}));
  fireEvent.change(screen.getByLabelText('対象月'), {target:{value:'2027-03'}});
  const related = screen.getByRole('link', {name:'勤務実績を確認'});
  const area = related.closest<HTMLElement>('[data-directory-scroll]')!;
  area.scrollTop = 82;
  area.querySelector<HTMLElement>('[data-person-list]')!.scrollTop = 49;
  const destination = new URL(related.getAttribute('href')!, location.origin);
  fireEvent.click(related);
  expect(state.push).toHaveBeenCalledExactlyOnceWith(related.getAttribute('href'));
  expect(destination.pathname).toBe('/app/attendance-v2/work');
  expect(destination.searchParams.get('start')).toBe('2027-03-01');
  expect(destination.searchParams.get('end')).toBe('2027-04-01');
  expect(staffReturnHref(destination.searchParams, person.id)).toBe(`/app/staff?staff=${person.id}&pane=basic&month=2027-03`);
  mounted.unmount();
  window.history.replaceState(null,'',staffReturnHref(destination.searchParams, person.id)!);
  render(view());
  const link = await screen.findByRole('link', {name:'勤務実績を確認'});
  expect((screen.getByLabelText('対象月') as HTMLInputElement).value).toBe('2027-03');
  expect(document.querySelector<HTMLInputElement>('input[type=search]')?.value).toBe('介護');
  expect(link.closest<HTMLElement>('[data-directory-scroll]')!.scrollTop).toBe(82);
  expect(link.closest<HTMLElement>('[data-directory-scroll]')!.querySelector<HTMLElement>('[data-person-list]')!.scrollTop).toBe(49);
  expect(document.activeElement).toBe(link);
  expect(state.payroll).not.toHaveBeenCalled();
  expect(state.work).not.toHaveBeenCalled();
  expect(state.settings).not.toHaveBeenCalled();
});


it.each([true, false])('waits for current staff grants before restoring related link focus (authorized=%s)', async allowed => {
  const person = { ...unlinked, id: '80000000-0000-4000-8000-000000000001' };
  state.read.mockImplementation((table: string) => Promise.resolve({ data: table === 'staffs' ? [person] : [], error: null }));
  state.readAccess.mockResolvedValueOnce({ ok: true, data: { attendance: true } });
  let finishReturn!: (value: unknown) => void;
  state.readAccess.mockImplementationOnce(() => new Promise(resolve => { finishReturn = resolve; }));
  window.history.replaceState(null, '', '/app/staff');
  const mounted = render(view());
  fireEvent.click(await screen.findByRole('button', { name: '甲の職員詳細' }));
  const original = await screen.findByRole('link', { name: '勤務実績を確認' });
  const destination = new URL(original.getAttribute('href')!, location.origin);
  fireEvent.click(original);
  mounted.unmount();
  window.history.replaceState(null, '', staffReturnHref(destination.searchParams, person.id)!);
  render(view());
  const heading = await screen.findByRole('heading', { name: '甲' });
  expect(document.activeElement).toBe(heading);
  expect(screen.queryByRole('link', { name: '勤務実績を確認' })).toBeNull();
  await waitFor(() => expect(state.readAccess).toHaveBeenCalledTimes(2));
  await act(async () => finishReturn({ ok: true, data: { attendance: allowed } }));
  if (allowed) expect(document.activeElement).toBe(await screen.findByRole('link', { name: '勤務実績を確認' }));
  else {
    expect(screen.queryByRole('link', { name: '勤務実績を確認' })).toBeNull();
    expect(document.activeElement).toBe(heading);
  }
});

it('separates mobile list scroll before selection from detail and inner-list scroll when returning and closing', async () => {
  state.owner = true;
  state.mobile = true;
  const person = { ...unlinked, id: '80000000-0000-4000-8000-000000000001' };
  state.read.mockImplementation((table: string) => Promise.resolve({ data: table === 'staffs' ? [person] : [], error: null }));
  window.history.replaceState(null, '', '/app/staff');
  const mounted = render(view());
  const row = await screen.findByRole('button', { name: '甲の職員詳細' });
  row.closest<HTMLElement>('[data-directory-scroll]')!.scrollTop = 240;
  fireEvent.click(row);
  const original = screen.getByRole('link', { name: '勤務実績を確認' });
  const detailPage = original.closest<HTMLElement>('[data-directory-scroll]')!;
  detailPage.scrollTop = 82;
  detailPage.querySelector<HTMLElement>('[data-person-list]')!.scrollTop = 0;
  const destination = new URL(original.getAttribute('href')!, location.origin);
  fireEvent.click(original);
  mounted.unmount();
  window.history.replaceState(null, '', staffReturnHref(destination.searchParams, person.id)!);
  render(view());
  const returned = await screen.findByRole('link', { name: '勤務実績を確認' });
  expect(returned.closest<HTMLElement>('[data-directory-scroll]')!.scrollTop).toBe(82);
  fireEvent.click(screen.getByRole('button', { name: '一覧へ戻る' }));
  const restored = screen.getByRole('button', { name: '甲の職員詳細' });
  expect(restored.closest<HTMLElement>('[data-directory-scroll]')!.scrollTop).toBe(240);
  expect(document.activeElement).toBe(restored);
});

it('does not carry directory filters to another workspace or select a missing staff on return', async () => {
  state.owner = true;
  const person = { ...unlinked, id: '80000000-0000-4000-8000-000000000001' };
  state.read.mockImplementation((table: string, org: string) => Promise.resolve({
    data: table === 'staffs' && org === 'synthetic-organization' ? [person] : [], error: null,
  }));
  window.history.replaceState(null, '', '/app/staff');
  const mounted = render(view());
  fireEvent.change(await screen.findByRole('searchbox'), {target:{value:'介護'}});
  fireEvent.click(screen.getByRole('button',{name:'甲の職員詳細'}));
  fireEvent.change(screen.getByLabelText('対象月'),{target:{value:'2027-03'}});
  fireEvent.click(screen.getByRole('link',{name:'勤務実績を確認'}));
  mounted.unmount();
  state.organization = {id:'other-org'};
  invalidateWorkspaceSession();
  window.history.replaceState(null,'',`/app/staff?staff=${person.id}&pane=basic&month=2027-03`);
  render(view());
  expect(await screen.findByText('指定した職員を確認できません。名簿から選び直してください。')).toBeTruthy();
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  expect(screen.queryByRole('heading',{name:'甲'})).toBeNull();
  expect(state.payroll).not.toHaveBeenCalled();
});
