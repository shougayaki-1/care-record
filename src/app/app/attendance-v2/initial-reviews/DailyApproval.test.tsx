// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DailyApproval } from './DailyApproval';
import type { ReviewOutcome } from './reviewPresentation';

afterEach(cleanup);
const workDate = '2026-06-30';
function begin() {
  let finish!: (result: ReviewOutcome) => void;
  const first = vi.fn(() => new Promise<ReviewOutcome>(resolve => { finish = resolve; }));
  const next = vi.fn(async () => 'approved' as const);
  const rows = [first, next].map((approve, i) => ({
    approve, caseId: '31100000-0000-4000-8000-00000000000' + i,
    view: { workerLabel: '合成職員' + i, workDate, decisionState: 'pending' as const,
      workedSeconds: 3600, intervals: [{ kind: 'work' as const, from: '09:00:00', until: '10:00:00' }] },
  }));
  const page = render(<DailyApproval workDate={workDate} rows={rows} />);
  screen.getAllByRole('checkbox').forEach(box => fireEvent.click(box));
  fireEvent.click(screen.getByRole('button', { name: '選択した2件を確認' }));
  expect(first).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '2件を承認' }));
  expect(first).toHaveBeenCalledOnce();
  expect(next).not.toHaveBeenCalled();
  return { finish, next, ...page };
}

it.each(['denied', 'unknown'] as const)('does not continue or resend after %s', async result => {
  const { finish, next } = begin();
  await act(async () => finish(result));
  expect(screen.getByText(/承認成功0件、未送信1件/)).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(next).not.toHaveBeenCalled();
});

it('preserves the dispatched approval when stopping subsequent writes', async () => {
  const { finish, next } = begin();
  fireEvent.click(await screen.findByRole('button', { name: '残りの送信を停止' }));
  await act(async () => finish('approved'));
  expect(screen.getByText(/承認成功1件、未送信1件/)).toBeTruthy();
  expect(next).not.toHaveBeenCalled();
});

it('stops dispatching on unmount', async () => {
  const { finish, next, unmount } = begin();
  unmount();
  await act(async () => finish('approved'));
  expect(next).not.toHaveBeenCalled();
});
