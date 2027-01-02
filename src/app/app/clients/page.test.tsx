// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ClientsPage from './page';

const clientScope = vi.hoisted(() => ({ org: 'org', clients: true, push: vi.fn() }));
const updateClientName = vi.hoisted(() => vi.fn());
const retention = vi.hoisted(() => ({ confirm: vi.fn(), archive: vi.fn(), remove: vi.fn(), toast: vi.fn() }));
const read = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const query = {
        select: () => query, eq: () => query, order: () => query, is: () => query,
        then: (resolve: (value: unknown) => void) => read().then(resolve),
      };
      return query;
    },
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: clientScope.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: clientScope.org, effectivePermissions: { management: { clients: clientScope.clients } } }, userId: 'user', loading: false,
}) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: retention.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => retention.confirm }));
vi.mock('@/app/actions/clients', () => ({ updateClientName, setClientArchived: retention.archive, softDeleteClient: retention.remove }));

afterEach(() => { clientScope.org = 'org'; clientScope.clients = true; cleanup(); read.mockReset(); vi.clearAllMocks(); });

it('distinguishes an initial failure from a successful empty retry', async () => {
  read.mockResolvedValueOnce({ error: new Error('internal') }).mockResolvedValueOnce({ data: [] });
  render(<ClientsPage />);
  expect((await screen.findByRole('alert')).textContent).toBe('利用者一覧の取得に失敗しました。');
  expect(screen.queryByText('利用者が登録されていません')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(await screen.findByText('利用者が登録されていません')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('removes stale actions while waiting and ignores late archived rows after switching back', async () => {
  const previous = Promise.withResolvers<unknown>();
  const latest = Promise.withResolvers<unknown>();
  const row = { id: 'a', name: '初回', assignments: [], archived_at: null };
  read.mockResolvedValueOnce({ data: [row] }).mockReturnValueOnce(previous.promise).mockReturnValueOnce(latest.promise);
  render(<ClientsPage />);
  await screen.findByText('初回');
  const toggle = screen.getByLabelText('非表示の利用者も表示');
  fireEvent.click(toggle);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText(/氏名を編集/)).toBeNull();
  fireEvent.click(toggle);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(screen.getByText(/読み込み中/)).toBeTruthy();
  await act(async () => latest.resolve({ data: [{ ...row, name: '最新' }] }));
  await act(async () => previous.resolve({ data: [{ ...row, name: '終了', archived_at: '2026-01-01' }] }));
  expect(screen.getByText('最新')).toBeTruthy();
  expect(screen.queryByText('終了')).toBeNull();
});

it('does not restore an archived row when a rename finishes after the filter changed', async () => {
  const save = Promise.withResolvers<unknown>();
  updateClientName.mockReturnValueOnce(save.promise);
  const row = { id: 'a', name: '合成氏名', assignments: [], archived_at: null };
  const archived = { ...row, id: 'b', name: '終了', archived_at: '2026-01-01' };
  read.mockResolvedValueOnce({ data: [row] }).mockResolvedValueOnce({ data: [row, archived] })
    .mockResolvedValueOnce({ data: [row] });
  render(<ClientsPage />);
  await screen.findByText('合成氏名');
  const toggle = screen.getByLabelText('非表示の利用者も表示');
  fireEvent.click(toggle);
  await screen.findByText('終了');
  fireEvent.click(screen.getByRole('button', { name: '合成氏名の氏名を編集' }));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: '変更後' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(toggle);
  await screen.findByText('合成氏名');
  await act(async () => save.resolve({ ok: true, data: { name: '変更後' } }));
  expect(screen.getByText('変更後')).toBeTruthy();
  expect(screen.queryByText('終了')).toBeNull();
});


it('distinguishes hiding from deletion and preserves records on confirmation', async () => {
  const active = { id: 'active', name: '通常', assignments: [], archived_at: null };
  const archived = { ...active, id: 'archived', name: '非表示中', archived_at: '2026-01-01' };
  read.mockResolvedValue({ data: [active, archived] });
  retention.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  retention.remove.mockResolvedValue({ ok: true, data: { success: true } });
  render(<ClientsPage />);
  await screen.findByRole('button', { name: '通常を一覧から非表示にする' });
  expect(screen.getByRole('button', { name: '非表示中を一覧に再表示する' })).toBeTruthy();
  const remove = screen.getByRole('button', { name: /削除状態にする$/ });
  await act(async () => fireEvent.click(remove));
  expect(retention.confirm).toHaveBeenCalledWith(expect.objectContaining({
    message: expect.stringContaining('介護記録は保持期間中'), confirmText: '削除状態にする',
  }));
  expect(retention.remove).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(remove));
  expect(retention.remove).toHaveBeenCalledExactlyOnceWith('org', 'archived', '利用者管理画面から削除');
  expect(retention.archive).not.toHaveBeenCalled();
  expect(retention.toast).toHaveBeenCalledWith('削除状態にしました');
});

it('keeps the archive prerequisite accurate after a stale delete attempt', async () => {
  read.mockResolvedValue({ data: [{ id: 'b', name: '合成', assignments: [], archived_at: '2026-01-01' }] });
  retention.confirm.mockResolvedValueOnce(true);
  retention.remove.mockResolvedValueOnce({ ok: false, error: {
    code: 'VALIDATION_ERROR', message: '完全削除の前に利用者をアーカイブしてください',
  } });
  render(<ClientsPage />);
  fireEvent.click(await screen.findByRole('button', { name: /削除状態にする$/ }));
  await waitFor(() => expect(retention.toast).toHaveBeenCalledWith('削除状態にする前に利用者をアーカイブしてください', 'error'));
  expect(retention.remove).toHaveBeenCalledOnce();
});
it('paginates the loaded roster without another read and keeps identical names distinct', { timeout: 15000 }, async () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({
    id: 'id-' + i, name: i === 0 || i === 499 ? '長い合成の同名利用者' : '合成' + i,
    assignments: [], archived_at: null,
  }));
  read.mockResolvedValue({ data: rows });
  render(<ClientsPage />);
  expect(await screen.findByText('全500件中 1〜20件')).toBeTruthy();
  const seen: string[] = [];
  for (let i = 0; i < 25; i++) {
    seen.push(...Array.from(document.querySelectorAll('[data-client-row]'), row => row.getAttribute('data-client-row')!));
    if (i !== 24) fireEvent.click(screen.getByRole('button', { name: '次のページ' }));
  }
  expect(seen).toEqual(rows.map(row => row.id));
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '同名' } });
  expect(screen.getAllByText('長い合成の同名利用者')).toHaveLength(2);
  fireEvent.change(search, { target: { value: '対象外' } });
  expect(screen.getByText('該当する利用者がいません')).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
});

