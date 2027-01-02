// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RecordSelectPage from './page';

const mocks = vi.hoisted(() => ({
  shifts: vi.fn(),
  query: vi.fn<(table: string) => Promise<unknown>>(),
  select: vi.fn(),
  eq: vi.fn(),
  push: vi.fn(),
  workspace: {
    currentOrg: {
      id: 'org-1',
      effectivePermissions: {
        records: { view: 'all', create: 'all', edit: 'all', delete: 'all', approve: 'all' },
        shifts: { view: 'all', create: 'all', edit: 'all', delete: 'all' },
      },
    },
    userId: 'user-1',
    loading: false,
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => mocks.workspace }));
vi.mock('@/app/actions/shift', () => ({ getMyShiftsWithStatus: mocks.shifts }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from(table: string) {
      const query = {
        select: (projection: string) => { mocks.select(table, projection); return query; },
        eq: (column: string, value: string) => { mocks.eq(table, column, value); return query; },
        is: () => query,
        in: () => query,
        order: () => query,
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
          mocks.query(table).then(resolve, reject),
      };
      return query;
    },
  },
}));

const client = { id: 'client-1', name: '合成利用者' };
const draft = { id: 'draft-1', client_id: client.id, created_at: '2026-12-19T01:00:00Z' };
const shift = {
  id: 'shift-1', client_id: client.id, title: '合成シフト', report: null,
  status: 'confirmed', start_at: '2026-12-19T01:00:00Z', end_at: '2026-12-19T02:00:00Z',
};
const rows = (data: object[]) => ({ data, error: null });
const dbError = { data: null, error: { message: 'synthetic DB detail' } };
const shiftResult = (...data: typeof shift[]) => ({ ok: true, data });

function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.workspace.currentOrg.id = 'org-1';
  mocks.workspace.currentOrg.effectivePermissions.records.create = 'all';
  mocks.shifts.mockResolvedValue(shiftResult());
  mocks.query.mockImplementation(async table => rows(table === 'clients' ? [client] : []));
});
afterEach(cleanup);

