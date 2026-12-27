// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordFormBody } from './RecordFormLayout';

afterEach(cleanup);

describe('record form validation focus', () => {
  it('focuses the first invalid editable control in form order, and moves only the form scroll position', () => {
    const fixture = (attempt: number, firstInvalid = true) => <RecordFormBody invalidSubmission={attempt}>
      <section data-testid="staff" data-record-invalid={firstInvalid ? '' : undefined}>
        <input type="hidden" />
        <input aria-label="無効な入力" disabled />
        <input aria-label="担当スタッフ" />
      </section>
      <section data-record-invalid=""><input aria-label="提供時間" /></section>
    </RecordFormBody>;
    const { container, rerender } = render(fixture(0));
    const body = container.firstElementChild as HTMLElement;
    const staff = screen.getByTestId('staff');
    vi.spyOn(body, 'getBoundingClientRect').mockReturnValue({ top: 20, bottom: 220 } as DOMRect);
    vi.spyOn(staff, 'getBoundingClientRect').mockReturnValue({ top: 35, bottom: 470 } as DOMRect);
    vi.spyOn(screen.getByLabelText('担当スタッフ'), 'getBoundingClientRect').mockReturnValue({ top: 400, bottom: 430 } as DOMRect);
    const scrollWindow = vi.spyOn(window, 'scrollTo');
    try {
      expect(document.activeElement).not.toBe(screen.getByLabelText('担当スタッフ'));
      rerender(fixture(1));
      expect(document.activeElement).toBe(screen.getByLabelText('担当スタッフ'));
      expect(body.scrollTop).toBe(368);
      expect(scrollWindow).not.toHaveBeenCalled();
      rerender(fixture(1, false));
      expect(document.activeElement).toBe(screen.getByLabelText('担当スタッフ'));
      rerender(fixture(2, false));
      expect(document.activeElement).toBe(screen.getByLabelText('提供時間'));
    } finally {
      scrollWindow.mockRestore();
    }
  });
});

it('links only current validation blockers and follows corrections without another submit', async () => {
  const view = (staff: boolean, service: boolean) => <RecordFormBody invalidSubmission={1}>
    <aside>AI出典の確認</aside>
    <section data-record-invalid={staff ? '担当スタッフ' : undefined}><input aria-label="担当スタッフ" /></section>
    <section data-record-invalid={service ? '提供時間' : undefined}><input aria-label="提供時間" /></section>
  </RecordFormBody>;
  const { rerender } = render(view(true, true));
  expect(await screen.findByText(/入力に不備があります（2件）/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /AI出典/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2. 提供時間' }));
  expect(document.activeElement).toBe(screen.getByLabelText('提供時間'));
  rerender(view(false, true));
  expect(await screen.findByRole('button', { name: '1. 提供時間' })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByLabelText('提供時間'));
  rerender(view(false, false));
  await waitFor(() => expect(screen.queryByText(/入力に不備があります/)).toBeNull());
});