it('restores a search and the nearest row after the chosen client disappears', async () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({
    id: 'row-' + i, name: '合成' + i, assignments: [], archived_at: null,
  }));
  read.mockResolvedValueOnce({ data: rows }).mockResolvedValueOnce({ data: rows.slice(0, 20) });
  const page = render(<ClientsPage />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: '合成' } });
  fireEvent.click(await screen.findByRole('button', { name: '次のページ' }));
  expect(screen.queryByRole('button', { name: '詳細設定' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '合成20' }));
  page.unmount();
  render(<ClientsPage />);
  expect((await screen.findByRole('searchbox') as HTMLInputElement).value).toBe('合成');
  await waitFor(() => expect(document.activeElement?.getAttribute('data-client-row')).toBe('row-19'));
  expect(window.location.search).toBe('');
});

it('restores the exact page, scroll position and focus after opening a client by name', async () => {
  const rows = Array.from({ length: 24 }, (_, i) => ({ id: 'row-' + i, name: '合成' + i, assignments: [], archived_at: null }));
  read.mockResolvedValue({ data: rows });
  const view = render(<ClientsPage />);
  const search = await screen.findByRole('searchbox');
  fireEvent.change(search, { target: { value: '合成' } });
  fireEvent.click(await screen.findByRole('button', { name: '次のページ' }));
  search.closest<HTMLElement>('[data-client-scroll]')!.scrollTop = 112;
  fireEvent.click(screen.getByRole('button', { name: '合成22' }));
  expect(clientScope.push).toHaveBeenCalledExactlyOnceWith('/app/clients/row-22');
  view.unmount();
  render(<ClientsPage />);
  const selected = await screen.findByRole('button', { name: '合成22' });
  expect(document.activeElement).toBe(selected);
  expect(selected.closest('[data-client-scroll]')?.scrollTop).toBe(112);
  expect(screen.getByText('全24件中 21〜24件')).toBeTruthy();
});

it('drops the return hint and does not reload a client list after a permission loss', async () => {
  read.mockResolvedValue({ data: [{ id: 'client', name: '旧事業所', assignments: [], archived_at: null }] });
  const view = render(<ClientsPage />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: '旧事業所' } });
  fireEvent.click(await screen.findByRole('button', { name: '旧事業所' }));
  clientScope.clients = false;
  view.rerender(<ClientsPage />);
  expect(screen.getByRole('alert').textContent).toContain('表示できません');
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(read).toHaveBeenCalledOnce();
  clientScope.org = 'other-org';
  clientScope.clients = true;
  read.mockResolvedValue({ data: [] });
  view.rerender(<ClientsPage />);
  expect((await screen.findByRole<HTMLInputElement>('searchbox')).value).toBe('');
  expect(await screen.findByText('利用者が登録されていません')).toBeTruthy();
});
