// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Page from './page';

const m = vi.hoisted(() => ({ open: vi.fn(), terms: vi.fn() }));
vi.mock('../access', () => ({
  openTask: m.open, phases: { submit: '審査待ち', approve: '承認済み' },
  purposes: { leave_effect: { title: '全日休暇', labels: [], submit: '申請' } },
}));
vi.mock('../LeaveTerms', () => ({ renderLeaveTerms: m.terms }));
vi.mock('../LimitFollowup', () => ({ renderLimitFollowup: vi.fn() }));
afterEach(cleanup);
const row = { phase: 'submit', purpose: 'leave_effect', day: '2026-12-31', own: false, pin: 'synthetic' };
const renderPage = async () => render(await Page({ params: Promise.resolve({ ticket: 'synthetic-ticket' }) }));
beforeEach(() => { m.open.mockReset().mockResolvedValue(row); m.terms.mockReset(); });

it('適用条件を取得できなければ、承認のみ保留し却下は可能', async () => {
  m.terms.mockResolvedValue(null);
  await renderPage();
  expect(screen.getByRole('alert').textContent).toContain('承認は保留');
  expect((screen.getByRole('button', {name: '承認して反映'}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', {name: '承認しない'}) as HTMLButtonElement).disabled).toBe(false);
});
it.each([true, false])('適用条件が既知なら判定 %s に従う', async canApprove => {
  m.terms.mockResolvedValue({canApprove, content: <p>条件表示</p>});
  await renderPage();
  expect((screen.getByRole('button', {name: '承認して反映'}) as HTMLButtonElement).disabled).toBe(!canApprove);
});
it('条件未収録の承認済み履歴でも取消は妨げない', async () => {
  m.open.mockResolvedValue({ ...row, phase: 'approve' }); m.terms.mockResolvedValue(null);
  await renderPage();
  expect((screen.getByRole('button', {name: '承認を取り消す'}) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});
