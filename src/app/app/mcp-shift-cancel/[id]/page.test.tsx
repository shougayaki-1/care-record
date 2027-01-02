// @vitest-environment jsdom
import { Suspense } from 'react';
import { checkProposalReview } from '@/test/proposalReview';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ review: vi.fn(), action: vi.fn(), confirm: vi.fn() }));
vi.mock('@/app/actions/mcpShiftCancelReview', () => ({ getMcpShiftCancelReview: mocks.review, confirmMcpShiftCancel: mocks.action }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
import McpShiftCancelPage from './page';
const pending = { status: 'confirmation_required', proposal_id: 'proposal', operation: 'soft_delete', reason: '本人からの依頼', expires_at: '2026-11-01T05:00:00Z',
  before: { id: 'shift', title: '予定 A', start_at: '2026-11-01T00:00:00Z', end_at: '2026-11-01T01:00:00Z', linked_report_count: 1 },
  references: { organization: { id: 'org', name: '事業所 A' }, client: { name: '利用者 A' }, staffs: [{ name: '担当 A' }] } };
async function renderPage() { await act(async () => { render(<Suspense fallback={<div>読込中</div>}><McpShiftCancelPage params={Promise.resolve({ id: 'proposal' })} /></Suspense>); }); }
beforeEach(() => vi.resetAllMocks());
const workspace = vi.hoisted(() => ({ currentOrg: { id: 'org' }, userId: 'user' }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => workspace }));
afterEach(() => {
  cleanup();
  invalidateWorkspaceSession();
  workspace.userId = 'user';
  workspace.currentOrg.id = 'org';
});
it('shows the target and requires a second explicit confirmation', async () => {
  mocks.review.mockResolvedValue({ ok: true, data: pending }); mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mocks.action.mockResolvedValue({ ok: true, data: { operation: 'soft_delete', shiftId:'shift', googleSyncStatus: 'pending_delete' } });
  await renderPage();
  expect(await screen.findByText('利用者: 利用者 A')).toBeTruthy();
  expect(screen.getByText(/関連する記録: 1 件/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'この内容で論理削除' }));
  await act(async () => {}); expect(mocks.action).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'この内容で論理削除' }));
  expect(await screen.findByText(/Google 同期状態: 削除待ち/)).toBeTruthy();
  expect(mocks.action).toHaveBeenCalledWith('proposal');
});
it('does not offer confirmation for an unidentified target', async () => {
  mocks.review.mockResolvedValue({ ok: true, data: { ...pending, references: { ...pending.references, client: { name: null } } } });
  await renderPage();
  expect(await screen.findByText(/対象の名前を確認できないため/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この内容で論理削除' })).toBeNull();
});

checkProposalReview({
  renderProposal: () => <Suspense fallback="読込中"><McpShiftCancelPage params={Promise.resolve({ id: 'proposal' })} /></Suspense>,
  write: mocks.action,
  read: mocks.review,
  original: pending,
  action: /論理削除/,
  workspace,
  changed: { ...pending, operation: 'cancel' },
  completed: { status: 'updated', shift_id: 'shift', operation: 'soft_delete', google_sync_status: 'pending_delete' },
  label: /論理削除済み/,
  prepare: () => mocks.confirm.mockResolvedValue(true),
});

it('checks cancellation without repeating the confirmation or assuming deletion', async () => {
  mocks.review.mockResolvedValueOnce({ ok: true, data: { ...pending, operation: 'cancel' } });
  mocks.confirm.mockResolvedValueOnce(true);
  mocks.action.mockRejectedValueOnce(new Error('lost'));
  await renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'この内容で取消' }));
  mocks.review.mockResolvedValueOnce({ ok: true, data: { status: 'updated', operation: 'cancel', shift_id: 'shift', google_sync_status: null } });
  fireEvent.click(await screen.findByRole('button', { name: '結果を確認' }));
  expect(await screen.findByText(/取消済み/)).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
  expect(mocks.action).toHaveBeenCalledTimes(1);
});
