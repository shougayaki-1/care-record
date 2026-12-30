// @vitest-environment jsdom
import { Suspense } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ review: vi.fn(), confirm: vi.fn() }));
vi.mock('@/app/actions/mcpReportTransitionBatch', () => ({ getMcpReportTransitionBatchReview: mocks.review, confirmMcpReportTransitionBatch: mocks.confirm }));
import Page from './page';
const item = (id: string, name: string) => ({ status: 'confirmation_required', expires_at: '2026-11-11T05:00:00Z', expected_version: 2,
  references: { organization: { id: 'org', name: '事業所' }, client: { id: 'client', name }, report: { id, service_date: '2026-11-11', start_at: null, end_at: null, status: 'pending' } }, transition: 'approve', reason: null });
const batch = {
  status: 'confirmation_required', batch_id: 'batch', count: 2, expires_at: '2026-11-11T05:00:00Z',
  items: [item('r1', '利用者 A'), { ...item('r2', '利用者 B'), transition: 'remand', reason: '日付を確認' }],
};
const completed = {
  status: 'completed', count: 2, replayed: false,
  items: [{ report_id: 'r1', status: 'approved', replayed: false }, { report_id: 'r2', status: 'remanded', replayed: false }],
};
const ok = (data: unknown) => ({ ok: true, data });
const submit = () => screen.getByRole('button', { name: /確認して処理/ });
const noSubmit = () => expect(screen.queryByRole('button', { name: /確認して処理/ })).toBeNull();
async function renderPage() { await act(async () => { render(<Suspense><Page params={Promise.resolve({ id: 'batch' })} /></Suspense>); }); }
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);
it('shows each fixed target and confirms the entire batch only after the click', async () => {
  mocks.review.mockResolvedValue(ok(batch));
  mocks.confirm.mockResolvedValue(ok(completed));
  await renderPage();
  expect(await screen.findByText(/利用者 A/)).toBeTruthy();
  expect(screen.getByText(/利用者 B/)).toBeTruthy();
  expect(screen.getByText(/全件を処理しません/)).toBeTruthy();
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '表示した2件を確認して処理' }));
  expect(await screen.findByText('2件を処理しました。')).toBeTruthy();
  expect(mocks.review).toHaveBeenCalledTimes(1);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  noSubmit();
});
it('does not offer confirmation after a conflict', async () => {
  mocks.review.mockResolvedValue({ ok: true, data: { status: 'changed' } });
  await renderPage();
  expect(await screen.findByText(/全件を処理できません/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /確認して処理/ })).toBeNull();
});

async function loseResponse() {
  mocks.review.mockResolvedValueOnce(ok(batch));
  mocks.confirm.mockRejectedValueOnce(new Error('private'));
  await renderPage();
  fireEvent.click(submit());
  const lookup = await screen.findByRole('button', { name: '処理結果を確認' });
  // The lookup button mounts before the phase effect transfers focus.
  await waitFor(() => expect(document.activeElement).toBe(lookup));
  expect(screen.queryByText(/private/)).toBeNull();
  noSubmit();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('batch');
  expect(mocks.review).toHaveBeenCalledTimes(1);
  return lookup;
}

it.each([
  [{ ...completed, replayed: true }, /2件は処理済み/],
  [{ status: 'changed' }, /対象が変更/],
  [{ status: 'expired' }, /期限が切れ/],
  [{ ...batch, items: batch.items.map(row => ({
    ...row, references: { ...row.references, organization: { id: 'other', name: '事業所' } },
  })) }, /一致しません/],
  [{ ...batch, batch_id: 'other' }, /一致しません/],
  [{ ...batch, items: [batch.items[0], { ...batch.items[1], expected_version: 3 }] }, /一致しません/],
  [{ ...batch, items: [batch.items[0], { ...batch.items[1], reason: '別の理由' }] }, /一致しません/],
  [{ ...completed, items: completed.items.slice().reverse() }, /管理者/],
] as const)('only reads after a lost response (case %#)', async (result, message) => {
  const lookup = await loseResponse();
  mocks.review.mockResolvedValueOnce(ok(result));
  fireEvent.click(lookup);
  expect(await screen.findByText(message)).toBeTruthy();
  noSubmit();
  expect(mocks.review).toHaveBeenNthCalledWith(2, 'batch');
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});

