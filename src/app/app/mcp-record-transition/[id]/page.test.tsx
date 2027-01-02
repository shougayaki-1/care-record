// @vitest-environment jsdom
import { Suspense } from 'react';
import { checkProposalReview } from '@/test/proposalReview';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ review: vi.fn(), confirm: vi.fn() }));
vi.mock('@/app/actions/mcpReportTransition', () => ({ getMcpReportTransitionReview: mocks.review, confirmMcpReportTransition: mocks.confirm }));
import Page from './page';
const pending = { status: 'confirmation_required', proposal_id: 'proposal', expires_at: '2026-11-11T05:00:00Z', expected_version: 2,
  references: { organization: { id: 'org', name: '事業所 A' }, client: { id: 'client', name: '利用者 A' },
    report: { id: 'record', service_date: '2026-11-11', start_at: '2026-11-11T00:00:00Z', end_at: '2026-11-11T01:00:00Z', status: 'approved' } },
  transition: 'remand', reason: '記載を確認してください' };
async function renderPage() { await act(async () => { render(<Suspense fallback={<div>読込中</div>}><Page params={Promise.resolve({ id: 'proposal' })} /></Suspense>); }); }
beforeEach(() => vi.clearAllMocks());
const workspace = vi.hoisted(() => ({ currentOrg: { id: 'org' }, userId: 'user', selectWorkspaceForNotification: vi.fn(), toast: vi.fn() }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => workspace }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: workspace.toast }) }));
afterEach(() => {
  cleanup();
  invalidateWorkspaceSession();
  workspace.userId = 'user';
  workspace.currentOrg.id = 'org';
});
it('shows the target, version and reason before an explicit confirmation', async () => {
  mocks.review.mockResolvedValue({ ok: true, data: pending });
  mocks.confirm.mockResolvedValue({ ok: true, data: { status: 'remanded', report_id: 'record', replayed: false } });
  await renderPage();
  expect(await screen.findByRole('heading', { level: 1, name: 'AIからの承認・差戻し案を確認' })).toBeTruthy();
  expect(await screen.findByText('利用者: 利用者 A')).toBeTruthy();
  expect(screen.getByText(/版: 2/)).toBeTruthy();
  expect(screen.getByText(/差戻し理由: 記載を確認してください/)).toBeTruthy();
  expect(screen.getByRole('link', { name: '対象記録を確認' }).getAttribute('href')).toContain('reportId=record');
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'この記録を差戻し' }));
  expect(await screen.findByText('記録を差戻しました。')).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledWith('proposal');
});
it('does not offer confirmation for a changed target', async () => {
  mocks.review.mockResolvedValue({ ok: true, data: { status: 'changed' } });
  await renderPage();
  expect(await screen.findByText(/対象が変更されました/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'この記録を差戻し' })).toBeNull();
});

checkProposalReview({
  renderProposal: () => <Suspense fallback="読込中"><Page params={Promise.resolve({ id: 'proposal' })} /></Suspense>,
  write: mocks.confirm,
  read: mocks.review,
  original: pending,
  action: /差戻し/,
  workspace,
  changed: { ...pending, expected_version: 3 },
  completed: { status: 'remanded', report_id: 'record', replayed: true },
  label: /差戻し済み/,
  verifyLink: () => expect(screen.getByRole('link', { name: '対象記録を確認' }).getAttribute('href')).toContain('reportId=record'),
});

it.each(['approved', 'remanded'])('matches the approval result to the proposal (%s)', async status => {
  mocks.review.mockResolvedValueOnce({ ok: true, data: { ...pending, transition: 'approve', reason: null,
    references: { ...pending.references, report: { ...pending.references.report, status: 'pending' } } } });
  mocks.confirm.mockRejectedValueOnce(new Error('lost'));
  await renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'この記録を承認' }));
  mocks.review.mockResolvedValueOnce({ ok: true, data: { status, report_id: 'record', replayed: true } });
  fireEvent.click(await screen.findByRole('button', { name: '結果を確認' }));
  expect(await screen.findByText(status === 'approved' ? /記録は承認済み/ : /一致しません/)).toBeTruthy();
  expect(Boolean(screen.queryByRole('link', { name: '対象記録を確認' }))).toBe(status === 'approved');
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});

it.each([true, false])('opens a cross-office result only via verified workspace selection (%s)', async selected => {
  workspace.currentOrg.id = 'other';
  mocks.review.mockResolvedValueOnce({ ok: true, data: pending });
  mocks.confirm.mockRejectedValueOnce(new Error('lost'));
  await renderPage();
  fireEvent.click(screen.getByRole('button', { name: 'この記録を差戻し' }));
  mocks.review.mockResolvedValueOnce({ ok: true, data: { status: 'remanded', report_id: 'record', replayed: true } });
  fireEvent.click(await screen.findByRole('button', { name: '結果を確認' }));
  expect(await screen.findByText(/差戻し済み/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: '対象記録を確認' })).toBeNull();
  expect(workspace.selectWorkspaceForNotification).not.toHaveBeenCalled();
  workspace.selectWorkspaceForNotification.mockResolvedValueOnce(selected);
  const button = screen.getByRole('button', { name: '事業所 A に切り替えて対象記録を確認' });
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  expect(workspace.selectWorkspaceForNotification).toHaveBeenCalledExactlyOnceWith({
    userId: 'user', organizationId: 'org', link: '/app/record/client?reportId=record', isActive: expect.any(Function),
  });
  const { isActive } = workspace.selectWorkspaceForNotification.mock.calls[0][0];
  expect(isActive()).toBe(true);
  invalidateWorkspaceSession();
  expect(isActive()).toBe(false);
  expect(workspace.toast).toHaveBeenCalledTimes(selected ? 0 : 1);
  expect(mocks.confirm).toHaveBeenCalledTimes(1);
});
