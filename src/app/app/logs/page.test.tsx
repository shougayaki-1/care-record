// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import LogsPage from './page';

const state = vi.hoisted(() => ({ org: { id: 'A' }, actor: 'one', read: vi.fn(), csv: vi.fn(), cloud: vi.fn() }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: state.org, userId: state.actor, loading: false }) }));
vi.mock('@/utils/permissions', () => ({ checkManagementPermission: () => true }));
vi.mock('@/app/actions/organization', () => ({ getAuditLogs: state.read, exportAuditLogsCsv: state.csv, listCloudLogEntries: state.cloud }));
const result = (id: string) => ({ ok: true, data: [{ id, action_type: id, created_at: '2026-01-01' }] });
const csv = () => screen.getByRole('button', { name: 'CSVエクスポート' }) as HTMLButtonElement;
const apply = () => fireEvent.click(screen.getByRole('button', { name: '絞り込み' }));
const from = (value: string) => fireEvent.change(screen.getByLabelText('開始日'), { target: { value } });
beforeEach(() => {
  state.org = { id: 'A' };
  state.actor = 'one';
  state.read.mockResolvedValue(result('initial'));
});
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([true, false])('keeps the latest range after an older response, failure=%s', async failure => {
  render(<LogsPage />);
  await screen.findByText('initial');
  const late = Promise.withResolvers<unknown>();
  state.read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(result('latest'));
  from('2020-01-01');
  expect(screen.getByText('一覧は前回取得した期間の結果です。')).toBeTruthy();
  expect(csv().disabled).toBe(true);
  fireEvent.click(csv());
  expect(state.csv).not.toHaveBeenCalled();
  apply();
  expect(csv().disabled).toBe(true);
  from('2020-01-20');
  apply();
  await screen.findByText('latest');
  await act(async () => { if (failure) late.reject(new Error()); else late.resolve(result('stale')); });
  expect(screen.queryByText('stale')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/適用済み.*2020-01-20/)).toBeTruthy();
  state.csv.mockResolvedValue({ ok: true, data: { filename: 'test.csv', csv: '' } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:example');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(csv());
  await waitFor(() => expect(download).toHaveBeenCalledOnce());
  expect(state.csv.mock.calls).toEqual([state.read.mock.calls.at(-1)]);
});

it('rejects a reversed range, then distinguishes failed and empty reads', async () => {
  render(<LogsPage />);
  await screen.findByText('initial');
  from('2099-01-01');
  apply();
  expect(state.read).toHaveBeenCalledTimes(1);
  expect(csv().disabled).toBe(true);
  from('2020-01-01');
  state.read.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ ok: true, data: [] });
  apply();
  await screen.findByRole('alert');
  expect(csv().disabled).toBe(true);
  apply();
  await screen.findByText('ログはありません');
  expect(csv().disabled).toBe(false);
});

it('discards pending exports and rows on A–B–A and actor changes', async () => {
  const { rerender } = render(<LogsPage />);
  await screen.findByText('initial');
  const late = Promise.withResolvers<unknown>();
  state.csv.mockReturnValueOnce(late.promise);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  fireEvent.click(csv());
  for (const [id, actor] of [['B','one'], ['A','one'], ['A','two']]) {
    state.org = { id };
    state.actor = actor;
    state.read.mockResolvedValue(result(id + actor));
    rerender(<LogsPage />);
    expect(screen.queryByText('initial')).toBeNull();
    await screen.findByText(id + actor);
  }
  await act(async () => late.resolve({ ok: true, data: { filename: 'old.csv', csv: '' } }));
  expect(click).not.toHaveBeenCalled();
});

it('does not claim that no system logs exist while loading or after a failure', async () => {
  const pending = Promise.withResolvers<unknown>();
  state.cloud.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ok: true, data: [] });
  render(<LogsPage />);
  await screen.findByText('initial');
  expect(screen.getByRole('tabpanel', { name: '操作履歴' })).toBeTruthy();
  expect(state.cloud).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: 'システム稼働ログ' }));
  expect(screen.getByRole('tabpanel', { name: 'システム稼働ログ' })).toBeTruthy();
  expect(screen.getByText('運用確認用です。業務上の操作履歴とは別の記録を表示します。')).toBeTruthy();
  await screen.findByText('稼働ログを取得中です');
  expect(screen.queryByText('該当する稼働ログはありません')).toBeNull();
  await act(async () => pending.reject(new Error()));
  await screen.findByText('取得できませんでした');
  expect(screen.getByText('もう一度絞り込んでください。操作履歴の取得状況とは別です。')).toBeTruthy();
  expect(screen.queryByText('該当する稼働ログはありません')).toBeNull();
  apply();
  await screen.findByText('該当する稼働ログはありません');
});

it('distinguishes the first operation history load and failure from no results', async () => {
  const pending = Promise.withResolvers<unknown>();
  state.read.mockReturnValueOnce(pending.promise);
  render(<LogsPage />);
  await screen.findByText('操作履歴を取得中です');
  expect(screen.queryByText('ログはありません')).toBeNull();
  await act(async () => pending.reject(new Error()));
  await screen.findByText('取得できませんでした');
  expect(screen.queryByText('ログはありません')).toBeNull();
  expect(csv().disabled).toBe(true);
  expect(state.cloud).not.toHaveBeenCalled();
});
