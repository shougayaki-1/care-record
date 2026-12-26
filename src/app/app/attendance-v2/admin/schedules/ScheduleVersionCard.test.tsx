// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { ScheduleVersionCard } from './ScheduleVersionCard';
import type { ScheduleCardView, ScheduleOutcome } from './scheduleWorkbench';

const day = '2026-06-24';
const readback = '/app/attendance-v2/admin/schedules?day=' + day;
const base: ScheduleCardView = {
  action: 'propose', workerLabel: '合成職員', officeLabel: '合成事業所',
  current: { kind: 'cancelled', intervals: [] },
  previous: {
    version: 2, plan: { kind: 'scheduled', intervals: [{ startSecond: 75600, endSecond: 86400 }] },
    proposedAt: '2026-06-24T04:00:00Z', confirmedAt: '2026-06-24T04:01:00Z',
  },
};
const review: ScheduleCardView = {
  ...base, action: 'confirm', canReauthenticateWithPassword: true,
  proposedAt: '2026-06-24T04:03:00Z', expiresAt: '2026-06-24T04:33:00Z',
};
type Send = (prior: ScheduleOutcome, data: FormData) => Promise<ScheduleOutcome>;
function open(view: ScheduleCardView, action: Send) {
  render(<ThemeProvider theme={theme}><ScheduleVersionCard view={view} action={action} day={day} readback={readback} /></ThemeProvider>);
  fireEvent.click(screen.getByRole('button', { name: /前の確認を開く/ }));
  if (view.action === 'confirm') {
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: 'synthetic-password' } });
  }
  return screen.getByRole('button', { name: view.action === 'confirm' ? 'この版を独立確定' : 'この予定を提案' });
}

async function checkResult(copy: RegExp) {
  expect((await screen.findByRole('status')).textContent).toMatch(copy);
  expect(screen.getByRole('link', { name: /同じ勤務日/ }).getAttribute('href')).toBe(readback);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();
  expect(screen.queryByLabelText(/パスワード/)).toBeNull();
  expect(screen.queryByText(/合成職員|現在の独立確定版|24:00|取消|確認期限/)).toBeNull();
}

afterEach(cleanup);
describe('schedule proposal and confirmation receipts', () => {
  it.each([base, review])('prevents queued retries after a lost $action response', async view => {
    let disconnect!: (error: Error) => void;
    const pending = new Promise<ScheduleOutcome>((_, reject) => { disconnect = reject; });
    const send = vi.fn<Send>().mockReturnValue(pending);
    const submit = open(view, send);
    const form = screen.getByRole('form');
    act(() => {
      fireEvent.click(submit);
      fireEvent.submit(form);
    });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].get('intent')).toBe(view.action);
    expect(send.mock.calls[0][1].has('password')).toBe(view.action === 'confirm');
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    await act(async () => disconnect(new Error('private network detail')));
    await checkResult(/結果を確認できません。再送せず/);
    expect(send).toHaveBeenCalledOnce();
    expect(screen.queryByText(/private network detail|確定しました|記録しました/)).toBeNull();
  });

  it.each([
    [review, 'confirmed', /勤務予定を確定しました/],
    [base, 'proposed', /提案を記録しました/],
    [review, 'unavailable', /保留/],
    [review, 'unknown', /再送せず/],
    [review, 'idle', /再送せず/],
    [review, 'proposed', /再送せず/],
    [base, 'confirmed', /再送せず/],
  ] as const)('checks $0.action against %s before reporting the outcome', async (view, reply, copy) => {
    const send = vi.fn<Send>().mockResolvedValue(reply);
    fireEvent.click(open(view, send));
    await checkResult(copy);
    expect(send).toHaveBeenCalledOnce();
  });

  it('distinguishes a proposal from a confirmation after two responses are lost on the same day', async () => {
    const propose = vi.fn<Send>().mockRejectedValue(new Error('lost'));
    const confirm = vi.fn<Send>().mockRejectedValue(new Error('lost'));
    render(<ThemeProvider theme={theme}>
      <ScheduleVersionCard view={base} action={propose} day={day} readback={readback} />
      <ScheduleVersionCard view={{ ...review, workerLabel: '別の合成職員' }} action={confirm} day={day} readback={readback} />
    </ThemeProvider>);
    fireEvent.click(screen.getByRole('button', { name: '提案前の確認を開く' }));
    fireEvent.click(screen.getByRole('button', { name: 'この予定を提案' }));
    expect(await screen.findByRole('heading', { name: /2026-06-24\s*勤務予定の提案/ })).toBeTruthy();
    expect(screen.getByText(/別の合成職員/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '確定前の確認を開く' }));
    fireEvent.change(screen.getByLabelText(/現在のパスワード/), { target: { value: 'test-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'この版を独立確定' }));
    expect(await screen.findByRole('heading', { name: /2026-06-24\s*勤務予定の独立確定/ })).toBeTruthy();
    expect(screen.getAllByText(/対象の職員・事業所と予定の版/)).toHaveLength(2);
    expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([readback, readback]);
    expect(screen.queryByText(/合成職員/)).toBeNull();
    expect(propose).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('allows cancellation without dispatch or a readback', () => {
    const send = vi.fn<Send>();
    open(review, send);
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: '確定前の確認を開く' })).toBeTruthy();
  });

  it('offers no operation without an authorized action', () => {
    render(<ThemeProvider theme={theme}><ScheduleVersionCard view={{ ...review, canReauthenticateWithPassword: false }} day={day} readback={readback} /></ThemeProvider>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/本人確認が必要です/)).toBeTruthy();
  });
});
