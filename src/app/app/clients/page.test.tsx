// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ClientsPage from './page';

const updateClientName = vi.hoisted(() => vi.fn());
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
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({
  currentOrg: { id: 'org' }, userId: 'user', loading: false,
}) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/app/actions/clients', () => ({ updateClientName }));

afterEach(() => { cleanup(); read.mockReset(); });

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
  const toggle = screen.getByLabelText('アーカイブを表示');
  fireEvent.click(toggle);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText('氏名を編集')).toBeNull();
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
  const toggle = screen.getByLabelText('アーカイブを表示');
  fireEvent.click(toggle);
  await screen.findByText('終了');
  fireEvent.click(screen.getByRole('button', { name: '氏名を編集' }));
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
    if (i !== 24) fireEvent.click(screen.getByRole('button', { name: '次へ' }));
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
  fireEvent.click(await screen.findByRole('button', { name: '次へ' }));
  fireEvent.click(screen.getByRole('button', { name: '詳細設定' }));
  page.unmount();
  render(<ClientsPage />);
  expect((await screen.findByRole('searchbox') as HTMLInputElement).value).toBe('合成');
  await waitFor(() => expect(document.activeElement?.getAttribute('data-client-row')).toBe('row-19'));
  expect(window.location.search).toBe('');
});
