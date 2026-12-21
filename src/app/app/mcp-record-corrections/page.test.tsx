// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ list: vi.fn(), workspace: vi.fn() }));
vi.mock('@/app/actions/mcpRecordEditReview', () => ({ listMcpRecordCorrectionProposals: mocks.list }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: mocks.workspace }));
import McpRecordCorrectionsPage from './page';
beforeEach(() => { vi.resetAllMocks(); mocks.workspace.mockReturnValue({ currentOrg: { id: 'org' }, loading: false }); });
afterEach(cleanup);

it('shows saved proposal metadata and a link to its review', async () => {
  mocks.list.mockResolvedValue({ ok: true, data: { proposals: [{ id: 'proposal', report_id: 'report', client_name: '利用者 A', confirmed_at: '2026-11-01T01:00:00Z', base_version: 2 }], has_more: false, offset: 0, limit: 20 } });
  await act(async () => { render(<McpRecordCorrectionsPage />); });
  expect(await screen.findByText(/利用者 A/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '訂正案を確認' }).getAttribute('href')).toBe('/app/mcp-record-edit/proposal');
  expect(mocks.list).toHaveBeenCalledWith('org', 0);
});

it('does not retain a previous organization while the new list loads', async () => {
  mocks.list.mockResolvedValueOnce({ ok: true, data: { proposals: [{ id: 'proposal', report_id: 'report', client_name: '利用者 A', confirmed_at: '2026-11-01T01:00:00Z', base_version: 2 }], has_more: false, offset: 0, limit: 20 } }).mockReturnValueOnce(new Promise(() => {}));
  let rerender!: ReturnType<typeof render>['rerender'];
  await act(async () => { ({ rerender } = render(<McpRecordCorrectionsPage />)); });
  expect(await screen.findByText(/利用者 A/)).toBeTruthy();
  mocks.workspace.mockReturnValue({ currentOrg: { id: 'other' }, loading: false });
  await act(async () => { rerender(<McpRecordCorrectionsPage />); });
  expect(screen.queryByText(/利用者 A/)).toBeNull();
  expect(screen.getByLabelText('読み込み中')).toBeTruthy();
});

it('retries a failed later page without returning to the first page', async () => {
  mocks.list
    .mockResolvedValueOnce({ ok: true, data: { proposals: [{ id: 'first', report_id: 'report', client_name: '利用者 A', confirmed_at: '2026-11-01T01:00:00Z', base_version: 2 }], has_more: true, offset: 0, limit: 20 } })
    .mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '訂正案を取得できませんでした' } });
  let settleRetry!: (value: unknown) => void;
  mocks.list.mockImplementationOnce(() => new Promise(resolve => { settleRetry = resolve; }));
  render(<McpRecordCorrectionsPage />);

  await screen.findByText(/利用者 A/);
  fireEvent.click(screen.getByRole('button', { name: '次へ' }));
  expect(await screen.findByText('訂正案を取得できませんでした')).toBeTruthy();
  expect(screen.queryByText(/利用者 A/)).toBeNull();
  expect(screen.queryByText('保存した訂正案はありません。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '再試行' }));
  await waitFor(() => expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 20], ['org', 20]]));
  expect(screen.getByRole('progressbar', { name: '読み込み中' })).toBeTruthy();
  expect(screen.queryByText('訂正案を取得できませんでした')).toBeNull();
  expect(screen.queryByRole('link', { name: '訂正案を確認' })).toBeNull();

  await act(async () => settleRetry({ ok: true, data: { proposals: [{ id: 'second', report_id: 'report', client_name: '利用者 B', confirmed_at: '2026-11-01T01:00:00Z', base_version: 2 }], has_more: false, offset: 20, limit: 20 } }));
  expect(screen.getByRole('link', { name: '訂正案を確認' }).getAttribute('href')).toBe('/app/mcp-record-edit/second');
  expect(screen.getByRole('button', { name: '前へ' })).toHaveProperty('disabled', false);
});

