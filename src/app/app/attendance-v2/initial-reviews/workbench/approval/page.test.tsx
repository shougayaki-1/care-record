// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Page from './page';

const mocks = vi.hoisted(() => ({ permitted: vi.fn(), read: vi.fn(), confirm: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('../../manualInitialReviewPorts', () => ({ manualInitialReviewPorts: { permitted: mocks.permitted } }));
vi.mock('../pendingReviewPorts', () => ({ pendingReviewPorts: {} }));
vi.mock('../../manualInitialReviewWeb', () => ({ confirmManualInitialReview: mocks.confirm }));
vi.mock('./readMonthlyApproval', () => ({ readMonthlyApproval: mocks.read }));
const after = '31100000-0000-4000-8000-000000000001';
const next = '31100000-0000-4000-8000-000000000002';
const query = { month: '2026-06', after };
const params = { ...query, kind: 'initial' };
const pin = { requestId: 'private-pin' };
beforeEach(() => { vi.resetAllMocks(); mocks.permitted.mockReturnValue(true); });
afterEach(cleanup);

it('binds only the server pin and links back to the month, continuation and filter', async () => {
  mocks.read.mockResolvedValue({ query, next, corrections: 1, items: [{
    caseId: next, confirm: pin, view: { workDate: '2026-06-08', workerLabel: '合成職員', decisionState: 'pending',
      workedSeconds: 3600, intervals: [{ kind: 'work', from: '09:00:00', until: '10:00:00' }] },
  }] });
  mocks.confirm.mockResolvedValue('approved');
  const page = await Page({ searchParams: Promise.resolve(params) });
  expect(JSON.stringify(page.props)).not.toContain('private-pin');
  render(page);
  const base = '/app/attendance-v2/initial-reviews/workbench?month=2026-06&after=';
  expect(screen.getByRole('link', { name: '対象月の担当案件へ' }).getAttribute('href')).toBe(base + after + '&kind=initial');
  expect(screen.getByRole('link', { name: '続きの担当案件を確認' }).getAttribute('href')).toBe(base + next + '&kind=initial');
  expect(screen.getByRole('link', { name: '個別の審査を開く' }).getAttribute('href'))
    .toContain('?returnMonth=2026-06&returnAfter=' + after + '&returnKind=initial');
  fireEvent.click(screen.getByRole('checkbox', { name: /2026-06-08/ }));
  fireEvent.click(screen.getByRole('button', { name: '選択した1件を確認' }));
  expect(mocks.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '1件を承認' }));
  expect(await screen.findByText('承認しました。')).toBeTruthy();
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(pin, { action: 'approve' }, expect.anything());
});

it('rejects ambiguous scopes and OFF before reading any preview', async () => {
  for (const extra of [{ kind: 'correction' }, { workDate: '2026-06-08' }, { staffId: next }]) {
    await expect(Page({ searchParams: Promise.resolve({ ...query, ...extra }) })).rejects.toThrow('not found');
  }
  mocks.permitted.mockReturnValue(false);
  await expect(Page({ searchParams: Promise.resolve(params) })).rejects.toThrow('not found');
  expect(mocks.read).not.toHaveBeenCalled();
});