it('keeps failed reads read-only and requires a fresh click after matching pending review', async () => {
  const lookup = await loseResponse();
  mocks.review.mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(ok(structuredClone(batch)));
  fireEvent.click(lookup);
  expect(await screen.findByText(/管理者/)).toBeTruthy();
  noSubmit();
  const retry = screen.getByRole('button', { name: '処理結果を確認' });
  await waitFor(() => expect(document.activeElement).toBe(retry));
  fireEvent.click(retry);
  expect(await screen.findByText(/未処理です/)).toBeTruthy();
  expect(screen.getByText(/日付を確認/)).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  mocks.confirm.mockResolvedValueOnce(ok(completed));
  fireEvent.click(submit());
  expect(await screen.findByText(/処理しました/)).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledTimes(2);
});

it('blocks repeat clicks throughout confirmation and readback', async () => {
  const write = Promise.withResolvers<unknown>();
  const read = Promise.withResolvers<unknown>();
  mocks.review.mockResolvedValueOnce(ok(batch)).mockReturnValueOnce(read.promise);
  mocks.confirm.mockReturnValueOnce(write.promise);
  await renderPage();
  const button = submit();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(screen.getByText('処理中です。')).toBeTruthy();
  await act(async () => write.resolve({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '再試行' } }));
  const lookup = screen.getByRole('button', { name: '処理結果を確認' });
  fireEvent.click(lookup);
  fireEvent.click(lookup);
  noSubmit();
  expect(screen.getByText(/処理結果を確認中/)).toBeTruthy();
  await act(async () => read.resolve(ok(completed)));
  expect(mocks.review).toHaveBeenCalledTimes(2);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});

it.each(['VALIDATION_ERROR', 'VERSION_CONFLICT'])('blocks a definitive rejection (%s)', async code => {
  mocks.review.mockResolvedValueOnce(ok(batch));
  mocks.confirm.mockResolvedValueOnce({ ok: false, error: { code, message: 'この案は無効です。新しい案を作成してください' } });
  await renderPage();
  fireEvent.click(submit());
  expect(await screen.findByText(/新しい案を作成/)).toBeTruthy();
  noSubmit();
  expect(screen.queryByRole('button', { name: '処理結果を確認' })).toBeNull();
});

it('retries an initial read without submitting', async () => {
  mocks.review.mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(ok(batch));
  await renderPage();
  noSubmit();
  fireEvent.click(screen.getByRole('button', { name: '案を再読み込み' }));
  expect(await screen.findByText(/利用者 A/)).toBeTruthy();
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('ignores late readback after navigating to another batch', async () => {
  const late = Promise.withResolvers<unknown>();
  mocks.review.mockResolvedValueOnce(ok(batch)).mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(ok({ status: 'expired' }));
  mocks.confirm.mockRejectedValueOnce(new Error('private'));
  const page = (id: string) => <Suspense><Page params={Promise.resolve({ id })} /></Suspense>;
  const view = await act(async () => render(page('batch')));
  fireEvent.click(await screen.findByRole('button', { name: /確認して処理/ }));
  fireEvent.click(await screen.findByRole('button', { name: '処理結果を確認' }));
  await act(async () => view.rerender(page('other')));
  expect(await screen.findByText(/期限が切れ/)).toBeTruthy();
  await act(async () => late.resolve(ok(batch)));
  expect(screen.getByText(/期限が切れ/)).toBeTruthy();
  noSubmit();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith('batch');
});