it('shows a real empty result after retrying a rejected first-page request', async () => {
  mocks.list.mockRejectedValueOnce(new Error('transport failure'))
    .mockResolvedValueOnce({ ok: true, data: { proposals: [], has_more: false, offset: 0, limit: 20 } });
  render(<McpRecordCorrectionsPage />);

  fireEvent.click(await screen.findByRole('button', { name: '再試行' }));
  expect(await screen.findByText('保存した訂正案はありません。')).toBeTruthy();
  expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 0]]);
});

it('ignores a successful retry that settles after switching workspaces', async () => {
  let finishOld!: (value: unknown) => void;
  mocks.list.mockRejectedValueOnce(new Error('first request failed'))
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
    .mockResolvedValueOnce({ ok: true, data: { proposals: [], has_more: false, offset: 0, limit: 20 } });
  const view = render(<McpRecordCorrectionsPage />);
  fireEvent.click(await screen.findByRole('button', { name: '再試行' }));
  await waitFor(() => expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 0]]));
  mocks.workspace.mockReturnValue({ currentOrg: { id: 'other' }, loading: false });
  view.rerender(<McpRecordCorrectionsPage />);
  expect(await screen.findByText('保存した訂正案はありません。')).toBeTruthy();
  await act(async () => finishOld({ ok: true, data: { proposals: [{ id: 'other-org', report_id: 'report', client_name: '切替前の表示', confirmed_at: '2026-11-01T01:00:00Z', base_version: 2 }], has_more: false, offset: 0, limit: 20 } }));
  expect(screen.queryByText(/切替前の表示/)).toBeNull();
  expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 0], ['other', 0]]);
});

it('keeps the whole-list empty message only on the first page', async () => {
  mocks.list.mockResolvedValueOnce({
    ok: true, data: { proposals: [], has_more: false, offset: 0, limit: 20 },
  });
  render(<McpRecordCorrectionsPage />);

  expect(await screen.findByText('保存した訂正案はありません。')).toBeTruthy();
  expect(screen.queryByText(/このページに表示できる訂正案はありません/)).toBeNull();
  expect(screen.getByRole('button', { name: '前へ' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '次へ' })).toHaveProperty('disabled', true);
  expect(mocks.list).toHaveBeenCalledExactlyOnceWith('org', 0);
});

it('shows an empty later page without saying the whole list is empty, and can go back', async () => {
  const firstPage = Array.from({ length: 20 }, (_, index) => ({
    id: `proposal-${index}`, report_id: 'report', client_name: `合成利用者${index + 1}`,
    confirmed_at: '2026-11-01T01:00:00Z', base_version: 2,
  }));
  mocks.list
    .mockResolvedValueOnce({ ok: true, data: { proposals: firstPage, has_more: true, offset: 0, limit: 20 } })
    .mockResolvedValueOnce({ ok: true, data: { proposals: [], has_more: false, offset: 20, limit: 20 } })
    .mockResolvedValueOnce({ ok: true, data: { proposals: firstPage, has_more: false, offset: 0, limit: 20 } });
  render(<McpRecordCorrectionsPage />);

  await screen.findByText(/利用者: 合成利用者20/);
  fireEvent.click(screen.getByRole('button', { name: '次へ' }));
  expect(await screen.findByText('このページに表示できる訂正案はありません。前のページに戻って確認してください。')).toBeTruthy();
  expect(screen.queryByText('保存した訂正案はありません。')).toBeNull();
  expect(screen.queryByRole('link', { name: '訂正案を確認' })).toBeNull();
  expect(screen.getByRole('button', { name: '次へ' })).toHaveProperty('disabled', true);
  expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 20]]);

  fireEvent.click(screen.getByRole('button', { name: '前へ' }));
  expect(await screen.findByText(/利用者: 合成利用者20/)).toBeTruthy();
  expect(screen.queryByText(/このページに表示できる訂正案はありません/)).toBeNull();
  expect(mocks.list.mock.calls).toEqual([['org', 0], ['org', 20], ['org', 0]]);
});