describe('RecordSelectPage', () => {
  it('shows ordinary shift and draft states as text and retains the three record entry actions', async () => {
    mocks.shifts.mockResolvedValue({ ok: true, data: [{ ...shift, report: { status: 'approved' } }] });
    mocks.query.mockImplementation(async table => rows(table === 'clients' ? [client] : [draft]));
    const { container } = render(<RecordSelectPage />);
    expect(await screen.findByText('承認済み')).toBeTruthy();
    expect(await screen.findByText('下書き')).toBeTruthy();
    expect(container.querySelector('.MuiChip-root')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /合成シフト/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringContaining('?shiftId=shift-1&draftKey='));
    fireEvent.click(screen.getByRole('button', { name: /合成利用者.*新規作成/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/app\/record\/client-1\?draftKey=/));
    fireEvent.click(screen.getByRole('button', { name: /合成利用者.*下書き.*再開する/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringContaining('?reportId=draft-1&draftKey='));
  });

  it('starts clients and shifts together and starts drafts as soon as clients resolve', async () => {
    const clients = deferred();
    const shifts = deferred();
    const drafts = deferred();
    mocks.query.mockImplementation(table => table === 'clients' ? clients.promise : drafts.promise);
    mocks.shifts.mockReturnValue(shifts.promise);
    render(<RecordSelectPage />);

    await waitFor(() => {
      expect(mocks.query).toHaveBeenCalledWith('clients');
      expect(mocks.shifts).toHaveBeenCalledWith('org-1', expect.any(String), expect.any(String));
    });
    expect(mocks.query).not.toHaveBeenCalledWith('reports');

    await act(async () => clients.resolve(rows([client])));
    await waitFor(() => expect(mocks.query).toHaveBeenCalledWith('reports'));
    expect(screen.getByText('今日のシフトを取得中です。')).toBeTruthy();
    expect(screen.getByText('下書きを取得中です。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /合成利用者/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringMatching(/^\/app\/record\/client-1\?draftKey=/));

    await act(async () => drafts.resolve(rows([draft])));
    fireEvent.click(await screen.findByRole('button', { name: /再開する/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringContaining('?reportId=draft-1&draftKey='));

    await act(async () => shifts.resolve(shiftResult(shift)));
    fireEvent.click(await screen.findByRole('button', { name: /合成シフト/ }));
    expect(mocks.push).toHaveBeenLastCalledWith(expect.stringContaining('?shiftId=shift-1&draftKey='));
  });

  it.each([
    { failure: Promise.resolve({ ok: false, error: { code: 'STAFF_NOT_LINKED', message: 'スタッフ未紐付け' } }), message: 'スタッフ未紐付け' },
    { failure: Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: 'synthetic forbidden detail' } }), message: '今日のシフトを取得できませんでした。' },
    { failure: null, message: '今日のシフトを取得できませんでした。' },
  ])('keeps clients and drafts available and retries only failed shifts ($message)', async ({ failure, message }) => {
    if (failure) mocks.shifts.mockReturnValueOnce(failure);
    else mocks.shifts.mockRejectedValueOnce(new Error('synthetic failure'));
    render(<RecordSelectPage />);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(await screen.findByRole('button', { name: /合成利用者/ })).toBeTruthy();
    expect(await screen.findByText('下書きはありません。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
    expect(screen.queryByText('synthetic forbidden detail')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'シフトを再取得' }));

    expect(await screen.findByText('今日の自分のシフトはありません。')).toBeTruthy();
    expect(mocks.shifts).toHaveBeenCalledTimes(2);
    expect(mocks.query.mock.calls).toEqual([['clients'], ['reports']]);
  });

  it.each(['SESSION_EXPIRED', 'UNAUTHENTICATED'])('offers recovery instead of shift retry for %s', async code => {
    const message = 'セッションを確認できません。ログインし直してください。';
    mocks.shifts.mockResolvedValueOnce({ ok: false, error: { code, message: 'synthetic auth detail' } });
    render(<RecordSelectPage />);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText('synthetic auth detail')).toBeNull();
    const recovery = screen.getByRole('button', { name: 'ログアウトしてやり直す' });
    expect(recovery.closest('form')?.getAttribute('action')).toBe('/api/auth/recover');
    expect(recovery.closest('form')?.getAttribute('method')).toBe('post');
    expect(screen.queryByRole('button', { name: 'シフトを再取得' })).toBeNull();
    expect(mocks.shifts).toHaveBeenCalledTimes(1);
  });

  it('keeps shifts visible when clients fail, then starts drafts after a successful client retry', async () => {
    mocks.query.mockResolvedValueOnce(dbError);
    mocks.shifts.mockResolvedValue(shiftResult(shift));
    render(<RecordSelectPage />);

    expect(await screen.findByRole('button', { name: /合成シフト/ })).toBeTruthy();
    expect(screen.getByText('利用者を取得できませんでした。')).toBeTruthy();
    expect(screen.queryByText('表示できる利用者がいません')).toBeNull();
    expect(screen.queryByText('synthetic DB detail')).toBeNull();
    expect(mocks.query).not.toHaveBeenCalledWith('reports');

    fireEvent.click(screen.getByRole('button', { name: '利用者を再取得' }));
    expect(await screen.findByRole('button', { name: /合成利用者/ })).toBeTruthy();
    expect(await screen.findByText('下書きはありません。')).toBeTruthy();
    expect(mocks.shifts).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls).toEqual([['clients'], ['clients'], ['reports']]);
  });

  it('retries a draft query failure independently while keeping clients available', async () => {
    mocks.query.mockResolvedValueOnce(rows([client])).mockResolvedValueOnce(dbError).mockResolvedValueOnce(rows([draft]));
    render(<RecordSelectPage />);

    expect(await screen.findByText('下書きを取得できませんでした。')).toBeTruthy();
    expect(screen.getByRole('button', { name: /合成利用者/ })).toBeTruthy();
    expect(screen.queryByText('下書きはありません。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '下書きを再取得' }));

    expect(await screen.findByRole('button', { name: /再開する/ })).toBeTruthy();
    expect(mocks.query.mock.calls).toEqual([['clients'], ['reports'], ['reports']]);
    expect(mocks.shifts).toHaveBeenCalledTimes(1);
  });

  it('shows successful empty clients and skips the draft query', async () => {
    mocks.query.mockResolvedValue(rows([]));
    render(<RecordSelectPage />);
    expect(await screen.findByText('表示できる利用者がいません')).toBeTruthy();
    expect(screen.getByText('今日の自分のシフトはありません。')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.query.mock.calls).toEqual([['clients']]);
  });

  it('discards late clients after switching organizations before clients resolve', async () => {
    const previousClients = deferred();
    mocks.query.mockReturnValueOnce(previousClients.promise).mockResolvedValue(rows([]));
    const view = render(<RecordSelectPage />);
    await waitFor(() => expect(mocks.query).toHaveBeenCalledWith('clients'));

    mocks.workspace.currentOrg.id = 'org-2';
    view.rerender(<RecordSelectPage />);
    expect(await screen.findByText('表示できる利用者がいません')).toBeTruthy();

    await act(async () => previousClients.resolve(rows([client])));
    expect(screen.queryByText(/合成利用者/)).toBeNull();
    expect(mocks.query).not.toHaveBeenCalledWith('reports');
  });

  it('immediately hides old clients and discards late shifts and drafts on organization change', async () => {
    const previousDrafts = deferred();
    const previousShifts = deferred();
    const secondClients = deferred();
    mocks.query.mockResolvedValueOnce(rows([client])).mockReturnValueOnce(previousDrafts.promise)
      .mockReturnValueOnce(secondClients.promise);
    mocks.shifts.mockReturnValueOnce(previousShifts.promise);
    const view = render(<RecordSelectPage />);
    expect(await screen.findByRole('button', { name: /合成利用者/ })).toBeTruthy();
    await waitFor(() => expect(mocks.query).toHaveBeenCalledWith('reports'));

    mocks.workspace.currentOrg.id = 'org-2';
    view.rerender(<RecordSelectPage />);
    expect(screen.queryByText(/合成利用者/)).toBeNull();
    await act(async () => secondClients.resolve(rows([{ ...client, name: '切替先利用者' }])));
    expect(await screen.findByRole('button', { name: /切替先利用者/ })).toBeTruthy();

    await act(async () => {
      previousDrafts.resolve(rows([draft]));
      previousShifts.resolve(shiftResult(shift));
    });
    expect(screen.queryByRole('button', { name: /再開する|合成シフト/ })).toBeNull();
    expect(screen.getByText('下書きはありません。')).toBeTruthy();
  });

  it('keeps the current organization’s assigned client within the API row limit', async () => {
    mocks.workspace.currentOrg.id = 'org-2';
    mocks.workspace.currentOrg.effectivePermissions.records.create = 'assigned';
    const assignments = [
      { helperId: 'user-1', organizationId: 'org-1', client: { id: 'other-org', name: '別事業所の利用者' } },
      { helperId: 'user-2', organizationId: 'org-2', client: { id: 'other-helper', name: '別担当者の利用者' } },
      { helperId: 'user-1', organizationId: 'org-2', client },
    ];
    mocks.query.mockImplementationOnce(async () => {
      const projection = mocks.select.mock.calls.find(([table]) => table === 'assignments')?.[1];
      const filters = new Map(mocks.eq.mock.calls
        .filter(([table]) => table === 'assignments')
        .map(([, column, value]) => [column, value]));
      const helperId = filters.get('helper_id');
      const organizationId = filters.get('clients.organization_id');
      const matches = assignments
        .filter(row => !helperId || row.helperId === helperId)
        .map(row => ({ clients: !organizationId || row.organizationId === organizationId ? row.client : null }));
      // Simulate a one-row API cap on assignments after embedding and filtering.
      const topLevelRows = projection === 'clients!inner(id, name)' ? matches.filter(row => row.clients) : matches;
      return rows(topLevelRows.slice(0, 1));
    });
    render(<RecordSelectPage />);

    await waitFor(() => expect(mocks.query).toHaveBeenCalledWith('assignments'));
    expect(mocks.eq).toHaveBeenCalledWith('assignments', 'helper_id', 'user-1');
    expect(mocks.eq).toHaveBeenCalledWith('assignments', 'clients.organization_id', 'org-2');
    expect(await screen.findByRole('button', { name: /合成利用者/ })).toBeTruthy();
    expect(mocks.select).toHaveBeenCalledWith('assignments', 'clients!inner(id, name)');
    expect(screen.queryByRole('button', { name: /別事業所の利用者|別担当者の利用者/ })).toBeNull();
  });
});
