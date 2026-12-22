import { expect, it, vi } from 'vitest';
import { archiveDeadline } from './contracts';

it('cancels outstanding work and refuses further calls when disconnected', () => {
  const request = new AbortController();
  const deadline = archiveDeadline(request.signal, 1000);
  const pending = deadline(new AbortController().signal);
  request.abort();
  expect(pending.aborted).toBe(true);
  expect(() => deadline()).toThrow('incomplete');
});

it('keeps shorter individual limits and checks elapsed time even before timers fire', () => {
  const local = new AbortController();
  const now = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    const deadline = archiveDeadline(new AbortController().signal, 500);
    const pending = deadline(local.signal);
    local.abort();
    expect(pending.aborted).toBe(true);
    expect(deadline().aborted).toBe(false);
    now.mockReturnValue(600);
    expect(() => deadline()).toThrow('incomplete');
  } finally {
    now.mockRestore();
  }
});
